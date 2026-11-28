"""SWEEP v5.1 — Final Build Gates 1, 2/3 and 5 (post-adversarial audit)."""
import json
import subprocess
import sys
import time

import pytest
from conftest import ROOT, axes, report


@pytest.fixture
def signer(qa_dir):
    from app.audit import Signer
    return Signer(qa_dir / "keys")


def delta(svc, signer=None):
    if signer is not None:
        svc.signer = signer
    return svc.create_session({"preset": "delta-campus-12"})["session_uuid"]


def all_clear(svc, u):
    s = svc.sessions[u]
    for z in s.manifest["zones"]:
        assert report(svc, u, f"{z['name']} checked, empty.")["outcome"] == "ACCEPTED", z["name"]


# ------------------------------------------------------------------ Gate 1
def test_gate1_evacuation_lifts_person_to_recheck_and_keeps_lock(svc):
    u = delta(svc); s = svc.sessions[u]
    assert report(svc, u, "Mars Room is locked. Someone is injured in Mars Room!")["outcome"] == "ACCEPTED"
    assert axes(svc, u, 10) == ("PERSON_INSIDE", "LOCKED")
    r = report(svc, u, "Mars Room — person evacuated")
    assert r["outcome"] == "ACCEPTED" and axes(svc, u, 10) == ("UNCONFIRMED", "LOCKED")    # evacuated ≠ searched and empty
    assert "recheck" in (r["summary_text"] or "")
    assert report(svc, u, "Mars Room door now open.")["outcome"] == "ACCEPTED"
    assert report(svc, u, "Mars Room searched and empty.")["outcome"] == "ACCEPTED"
    assert axes(svc, u, 10)[0] == "REPORTED_CLEAR"


def test_gate1_triage_sentence_is_honest(svc):
    u = delta(svc); s = svc.sessions[u]
    report(svc, u, "Someone is injured in Mars Room!")
    r = svc.field.evacuated(s, "zone-10")
    assert r["ok"] and axes(svc, u, 10) == ("UNCONFIRMED", "UNKNOWN")
    t = svc.store.session_events_full(u)[-1]["transcript"]
    assert t == "Person evacuated from Mars Room; room not yet searched." and "empty" not in t and "door is open" not in t


def test_gate1_pending_responder_blocks_clean_signoff(svc, signer):
    from app import service as SV
    u = delta(svc, signer); s = svc.sessions[u]
    all_clear(svc, u)
    svc.field.responder_report(s, {"device_id": "resp-1", "transcript": "Mars Room — person evacuated", "slot": 10})
    code, doc = SV.signoff(svc, signer, u)
    assert code == 409 and doc["pending_responders"][0]["name"] == "Mars Room"
    code, doc = SV.signoff(svc, signer, u, "Responder report verified by radio")
    assert code == 200 and doc["decision"] == "OVERRIDE_WITH_EXCEPTIONS"


def test_gate1_clean_signoff_is_labelled_as_report_not_certificate(svc, signer):
    from app import service as SV
    u = delta(svc, signer)
    all_clear(svc, u)
    code, doc = SV.signoff(svc, signer, u)
    assert code == 200 and doc["decision"] == "CLEARANCE_CERTIFIED" and doc["title"] == "ALL ZONES REPORTED CLEAR"
    assert "not a building safety or regulatory certificate" in doc["scope_notice"]


# ------------------------------------------------------------------ Gate 2 / 3 · 0x05
def test_gate2_0x05_round_trip_and_rejections(signer):
    from app import codec
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    pub = signer.key.public_key(); now = int(time.time())
    codes = [0, 0, 4, 0, 0, 0, 0, 4, 0, 1, 6, 0]
    p = codec.encode_inc(0xa30b, 0xDEADBEEF, 300, now, 7, codes, signer.key)
    assert len(p) == 112 and "=" not in p and codec.INC_LEN == 84
    d = codec.decode_inc(p, 12, pub, now=now, site_hash=0xa30b)
    assert d["codes"] == codes and d["incident_id"] == 0xDEADBEEF and d["revision"] == 300 and d["obs_age_s"] == 70
    with pytest.raises(codec.PacketError, match="signature"):
        codec.decode_inc(p, 12, Ed25519PrivateKey.generate().public_key(), now=now)          # wrong key
    with pytest.raises(codec.PacketError, match="another venue"):
        codec.decode_inc(p, 12, pub, now=now, site_hash=0x1234)                                # wrong venue
    raw = bytearray(codec.b64u_decode(p)); raw[15] ^= 1                                       # bit flip in the codes
    with pytest.raises(codec.PacketError):
        codec.decode_inc(codec.b64u(bytes(raw)), 12, pub, now=now)
    with pytest.raises(codec.PacketError, match="expired"):
        codec.decode_inc(p, 12, pub, now=now + 901)
    with pytest.raises(codec.PacketError, match="expired"):
        codec.decode_inc(p, 12, pub, now=now - 121)                                            # issued in the future
    with pytest.raises(codec.PacketError, match="revision"):
        codec.encode_inc(0xa30b, 1, 0x10000, now, 0, codes, signer.key)
    assert len(codec.encode_ts(0xa30b, 1, now, codes, signer.key)) == 104                      # 0x04 / 0x03 intact
    assert len(codec.encode_signed(0xa30b, 1, 1, codes, signer.key)) == 103


def test_gate2_snapshot_keeps_observation_age_in_fresh_envelope(svc, signer):
    from app import codec, field
    u = delta(svc, signer); s = svc.sessions[u]
    report(svc, u, "Earth Room clear.")
    s.slot_observed_ts[9] = time.time() - 125                                                  # the report is 2 min old
    snap = field.signed_snapshot(svc, signer, u, frame=5)
    assert snap["chars"] == 112 and snap["bytes"] == 84
    d = codec.decode_inc(snap["payload"], 12, signer.key.public_key(), site_hash=s.site_hash)
    assert d["obs_age_s"] == 120 and d["incident_id"] == codec.incident_id_of(u) and d["revision"] == s.revision
    assert d["issued_ts"] >= int(time.time()) - 2                                              # envelope is fresh, observation is not


def test_gate3_local_only_blocks_gradium_even_with_key(monkeypatch, tmp_path):
    monkeypatch.setenv("GRADIUM_API_KEY", "test-key-not-real")
    from app import audio
    w = audio.TTSWorker.__new__(audio.TTSWorker)
    w.local_only = True; w.cloud_calls = 0

    class Cloud:
        configured = True
        calls = 0

        def synthesize(self, text):
            Cloud.calls += 1
            return b"RIFF"
    w.cloud = Cloud()
    assert audio.LOCAL_ONLY_INCIDENT is True                                                    # default policy
    src = (ROOT / "app/audio.py").read_text()
    assert "if not self.local_only and self.cloud.configured:" in src
    # the guarded branch is the only place the cloud is called
    assert src.count("self.cloud.synthesize(") == 1 and Cloud.calls == 0


def test_gate3_connected_endpoints_require_explicit_egress():
    src = (ROOT / "app/server.py").read_text()
    assert src.count("require_egress(b)") == 3 and '"local-only policy active: confirm connected egress"' in src   # ClickHouse sync, Gradium briefing, Gemini drill review
    g = src.index('"/api/cloud/gemini/drill-analysis"')
    assert src.index("require_egress(b)", g) < src.index("GDRILL.analyze(", g)                                       # the gate runs before any Gemini call
    assert '"egress_policy"' in src and '"incident_cloud_calls"' in src


# ------------------------------------------------------------------ Gate 5 · session record
def test_gate5_session_record_chdb_rollup_and_offline_verification(svc, signer, qa_dir):
    from app import service as SV
    u = delta(svc, signer); s = svc.sessions[u]
    report(svc, u, "Earth Room clear. Podcast Studio clear — correction, Podcast Studio is locked, I couldn't get in.")
    report(svc, u, "Someone is injured in Mars Room!")
    report(svc, u, "Ground floor all clear!")
    r = svc.field.responder_report(s, {"device_id": "resp-1", "transcript": "Mars Room — person evacuated", "slot": 10})
    time.sleep(0.05)
    svc.field.responder_decide(s, r["item"]["id"], "confirm")
    r2 = svc.field.responder_report(s, {"device_id": "resp-2", "transcript": "Jupiter Room — person evacuated", "slot": 11})
    doc = SV.session_record(svc, signer, u, model_label="rules", egress_policy="LOCAL_ONLY")
    c = doc["chdb_summary"]
    assert doc["type"] == "SWEEP_SESSION_RECORD" and doc["schema_version"] == 1
    assert c["accepted_reports"] == len(svc.store.session_events_full(u)) and c["rejected_total"] >= 1
    assert c["revocations"] >= 1                                                               # Podcast: clear → locked
    assert c["responders"] == {"responder_reports": 2, "confirmed": 1, "dismissed": 0, "pending": 1}
    assert c["avg_confirm_latency_s"] is not None and c["avg_confirm_latency_s"] >= 0
    assert doc["completion"]["status"] == "OPEN" and doc["completion"]["not_a_safety_certificate"] is True
    assert doc["completion"]["unresolved_exceptions"]["pending_responders"][0]["id"] == r2["item"]["id"]
    assert doc["rooms"][10]["inspection_status"] == "UNCONFIRMED" and doc["lifecycle"]["cloud_egress_performed"] is False
    f = qa_dir / "rec.json"; f.write_text(json.dumps(doc))
    run = lambda *a: subprocess.run([sys.executable, str(ROOT / "scripts/verify_record.py"), str(f), *a], capture_output=True, text=True)  # noqa: E731
    assert run("--pubkey=" + signer.public_b64).returncode == 0
    assert run().returncode == 1                                                               # pinned key required
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives import serialization
    other = Ed25519PrivateKey.generate().public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw).hex()
    assert run("--pubkey=" + other).returncode == 1                                              # wrong key
    bad = json.loads(f.read_text()); bad["quote_chain"][0]["transcript"] += " (edited)"
    f.write_text(json.dumps(bad))
    out = run("--pubkey=" + signer.public_b64)
    assert out.returncode == 1 and "quote chain broken" in out.stdout                         # tampered transcript


# ------------------------------------------------------------------ v5.2 · no phantom LOCKED on a casualty report
def test_v52_model_person_report_without_door_words_does_not_lock():
    """Simulates the model claiming LOCKED for a casualty quote that has no door words (seen live with Qwen on 25–26.11)."""
    from app import lexicon as L, pipeline as P
    from conftest import preset
    m = preset("delta-campus-12"); lex = L.Lexicon(m)
    state = {z["slot"]: {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for z in m["zones"]}

    def run(text, door):
        ph = P.segment(text)[0]
        raw = {"ops": [{"slot": 10, "inspection": "PERSON_INSIDE", "door": door, "quote": text}], "review": []}
        return P.verify(text, ph, lex, state, [], raw, len(m["zones"]), model_binding=True)

    ops = run("Someone is injured in Mars Room, conscious and breathing.", "LOCKED")
    assert [(o.slot, o.inspection, o.door) for o in ops] == [(10, "PERSON_INSIDE", "KEEP")]       # → (PERSON_INSIDE, UNKNOWN)
    for text in ("Someone injured in Mars Room, door's jammed from inside.", "Contractor trapped in Mars Room, door won't open.",
                 "Someone injured in Mars Room, it is bolted shut."):                       # H02 / R09 / B01 wording keeps LOCKED
        ops = run(text, "LOCKED")
        assert [(o.inspection, o.door) for o in ops] == [("PERSON_INSIDE", "LOCKED")], text
