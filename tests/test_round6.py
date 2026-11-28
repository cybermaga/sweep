"""Round 6: logprob calibration, topological diffusion, cross-steward conflict, fingerprint invariants."""
import json
import urllib.request
import uuid

import pytest

from app import codec, topology as T
from app.manifest import fingerprint, load_preset
from conftest import axes, make_manifest

DEMO = "B2 east and west restrooms checked. Both empty… Correction: east only. West was locked."
NR = {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"}
RC = {"inspection_status": "REPORTED_CLEAR", "door_access": "UNKNOWN"}
UL = {"inspection_status": "UNCONFIRMED", "door_access": "LOCKED"}


def _qwen_up():
    try:
        with urllib.request.urlopen("http://127.0.0.1:8092/health", timeout=3) as r:
            return json.loads(r.read()).get("status") == "ok"
    except Exception:
        return False


# ---------------------------------------------------------------- (g) invariants
@pytest.mark.parametrize("pid,sh", [("campus-12", 0x8C5A), ("a320-mro-12", 0xB156), ("power-block-26", 0xEA36)])
def test_fingerprints_unchanged(pid, sh):
    assert fingerprint(load_preset(pid))[1] == sh


def test_reference_packets_unchanged():
    assert codec.encode(0x8C5A, 42, 2, [0] * 6 + [1, 4] + [0] * 4, (7, 255)) == "AYxaKgIAAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAH_ya7"


# ---------------------------------------------------------------- (a) logprobs
def test_confidence_parser_value_tokens_only():
    from app.qwen import confidence
    lp = {"content": [
        {"id": 1, "token": '{"', "logprob": -3.0, "top_logprobs": [{"id": 9, "logprob": -0.1}]},          # structural: ignored
        {"id": 2, "token": "slot", "logprob": -0.01, "top_logprobs": []},
        {"id": 3, "token": '":', "logprob": -0.01, "top_logprobs": []},
        {"id": 4, "token": "7", "logprob": -0.05, "top_logprobs": [{"id": 4, "logprob": -0.05}, {"id": 5, "logprob": -4.05}]},
        {"id": 6, "token": "}", "logprob": -0.01, "top_logprobs": []}]}
    c = confidence(lp)
    assert c["tokens"] == 1 and abs(c["min_prob"] - 0.9512) < 1e-3 and c["min_margin"] == 4.0
    assert confidence(None) is None and confidence({"content": []}) is None


@pytest.mark.skipif(not _qwen_up(), reason="llama-server :8092 not running")
def test_live_qwen_logprobs_attached(svc):
    from app import qwen as Q
    svc.qwen_extract = Q.extract
    u = svc.create_session({"preset": "campus-12"})["session_uuid"]
    r = svc.submit_report({"session_uuid": u, "report_id": str(uuid.uuid4()), "source": "demo", "engine": "qwen", "transcript": DEMO})
    assert r["outcome"] == "ACCEPTED"
    conf = r["frames"][0]["changes"][0]["confidence"]
    assert conf["tokens"] > 0 and 0 < conf["min_prob"] <= conf["mean_prob"] <= 1
    assert svc.zone_history(u, 6)["confidence"]["tokens"] > 0
    rr = svc.submit_report({"session_uuid": u, "report_id": str(uuid.uuid4()), "source": "demo", "engine": "rules", "transcript": "Archive checked, empty."})
    assert rr["outcome"] == "ACCEPTED" and "confidence" not in rr["frames"][0]["changes"][0]   # Rules degrades cleanly


# ---------------------------------------------------------------- (b) topology
def test_isolated_room_full_stability_and_open_neighbour_lowers_it():
    m = make_manifest(6)
    for i, z in enumerate(m["zones"]):
        z["rect"] = [i * 10, 0, 4, 4]                       # far apart -> no neighbours
    st = {i: dict(NR) for i in range(6)}; st[0] = dict(RC)
    assert T.compute(m, st)["clearance_stability"]["0"] == 1.0
    m["zones"][1]["rect"] = [5, 0, 4, 4]                    # 1-unit gap -> neighbour of zone 0
    t = T.compute(m, st)
    assert t["clearance_stability"]["0"] == pytest.approx(0.81) and {"from": 1, "to": 0} in t["diffusion"]
    st[1] = {"inspection_status": "UNCONFIRMED", "door_access": "LOCKED"}   # locked door closes the contour
    assert T.compute(m, st)["clearance_stability"]["0"] == 1.0


def test_campus_after_demo_stability_and_next_slot(svc):
    from conftest import report
    u = svc.create_session({"preset": "campus-12"})["session_uuid"]
    report(svc, u, DEMO)
    t = svc.state(u)["topology"]
    s6 = t["clearance_stability"]["6"]
    assert 0.81 <= s6 < 1.0                                   # east restrooms: open to the unreported archive
    assert t["next_optimal_slot"] == 9                        # archive seals the confirmed east restrooms
    assert t["route"][-1] == 9 and all(isinstance(x, int) for x in t["route"])
    assert any(d == {"from": 9, "to": 6} for d in t["diffusion"])
    r = svc.submit_report({"session_uuid": u, "report_id": str(uuid.uuid4()), "source": "typed", "engine": "rules", "transcript": "Archive checked, empty."})
    assert r["frames"][-1]["topology"]["clearance_stability"]["6"] > s6


# ---------------------------------------------------------------- (c) cross-steward conflict
def test_alpha_bravo_conflict_without_correction(svc):
    u = svc.create_session({"preset": "campus-12"})["session_uuid"]
    a = svc.submit_report({"session_uuid": u, "report_id": str(uuid.uuid4()), "source": "typed", "engine": "rules",
                           "transcript": "West restrooms checked, empty.", "callsign": "Alpha"})
    assert a["outcome"] == "ACCEPTED" and axes(svc, u, 7) == ("REPORTED_CLEAR", "UNKNOWN")
    b = svc.submit_report({"session_uuid": u, "report_id": str(uuid.uuid4()), "source": "typed", "engine": "rules",
                           "transcript": "West restrooms locked.", "callsign": "Bravo"})
    ch = b["frames"][0]["changes"][0]
    assert ch["reason"] == "CROSS_STEWARD_CONFLICT" and ch["conflict"]["label"] == "ALPHA ⊥ BRAVO"
    assert axes(svc, u, 7) == ("UNCONFIRMED", "LOCKED")
    assert svc.zone_history(u, 7)["entries"][-1]["conflict"]["label"] == "ALPHA ⊥ BRAVO"   # read back from chDB


def test_same_callsign_or_no_callsign_is_not_a_conflict(svc):
    u = svc.create_session({"preset": "campus-12"})["session_uuid"]
    base = {"session_uuid": u, "source": "typed", "engine": "rules"}
    svc.submit_report({**base, "report_id": "a1", "transcript": "Archive checked, empty.", "callsign": "Alpha"})
    r = svc.submit_report({**base, "report_id": "a2", "transcript": "Archive locked.", "callsign": "Alpha"})
    assert r["frames"][0]["changes"][0]["reason"] == "REVOKED_LOCKED"
    svc.submit_report({**base, "report_id": "b1", "transcript": "Laundry checked, empty."})
    r = svc.submit_report({**base, "report_id": "b2", "transcript": "Laundry locked."})
    assert r["frames"][0]["changes"][0]["reason"] == "REVOKED_LOCKED"


def test_callsign_validation_and_backward_compat(svc):
    from app.service import ApiError
    u = svc.create_session({"preset": "campus-12"})["session_uuid"]
    with pytest.raises(ApiError) as e:
        svc.submit_report({"session_uuid": u, "report_id": "x", "source": "typed", "engine": "rules", "transcript": "a", "callsign": "<script>"})
    assert e.value.status == 422
    with pytest.raises(ApiError) as e:
        svc.submit_report({"session_uuid": u, "report_id": "x", "source": "typed", "engine": "rules", "transcript": "a", "extra": 1})
    assert e.value.status == 400


def test_next_slot_tie_prefers_same_floor_neighbour():
    from app.manifest import load_preset
    m = load_preset("power-block-26")
    st = {z["slot"]: dict(NR) for z in m["zones"]}
    st[14] = dict(RC); st[15] = dict(UL)                      # east bay clear, west bay locked
    t = T.compute(m, st)
    nxt = t["next_optimal_slot"]
    floor = {z["slot"]: z["floor"] for z in m["zones"]}
    assert floor[nxt] == "SV" and 14 in t["adjacency"][str(nxt)]
