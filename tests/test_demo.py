"""The demo rehearses real product operations in its own simulation incident."""
import hashlib
import io
import json
import math
import struct
import wave

import pytest

from PIL import Image

from app import demo as D, guidance as G, transfer as TR
from app.audit import Signer
from test_v10_rebuild import new


def tone_wav():
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
        samples = [round(10000 * math.sin(2*math.pi*800*i/16000)) for i in range(16000)]
        w.writeframes(struct.pack('<' + 'h'*len(samples), *samples))
    return out.getvalue()


@pytest.mark.parametrize("asr_enabled", [False, True])
def test_demo_photo_rejection_guidance_and_handoff_are_real_and_isolated(svc, qa_dir, monkeypatch, asr_enabled):
    signer = Signer(qa_dir / "keys"); svc.signer = signer
    live = new(svc, "kalle-code-1og-full", signer)
    untouched = json.dumps(svc.state(live), sort_keys=True)
    heard = []
    source = tone_wav()
    monkeypatch.setattr(D.DR, "synth_wav", lambda *args: source)
    if asr_enabled:
        # Integration seam only: no model is loaded and no recognition-quality claim is made.
        def test_asr(data, **_options):
            heard.append(data)
            return {"transcript": D.DR.PENDING, "engine": "unit-test-asr"}
        monkeypatch.setattr(svc, "transcribe_wav", test_asr, raising=False)
    demo = D.Demo(svc, signer, qa_dir, transfer=lambda u, op: TR.build(svc, signer, u, op))
    result = demo.prepare()
    u = result["session_uuid"]; s = svc.sessions[u]
    assert u != live and demo.owns(u) and not demo.owns(live)
    assert s.origin == "simulation" and json.dumps(svc.state(live), sort_keys=True) == untouched
    assert svc.protocols.mode(s)[0] == result["scenario"]["mode"] == "fire"
    assert result["voice"]["radio_simulated"] is asr_enabled
    if asr_enabled:
        assert heard == [D.radio_rehearsal_wav(source)] and heard[0] != source
        voice_item = svc.inbox.items[result["voice"]["report_id"]]
        stored = (svc.inbox.base / u / voice_item["audio"]["file"]).read_bytes()
        assert stored == heard[0]
        assert result["voice"]["audio_sha256"] == hashlib.sha256(stored).hexdigest()
    else:
        assert not heard and result["voice"]["audio_url"] is None

    rejected = result["rejection"]
    assert rejected["apply_http"] == 409 and rejected["map_unchanged"]
    assert rejected["op_before"] == rejected["op_after"]
    assert rejected["report_id"] != result["voice"]["report_id"]
    assert svc.inbox.items[rejected["report_id"]]["speaker"]["state"] == "rejected"
    assert svc.proposals[rejected["proposal_id"]]["disputed"]
    assert result["readback"]["answer"] == "yes"
    assert svc.inbox.items[result["voice"]["report_id"]]["status"] == "APPLIED"

    photo = result["photo"]
    data = svc.inbox.photo_bytes(photo["report_id"])
    with Image.open(io.BytesIO(data)) as decoded:
        assert decoded.format == "JPEG" and max(decoded.size) <= 1024
        assert not decoded.getexif()
    assert len(data) == photo["stored_bytes"] and hashlib.sha256(data).hexdigest() == photo["sha256"]
    assert photo["source_kind"] == "floor_plan_photo" and "not a door photo" in photo["source_label"]
    assert photo["url"] == f"/api/inbox/{photo['report_id']}/photo"
    item = svc.inbox.items[photo["report_id"]]
    assert item["coordinator_messages"][-1]["text"] == photo["reply"]
    assert photo["receipt"]["coordinator"]["text"].endswith(photo["reply"])
    assert item["coordinator_room"]["name"] == photo["room"]["name"]
    assert photo["op_before"] == photo["op_after"] and photo["map_unchanged"]
    assert photo["op_before"] == photo["op_after"] == result["approval"]["op_after"]
    assert result["approval"]["op_before"] < photo["op_after"]
    assert photo["participant"]["separate_from_voice"]
    assert item["device_id"] != svc.inbox.items[result["voice"]["report_id"]]["device_id"]

    expected = G.build(svc, s, result["room"]["slot"], "en", "occupant")
    actual = result["guidance"]
    for key in ("status", "path_rooms", "around", "op_rev", "advice", "headline", "pending_smoke_rooms"):
        assert actual[key] == expected[key]
    assert actual["path_certified"] is False and actual["path_rooms"] == []
    assert actual["source_revision"] == result["approval"]["op_after"]
    assert "PERSON_INSIDE" not in json.dumps(actual)
    pre = result["guidance_before"]
    assert pre["source_revision"] == result["approval"]["op_before"]
    assert pre["source_revision"] < actual["source_revision"]
    assert not pre["path_certified"] and pre["path_rooms"] == []
    assert "PERSON_INSIDE" not in json.dumps(pre)
    decoded = TR.decode_floor(result["signed"]["payload"], bytes.fromhex(signer.public_hex))
    assert decoded["op_rev"] == result["approval"]["op_after"]
    assert result["signed"]["verify"]["ok"]
    before = len(svc.inbox.items)
    assert demo.prepare() is result and len(svc.inbox.items) == before


def test_radio_rehearsal_pcm_is_reproducible_audible_and_not_clipped():
    source = tone_wav()
    result = D.radio_rehearsal_wav(source)
    assert result == D.radio_rehearsal_wav(source) and result != source
    with wave.open(io.BytesIO(source), 'rb') as a, wave.open(io.BytesIO(result), 'rb') as b:
        assert a.getparams() == b.getparams()
        samples = struct.unpack('<'+'h'*b.getnframes(), b.readframes(b.getnframes()))
    rms = math.sqrt(sum(x*x for x in samples)/len(samples)) / 32768
    assert 0.05 < rms < 0.25
    assert max(abs(x) for x in samples) < 32767 * 0.79


def test_severe_radio_interference_is_measurably_above_former_mild_channel():
    # Separate the 800 Hz test carrier from interference by sine/cosine projection.
    # This quantifies degradation, not Whisper recognition or perceived quality.
    with wave.open(io.BytesIO(D.radio_rehearsal_wav(tone_wav())), 'rb') as w:
        n = w.getnframes(); values = [v/32768 for v in struct.unpack('<'+'h'*n, w.readframes(n))]
        rate = w.getframerate()
    sine = [math.sin(2*math.pi*800*i/rate) for i in range(n)]
    cosine = [math.cos(2*math.pi*800*i/rate) for i in range(n)]
    a = 2*sum(v*s for v,s in zip(values,sine))/n
    b = 2*sum(v*c for v,c in zip(values,cosine))/n
    noise_rms = math.sqrt(sum((v-a*s-b*c)**2 for v,s,c in zip(values,sine,cosine))/n)
    carrier_rms = math.sqrt((a*a+b*b)/2)
    # Former profile: at most (.025 + .3) / sqrt(3) RMS relative noise,
    # even if its strongest 12 ms burst unrealistically covered the whole clip.
    mild_noise_upper_bound = 0.325 / math.sqrt(3)
    assert noise_rms / carrier_rms > 2 * mild_noise_upper_bound
    assert noise_rms > 0.05


def test_radio_rehearsal_rejects_silent_audio_instead_of_inventing_speech():
    out = io.BytesIO()
    with wave.open(out, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(b'\0'*32000)
    with pytest.raises(D.DemoError, match='no usable speech'):
        D.radio_rehearsal_wav(out.getvalue())


def test_demo_does_not_apply_voice_if_asr_loses_the_correction(svc, qa_dir, monkeypatch):
    signer = Signer(qa_dir / "keys"); svc.signer = signer
    monkeypatch.setattr(D.DR, "synth_wav", lambda *args: tone_wav())
    monkeypatch.setattr(svc, "transcribe_wav", lambda data, **options: {
        "transcript": "Babylon is clear.", "engine": "unit-test-asr"
    }, raising=False)
    demo = D.Demo(svc, signer, qa_dir, transfer=lambda u, op: TR.build(svc, signer, u, op))
    with pytest.raises(D.DemoError, match="correction was not retained"):
        demo.prepare()
    assert demo.latest is None
    voices = [item for item in svc.inbox.items.values() if item.get("audio")]
    assert len(voices) == 1
    assert voices[0]["transcript"] == "Babylon is clear."
    assert voices[0]["status"] != "APPLIED"
