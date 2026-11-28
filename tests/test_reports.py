import json
import threading
import uuid

import pytest

from app.service import ApiError, Service
from app.store import Store
from conftest import axes, make_manifest, report

DEMO = "B2 east and west restrooms checked. Both empty… Correction: east only. West was locked."
RC, UL, UN, NR = ("REPORTED_CLEAR", "UNKNOWN"), ("UNCONFIRMED", "LOCKED"), ("UNCONFIRMED", "UNKNOWN"), ("NO_REPORT", "UNKNOWN")


def new(svc, preset="campus-12"):
    return svc.create_session({"preset": preset})["session_uuid"]


def test_full_exchange_frames_and_quote(svc):
    u = new(svc)
    r = report(svc, u, DEMO)
    assert r["outcome"] == "ACCEPTED" and len(r["frames"]) == 2
    f1, f2 = r["frames"]
    assert (f1["no_report"], f2["no_report"]) == (10, 10)
    ch = next(c for c in f2["changes"] if c["slot"] == 7)
    assert ch["reason"] == "REVOKED_LOCKED"
    assert ch["before"] == {"inspection_status": "REPORTED_CLEAR", "door_access": "UNKNOWN"}
    assert ch["after"] == {"inspection_status": "UNCONFIRMED", "door_access": "LOCKED"}
    assert (ch["start_cp"], ch["end_cp"]) == (71, 87) and DEMO[71:87] == "West was locked."
    assert axes(svc, u, 6) == RC and axes(svc, u, 7) == UL
    assert svc.snapshot(u)["payload"] == "AYxaKgIAAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAH_ya7"


def test_two_transmissions_equal_one_report(svc):
    a, b = new(svc), new(svc)
    report(svc, a, DEMO)
    report(svc, b, "B2 east and west restrooms checked. Both empty.")
    r2 = report(svc, b, "Correction: east only. West was locked.")
    assert r2["outcome"] == "ACCEPTED"
    assert svc.sessions[a].state == svc.sessions[b].state
    r3 = report(svc, b, "Fishbowl checked and empty. The back pantry was locked.")
    assert r3["no_report"] == 8 and axes(svc, b, 6) == RC and axes(svc, b, 7) == UL


def test_isolated_correction_needs_clarification(svc):
    u = new(svc)
    r = report(svc, u, "Correction: east only. West was locked.")
    assert r["outcome"] == "NEEDS_REVIEW" and r["frames"] == [] and r["no_report"] == 12


@pytest.mark.parametrize("text", ["All clear.", "Can you check the archive?", "Please check the lobby.",
                                  "I think the archive is clear.", "", "   "])
def test_no_green_from_unnamed_or_non_reports(svc, text):
    u = new(svc)
    r = report(svc, u, text)
    assert r["outcome"] in ("NO_CHANGE", "NEEDS_REVIEW")
    assert all(s["inspection_status"] == "NO_REPORT" for s in svc.sessions[u].state.values())


def test_landmark_and_negation(svc):
    u = new(svc)
    report(svc, u, "The archive next to the plant room is clear.")
    assert axes(svc, u, 9) == RC and axes(svc, u, 8) == NR
    report(svc, u, "Lobby not checked yet.")
    assert axes(svc, u, 2) == UN


def test_left_right_coordination_aviation(svc):
    u = new(svc, "a320-mro-12")
    r = report(svc, u, "Left and right engine cowlings checked. Both clear… Correction: left only. Right cowling was locked.")
    assert r["outcome"] == "ACCEPTED" and axes(svc, u, 6) == RC and axes(svc, u, 7) == UL and r["no_report"] == 10


def test_east_west_transformers_energy(svc):
    u = new(svc, "power-block-26")
    r = report(svc, u, "East and west transformer bays checked. Both clear… Correction: east only. West transformer was locked.")
    assert r["outcome"] == "ACCEPTED" and axes(svc, u, 14) == RC and axes(svc, u, 15) == UL and r["no_report"] == 24


def test_retract_locked_unlocked_rechecked(svc):
    u = new(svc)
    report(svc, u, "Archive checked, empty.")
    assert axes(svc, u, 9) == RC
    report(svc, u, "Archive door locked.")
    assert axes(svc, u, 9) == UL
    r = report(svc, u, "Archive is clear.")                          # green after lock needs access + recheck
    assert r["outcome"] == "NEEDS_REVIEW" and axes(svc, u, 9) == UL
    report(svc, u, "Archive now unlocked.")
    assert axes(svc, u, 9) == ("UNCONFIRMED", "ACCESSIBLE")
    report(svc, u, "Archive checked again, empty.")
    assert axes(svc, u, 9) == ("REPORTED_CLEAR", "ACCESSIBLE")


def test_aliases_on_two_floors(svc):
    m = make_manifest(8, floors=("L1", "L2"), names=["East Stair", "East Stair", "West Stair", "West Stair",
                                                      "Plant", "Store", "Lobby", "Roof"])
    for z in m["zones"][:4]:
        z["aliases"] = ["escape stair"]
    u = svc.create_session({"manifest": m})["session_uuid"]
    r = report(svc, u, "East stair checked, empty.")                 # same name on L1 and L2
    assert r["outcome"] == "NEEDS_REVIEW"
    r = report(svc, u, "Floor L2 east stair checked, empty.")
    assert r["outcome"] == "ACCEPTED" and axes(svc, u, 1) == RC and axes(svc, u, 0) == NR


def test_phase_atomicity(svc):
    u = new(svc)
    r = report(svc, u, "B2 east and west restrooms checked. Both empty… Correction: the north toilets were locked.")
    assert r["outcome"] == "NEEDS_REVIEW"
    assert all(s["inspection_status"] == "NO_REPORT" for s in svc.sessions[u].state.values())
    assert svc.sessions[u].revision == 0


def test_idempotency_and_conflict(svc):
    u = new(svc)
    rid = str(uuid.uuid4())
    a = report(svc, u, DEMO, rid=rid)
    b = report(svc, u, DEMO, rid=rid)
    assert not a["duplicate"] and b["duplicate"] and a["frames"] == b["frames"]
    with pytest.raises(ApiError) as e:
        changed = DEMO.replace("West was", "West is")
        assert changed != DEMO
        report(svc, u, changed, rid=rid)
    assert e.value.status == 409
    assert len(svc.store.session_events(u)) == 1


def test_concurrent_same_report_id(svc):
    u = new(svc)
    rid = str(uuid.uuid4())
    out = []
    ts = [threading.Thread(target=lambda: out.append(report(svc, u, DEMO, rid=rid))) for _ in range(2)]
    [t.start() for t in ts]; [t.join() for t in ts]
    assert sorted(o["duplicate"] for o in out) == [False, True]
    assert len(svc.store.session_events(u)) == 1


def test_unknown_session_and_bad_input(svc):
    with pytest.raises(ApiError) as e:
        report(svc, "nope", DEMO)
    assert e.value.status == 404
    u = new(svc)
    with pytest.raises(ApiError) as e:
        svc.submit_report({"session_uuid": u, "report_id": "x", "source": "radio", "engine": "rules", "transcript": "a"})
    assert e.value.status == 422
    with pytest.raises(ApiError) as e:
        svc.create_session({"manifest": make_manifest(5)})
    assert e.value.status == 422 and "$.zones" in e.value.message


def test_chdb_persistence_after_restart(qa_dir):
    st = Store(str(qa_dir / "chdb")); s1 = Service(st)
    u = s1.create_session({"preset": "campus-12"})["session_uuid"]
    report(s1, u, DEMO)
    snap1, hist1 = s1.snapshot(u), s1.zone_history(u, 7)
    st.close()
    st2 = Store(str(qa_dir / "chdb")); s2 = Service(st2)
    assert s2.snapshot(u) == snap1
    h2 = s2.zone_history(u, 7)
    assert [e["quote"] for e in h2["entries"]] == [e["quote"] for e in hist1["entries"]] == \
        ["B2 east and west restrooms checked. Both empty…", "West was locked."]
    assert s2.state(u)["last_frame"]["revision"] == 2
    st2.close()


def test_slot_63_reachable(svc):
    m = make_manifest(64)
    m["zones"][63]["name"] = "Deep Vault"
    u = svc.create_session({"manifest": m})["session_uuid"]
    r = report(svc, u, "Deep vault checked, empty.")
    assert r["outcome"] == "ACCEPTED" and axes(svc, u, 63) == RC
    snap = svc.snapshot(u)
    from app import codec
    assert codec.decode(snap["payload"], 64)["codes"][63] == 1


def test_new_session_keeps_old_history(svc):
    u1 = new(svc); report(svc, u1, DEMO)
    u2 = new(svc)
    assert svc.sessions[u2].no_report() == 12 and svc.sessions[u1].no_report() == 10
    assert svc.state(None)["session_uuid"] == u2


def test_model_binding_not_blocked_by_regex_but_rules_is(svc):
    """LLM output: verbatim quote + valid slot + support checks; slot binding is not cut by the regex lexicon."""
    from app import lexicon as L, pipeline as P
    from app.manifest import load_preset
    m = load_preset("a320-mro-12"); lex = L.Lexicon(m)
    st = {z["slot"]: {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for z in m["zones"]}
    t = "Port nacelle checked, clear."                       # paraphrase: lexicon does not know "port nacelle"
    ph = P.segment(t)[0]
    out = {"ops": [{"slot": 6, "inspection": "REPORTED_CLEAR", "door": "KEEP", "quote": "Port nacelle checked, clear."}], "review": []}
    ops = P.verify(t, ph, lex, st, [], out, 12, model_binding=True)
    assert ops[0].slot == 6 and ops[0].via == "model"
    with pytest.raises(P.ReviewNeeded, match="does not name zone"):
        P.verify(t, ph, lex, st, [], out, 12, model_binding=False)
    bad = {"ops": [{"slot": 6, "inspection": "REPORTED_CLEAR", "door": "KEEP", "quote": "not in the text"}], "review": []}
    with pytest.raises(P.ReviewNeeded, match="verbatim"):
        P.verify(t, ph, lex, st, [], bad, 12, model_binding=True)
    t2 = "Port nacelle not checked yet?"
    q = {"ops": [{"slot": 6, "inspection": "REPORTED_CLEAR", "door": "KEEP", "quote": t2}], "review": []}
    with pytest.raises(P.ReviewNeeded):
        P.verify(t2, P.segment(t2)[0], lex, st, [], q, 12, model_binding=True)
    kk = {"ops": [{"slot": 6, "inspection": "KEEP", "door": "KEEP", "quote": "Port nacelle"}], "review": []}
    with pytest.raises(P.ReviewNeeded, match="KEEP/KEEP"):
        P.verify(t, ph, lex, st, [], kk, 12, model_binding=True)
