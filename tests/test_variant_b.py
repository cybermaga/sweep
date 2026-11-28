"""Variant B: field voice -> coordinator-only inbox -> explicit Apply; 39->16 conservative grouping; legacy auto-mutation removed."""
import io
import json
import struct
import time
import wave

import pytest

from app.field import WARDEN_PIN
from test_v10_rebuild import apply, new

FULL = "kalle-code-1og-full"


def wav(seconds=1.0, rate=16000, ch=1, amp=0.2):
    n = int(seconds * rate)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(ch); w.setsampwidth(2); w.setframerate(rate)
        w.writeframes(b"".join(struct.pack("<h", int(amp * 32767 * ((i % 40) - 20) / 20)) for i in range(n * ch)))
    return buf.getvalue()


def token(svc, u, role="occupant", cs="Casey"):
    return svc.inbox.auth(svc.inbox.issue_token(u, role, cs, 3600)["token"])


def wait_status(svc, rid, pred, t=8):
    t0 = time.time()
    while time.time() - t0 < t:
        it = svc.inbox.items[rid]
        if pred(it):
            return it
        time.sleep(0.05)
    raise AssertionError(f"timeout: {svc.inbox.items[rid]['status']} {svc.inbox.items[rid].get('transcription')}")


def snap(svc, u):
    v = svc.view(u)
    return json.dumps({"op": v["op_rev"], "counts": v["counts"], "z": [(z["inspection"], z.get("door"), z.get("smoke")) for z in v["zones"]]}, default=str)


# ------------------------------------------------------------------ 39 -> 16 mapping and the conservative projection
def test_mapping_is_total_disjoint_39_to_16():
    from app import groups as G
    from app.manifest import load_preset
    m = load_preset(FULL)
    G.validate([z["id"] for z in m["zones"]])
    assert len(G.GROUPS) == 16 and sum(len(g[2]) for g in G.GROUPS) == 39 and len({s for g in G.GROUPS for s in g[2]}) == 39
    with pytest.raises(ValueError):
        G.validate([z["id"] for z in m["zones"]][:-1] + ["invented_room"])
    for a, b in (("dark_matter_b14", "cape_canaveral_b15"), ("dark_matter_b14", "otter_space_b16"), ("mf_room_b10", "alexandria_library"), ("hydrogen", "cosmos_community_space")):
        assert a in dict((s, g[0]) for g in G.GROUPS for s in g[2])             # every one is mapped...
    gm, gsha, gsite, gprof = G.group_manifest()
    assert len(gm["zones"]) == 16 and gprof["mapping_sha256"] == G.mapping_sha256() and gprof["source_manifest_sha256"]
    from app.manifest import fingerprint
    assert gsha != fingerprint(m)[0]                                              # a distinct canonical venue, never a reinterpretation


def test_projection_is_conservative(svc):
    from app import groups as G
    from app.manifest import load_preset
    m = load_preset(FULL); u = new(svc, FULL); s = svc.sessions[u]
    members = dict((g[0], g[2]) for g in G.GROUPS)["g03_dark_matter_block"]
    def P():
        ages = {sl: time.time() - t for sl, t in s.slot_observed_ts.items()}
        return {p["id"]: p for p in G.project(m, s.state, s.facts, ages)}["g03_dark_matter_block"]
    assert P()["code"] == 0
    apply(svc, u, "Dark Matter B.14 clear."); p = P()
    assert p["code"] == 0 and p["checked"] == 1 and p["members"] == 3                  # one member clear: NOT a clear group
    apply(svc, u, "Cape Canaveral B.15 clear.")
    assert P()["code"] == 0 and P()["checked"] == 2                                     # a single unknown member prevents group-clear
    apply(svc, u, "Otter Space B.16 clear.")
    assert P()["code"] == 1 and P()["checked"] == 3                                     # only now: every member separately clear
    apply(svc, u, "Otter Space B.16 is locked, I couldn't get in.")
    assert P()["code"] == 3                                                             # one locked member -> recheck, never group-wide LOCKED (code 4)
    apply(svc, u, "A person is in Cape Canaveral B.15. Smoke in Dark Matter B.14.")
    p = P(); assert p["code"] == 6 and p["compact_loses_detail"] and p["facts"]["smoke"] and p["facts"]["locked"] and p["facts"]["person"]   # person+smoke+locked collapse is flagged
    # stale clear reduces conservatively
    u2 = new(svc, FULL); s2 = svc.sessions[u2]; apply(svc, u2, "Dark Matter B.14 clear. Cape Canaveral B.15 clear. Otter Space B.16 clear.")
    old = {sl: 99999 for sl in s2.slot_observed_ts}
    assert {p["id"]: p for p in G.project(m, s2.state, s2.facts, old)}["g03_dark_matter_block"]["code"] == 3


def test_group_frame_is_the_unchanged_0x05_and_counts_have_separate_denominators(svc, qa_dir):
    from app import transfer as TR, codec
    from app.audit import Signer
    sg = Signer(qa_dir / "keys"); u = new(svc, FULL, sg); apply(svc, u, "Babylon A.1 clear — correction, Babylon A.1 is locked, I couldn't get in.")
    t = TR.build(svc, sg, u); g = t["groups"]
    assert t["status"] is None and "up to 16 zones" in t["limit"]                       # legacy 39-room 0x05 stays unavailable
    assert len(g["payload"]) == 112 and g["bytes"] == 84 and len(g["codes"]) == 16 and g["group_counts"]["denominator"] == 16 and g["room_counts"]["denominator"] == 39
    assert g["codes"][10] == 3                                                          # Babylon group: recheck, not locked/clear
    f = codec.parse_inc(g["payload"], 16) if hasattr(codec, "parse_inc") else None
    assert codec.b64u_decode(g["payload"])[:1] == b"\x05"


# ------------------------------------------------------------------ inbox: nothing mutates the map before Apply
def test_phone_text_and_audio_reach_the_inbox_and_change_nothing_until_apply(svc, qa_dir):
    u = new(svc, FULL); before = snap(svc, u)
    svc.transcribe_wav = lambda data: {"transcript": "Babylon A.1 clear, correction, Babylon A.1 is locked, I could not enter.", "engine": "mlx_whisper", "silence": False, "latency_s": 0.1}
    a = token(svc, u)
    ack = svc.inbox.submit(a, "idem-audio-0001", wav(2.0), None)
    assert ack["received"] and ack["report_id"].startswith("fr-") and "NOT yet reviewed" in ack["meaning"]
    it = wait_status(svc, ack["report_id"], lambda i: i["status"] in ("PROPOSAL_READY", "NEEDS_REVIEW"))
    assert it["transcript"].endswith("could not enter.") and it["priority"] in ("P1", "P2") and it["proposal"]["status"] == "READY_TO_APPLY"
    row, = it["proposal"]["items"]
    assert row["reason"] == "REVOKED_LOCKED" and row["correction"]
    assert len(row["quotes"]) == 2 and "clear" in row["quotes"][0].lower()
    assert "locked" in row["quote"].lower()
    assert row["quotes"][-1] == it["transcript"][row["start_cp"]:row["end_cp"]] == row["quote"]
    assert it["audio"]["bytes"] > 1000 and (qa_dir / "inbox" / u / it["audio"]["file"]).exists()
    assert snap(svc, u) == before                                                       # analysed, proposed — map, counts and revision unchanged
    again = svc.inbox.submit(a, "idem-audio-0001", wav(2.0), None)                      # retry with the same key: same report, no duplicate
    assert again["duplicate"] and again["report_id"] == ack["report_id"] and len(svc.inbox.items) == 1
    r = svc.inbox.apply(ack["report_id"], svc.sessions[u].op_rev, "apply-req-0001")
    assert r["outcome"] == "APPLIED" and snap(svc, u) != before
    z = {x["slot"]: x for x in svc.view(u)["zones"]}
    babylon = next(i for i, zz in enumerate(svc.sessions[u].manifest["zones"]) if zz["id"] == "babylon_a1")
    assert z[babylon]["inspection"] != "REPORTED_CLEAR" and z[babylon]["door"] == "LOCKED"      # the correction at the END of the audio survived
    assert svc.inbox.apply(ack["report_id"], svc.sessions[u].op_rev, "apply-req-0002")["outcome"] == "ALREADY_APPLIED"


def test_every_legacy_path_needs_coordinator_review(svc):
    u = new(svc, FULL); before = snap(svc, u)
    r1 = svc.field.report({"session_uuid": u, "role": "occupant", "device_id": "phone-a", "transcript": "Smoke in Garden Main Entrance, the door is locked", "engine": "rules"})
    r2 = svc.field.report({"session_uuid": u, "role": "occupant", "device_id": "phone-b", "transcript": "Garden Main Entrance is locked, smoke, no way through", "engine": "rules"})
    assert r2["outcome"] in ("PENDING_COORDINATOR_REVIEW", "PENDING_VERIFICATION") and r2["outcome"] != "CONFIRMED"
    w = svc.field.report({"session_uuid": u, "role": "warden", "device_id": "console", "callsign": "Alpha", "transcript": "Earth room clear. Babylon A.1 is locked."})
    assert w["outcome"] == "NEEDS_COORDINATOR_REVIEW" and w["confirmed_pending"] == []
    from app.service import ApiError
    with pytest.raises(ApiError) as e:
        svc.field.report({"session_uuid": u, "role": "warden", "device_id": "phone-x", "transcript": "Babylon A.1 clear.", "pin": "0000"}, via_proxy=True)
    assert e.value.status == 403
    ok = svc.field.report({"session_uuid": u, "role": "warden", "device_id": "phone-x", "transcript": "Babylon A.1 clear.", "pin": WARDEN_PIN}, via_proxy=True)
    assert ok["outcome"] == "NEEDS_COORDINATOR_REVIEW"                                  # even the right PIN cannot mutate the map
    assert snap(svc, u) == before                                                       # no source / role / PIN / quorum changed map, counts or revision
    assert len(svc.inbox.items) >= 4                                                    # ...and every message is preserved for the coordinator


def test_two_devices_are_corroboration_not_authority(svc):
    u = new(svc, FULL); before = snap(svc, u)
    for n, dev in enumerate(("dev-one", "dev-two")):
        a = {"session_uuid": u, "role": "occupant", "callsign": f"Occ{n}", "device_id": dev}
        ack = svc.inbox.submit(a, f"idem-corr-000{n}", None, "Garden Main Entrance has smoke")
    v = svc.inbox.coordinator_view(u)
    assert any(x["corroboration"] and "2 device reports" in x["corroboration"] and "not verified" in x["corroboration"] for x in v["items"])
    assert snap(svc, u) == before


def test_sos_without_room_panic_and_unclear_audio_are_never_dropped(svc):
    u = new(svc, FULL); a = token(svc, u)
    ids = [svc.inbox.submit(a, f"idem-sos-000{i}", None, t)["report_id"] for i, t in enumerate(
        ["Help! Someone is trapped, I don't know where", "OH MY GOD everyone is screaming there is a person hurt help", "The whole floor is clear", "Is it true there is a fire? my friend said so"])]
    pr = {svc.inbox.items[i]["transcript"][:12]: svc.inbox.items[i]["priority"] for i in ids}
    assert svc.inbox.items[ids[0]]["priority"] == "P1" and svc.inbox.items[ids[1]]["priority"] == "P1"
    assert svc.inbox.items[ids[2]]["priority"] == "P3" and svc.inbox.items[ids[2]]["proposal"]["status"] in ("REJECTED", "NEEDS_CLARIFICATION")
    assert svc.inbox.items[ids[3]]["status"] in ("NEEDS_REVIEW", "PROPOSAL_READY")      # rumour stays visible
    svc.transcribe_wav = lambda d: {"transcript": "", "engine": "mlx_whisper", "silence": True, "rms": 0.0}
    sid = svc.inbox.submit(a, "idem-silent-01", wav(1.0), None)["report_id"]
    it = wait_status(svc, sid, lambda i: i["transcription"]["status"] != "PENDING" and i["priority"])
    assert it["priority"] == "P1" and "LISTEN" in it["priority_reasons"][0] and it["audio"]            # unclear audio -> urgent review, original kept
    svc.transcribe_wav = None
    fid = svc.inbox.submit(a, "idem-nomodel-1", wav(1.0), None)["report_id"]
    it = wait_status(svc, fid, lambda i: i["transcription"]["status"] == "FAILED" and i["priority"])
    assert it["priority"] == "P1" and it["audio"] and "not available" in it["transcription"]["error"]
    top = svc.inbox.coordinator_view(u)["items"][0]
    assert top["priority"] == "P1"


def test_participant_surface_is_minimal_and_hostile_input_is_refused(svc, qa_dir):
    from app.inbox import InboxError, wav_check
    u = new(svc, FULL); a = token(svc, u)
    ack = svc.inbox.submit(a, "idem-priv-0001", None, "Garden Main Entrance has smoke")
    assert set(ack) == {"report_id", "received", "received_at", "duplicate", "meaning"}   # the submitter learns nothing about content, queue or others
    state = svc.inbox.approved_state(a)
    def keys(o):
        return {k for k in o} | {x for v in o.values() for x in (keys(v) if isinstance(v, dict) else [y for e in v if isinstance(e, dict) for y in keys(e)] if isinstance(v, list) else [])}
    assert not (keys(state) & {"transcript", "audio", "device_id", "callsign", "proposal", "reports", "items"}) and "Garden Main Entrance has smoke" not in json.dumps(state)
    for bad in (None, "", "nope", "x" * 200):
        with pytest.raises(InboxError) as e:
            svc.inbox.auth(bad)
        assert e.value.status == 401
    import hashlib
    tk = svc.inbox.issue_token(u, "occupant", "Old", 60); svc.inbox.tokens[hashlib.sha256(tk["token"].encode()).hexdigest()]["exp"] = time.time() - 1
    with pytest.raises(InboxError):
        svc.inbox.auth(tk["token"])
    for data, code in ((b"not a wav at all" * 10, 415), (wav(1.0, rate=44100), 415), (wav(1.0, ch=2), 415), (b"RIFF" + b"\x00" * 60, 415), (wav(50.0), 413)):
        with pytest.raises(InboxError) as e:
            svc.inbox.submit(a, "idem-bad-" + str(code) + str(len(data) % 97).zfill(2), data, None)
        assert e.value.status == code
    with pytest.raises(InboxError):
        svc.inbox.submit(a, "bad", None, "x")                                           # bad idempotency key
    with pytest.raises(InboxError):
        svc.inbox.submit(a, "idem-ctrl-0001", None, "hi\x00there")
    with pytest.raises(InboxError):
        svc.inbox.audio_bytes("../../etc/passwd")
    with pytest.raises(InboxError):
        svc.inbox.audio_bytes("fr-0123456789abcdef")                                   # unpredictable, unknown id
    mode = (qa_dir / "inbox").stat().st_mode & 0o777
    assert mode == 0o700
    for i in range(20):
        try:
            svc.inbox.submit(a, f"idem-rate-{i:04d}", None, f"Smoke in room {i}")
        except InboxError as e:
            assert e.status == 429; break
    else:
        raise AssertionError("rate limit never triggered")


def test_receive_survives_a_crash_before_transcription(svc, qa_dir):
    from app.inbox import Inbox
    u = new(svc, FULL); a = token(svc, u); svc.transcribe_wav = None
    rid = svc.inbox.submit(a, "idem-crash-0001", wav(1.5), None)["report_id"]
    wait_status(svc, rid, lambda i: i["transcription"]["status"] == "FAILED")
    it = svc.inbox.items[rid]; it["transcription"]["status"] = "PENDING"; svc.inbox._save(it)       # simulate: crashed right after the file + metadata were persisted
    svc.transcribe_wav = lambda d: {"transcript": "Hydrogen has smoke", "engine": "mlx_whisper", "silence": False}
    fresh = Inbox(svc, qa_dir / "inbox")                                                # new process, same disk
    assert rid in fresh.items and fresh.items[rid]["audio"]
    svc.inbox = fresh
    wait_status(svc, rid, lambda i: i["transcription"]["status"] == "DONE")
    assert svc.inbox.items[rid]["transcript"] == "Hydrogen has smoke" and any(x["stage"] == "recovered" for x in svc.inbox.items[rid]["audit"])


def test_conflict_after_review_demands_re_review(svc):
    from app.inbox import InboxError
    u = new(svc, FULL); a = token(svc, u)
    rid = svc.inbox.submit(a, "idem-conf-00001", None, "Babylon A.1 clear.")["report_id"]
    apply(svc, u, "Babylon A.1 is locked, I couldn't get in.")                          # a newer coordinator-side event lands first
    with pytest.raises(InboxError) as e:
        svc.inbox.apply(rid, svc.sessions[u].op_rev, "apply-req-conf1")
    assert e.value.status == 409
    assert svc.inbox.items[rid]["status"] == "NEEDS_REVIEW"
    babylon = next(i for i, zz in enumerate(svc.sessions[u].manifest["zones"]) if zz["id"] == "babylon_a1")
    assert svc.sessions[u].state[babylon]["door_access"] == "LOCKED"                    # nothing was applied from the stale proposal
