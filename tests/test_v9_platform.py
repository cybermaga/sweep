"""SWEEP v9 — durable operational state, op_rev, manual intents, structured hazards, regimes, routes, offline assistant."""
import time
import uuid

import pytest
from conftest import axes, report


@pytest.fixture
def signer(qa_dir):
    from app.audit import Signer
    return Signer(qa_dir / "keys")


def delta(svc, signer=None, preset="delta-campus-12"):
    if signer is not None:
        svc.signer = signer
    return svc.create_session({"preset": preset})["session_uuid"]


def intent(svc, u, slot, it):
    return svc.submit_report({"session_uuid": u, "report_id": str(uuid.uuid4()), "slot": slot, "intent": it})


# ------------------------------------------------------------------ op_rev
def test_op_rev_monotonic_across_reports_modes_checklist_and_0x05(svc, signer):
    from app import codec, field
    u = delta(svc, signer); s = svc.sessions[u]
    seen = [s.op_rev]
    report(svc, u, "Earth Room clear. Podcast Studio clear — correction, Podcast Studio is locked, I couldn't get in.")
    seen.append(s.op_rev)
    for mode, phase in [("fire", None), ("earthquake", "active_shaking"), ("earthquake", "post_shaking"), ("shelter", None), ("blackout", None), ("none", None)]:
        svc.protocols.set(s, mode, phase); seen.append(s.op_rev)
    svc.protocols.set(s, "earthquake"); svc.protocols.check(s, "kitchen_shutoff", True); seen.append(s.op_rev)
    assert seen == sorted(seen) and len(set(seen)) == len(seen) and s.op_rev >= s.revision
    # 0x05 carries op_rev: two snapshots around a mode switch never share a revision with different codes
    pub = signer.key.public_key()
    svc.protocols.set(s, "none")
    a = codec.decode_inc(field.signed_snapshot(svc, signer, u, frame=5)["payload"], 12, pub)
    svc.protocols.set(s, "fire")                                   # blocks the Elevator Lobby (code 4) → codes change
    b = codec.decode_inc(field.signed_snapshot(svc, signer, u, frame=5)["payload"], 12, pub)
    assert b["revision"] == a["revision"] + 1 and b["codes"] != a["codes"] and b["revision"] == s.op_rev


def test_op_rev_guard_and_power_block_honest_limit(svc, signer):
    from app import field
    from app.service import ApiError
    u = delta(svc, signer, "power-block-26")
    with pytest.raises(ApiError, match=r"Acoustic 0x05 snapshot supports up to 16 zones \(this plan has 26\)"):
        field.signed_snapshot(svc, signer, u, frame=5)
    u2 = delta(svc, signer); s = svc.sessions[u2]; s.n_ops = 0x10000
    with pytest.raises(ApiError, match="65535"):
        field.signed_snapshot(svc, signer, u2, frame=5)


# ------------------------------------------------------------------ durable restart
def test_restart_recovers_protocol_phase_checklist_hazards_responders_and_op_rev(qa_dir):
    from app.service import Service
    from app.store import Store
    st = Store(str(qa_dir / "chdb")); svc = Service(st)
    u = delta(svc); s = svc.sessions[u]
    report(svc, u, "Elevator lobby is full of smoke. Someone is injured in Mars Room!")
    svc.protocols.set(s, "earthquake", "active_shaking")
    svc.protocols.check(s, "kitchen_shutoff", True)
    r = svc.field.responder_report(s, {"device_id": "resp-1", "transcript": "Mars Room — person evacuated", "slot": 10})
    r2 = svc.field.responder_report(s, {"device_id": "resp-2", "transcript": "Jupiter Room — person evacuated", "slot": 11})
    svc.field.responder_decide(s, r2["item"]["id"], "dismiss")
    before = {"op": s.op_rev, "mode": svc.protocols.mode(s), "view": svc.protocols.view(s)["checklist"], "hz": dict(s.hazards),
              "pending": [x["id"] for x in svc.field.responders[u] if x["status"] == "PENDING"], "axes": dict(s.state)}
    st.close()
    st2 = Store(str(qa_dir / "chdb")); svc2 = Service(st2); s2 = svc2.sessions[u]
    after = {"op": s2.op_rev, "mode": svc2.protocols.mode(s2), "view": svc2.protocols.view(s2)["checklist"], "hz": dict(s2.hazards),
             "pending": [x["id"] for x in svc2.field.responders[u] if x["status"] == "PENDING"], "axes": dict(s2.state)}
    st2.close()
    assert after == before and before["mode"] == ("earthquake", "active_shaking") and before["hz"] == {2: "SMOKE"}
    assert before["pending"] == [r["item"]["id"]]


# ------------------------------------------------------------------ manual intents
def test_manual_intents_are_fast_deterministic_and_journaled(svc):
    u = delta(svc); s = svc.sessions[u]
    t0 = time.perf_counter(); out = intent(svc, u, 9, "clear"); ms = (time.perf_counter() - t0) * 1000
    assert out["outcome"] == "ACCEPTED" and axes(svc, u, 9)[0] == "REPORTED_CLEAR" and ms < 150     # rules only, no model call
    assert intent(svc, u, 7, "locked")["outcome"] == "ACCEPTED" and axes(svc, u, 7) == ("UNCONFIRMED", "LOCKED")
    assert intent(svc, u, 2, "smoke")["outcome"] == "ACCEPTED" and s.hazards == {2: "SMOKE"} and axes(svc, u, 2)[1] == "LOCKED"
    assert intent(svc, u, 10, "person")["outcome"] == "ACCEPTED" and axes(svc, u, 10)[0] == "PERSON_INSIDE"
    assert intent(svc, u, 11, "recheck")["outcome"] == "ACCEPTED" and axes(svc, u, 11)[0] == "UNCONFIRMED"
    rows = svc.store.session_events_full(u)
    assert [r["transcript"] for r in rows][:2] == ["Earth Room: reported clear (coordinator panel).", "Podcast Studio: door locked."]
    rid = str(uuid.uuid4())                                         # idempotent by report_id
    a = svc.submit_report({"session_uuid": u, "report_id": rid, "slot": 0, "intent": "clear"}); b = svc.submit_report({"session_uuid": u, "report_id": rid, "slot": 0, "intent": "clear"})
    assert a["duplicate"] is False and b["duplicate"] is True


def test_manual_clear_refused_on_person_inside(svc):
    from app.service import ApiError
    u = delta(svc)
    intent(svc, u, 10, "person")
    with pytest.raises(ApiError, match="Open person-inside report in Mars Room"):
        intent(svc, u, 10, "clear")
    assert axes(svc, u, 10)[0] == "PERSON_INSIDE"
    with pytest.raises(ApiError):
        intent(svc, u, 10, "nonsense")


def test_structured_hazards_negations_and_questions(svc):
    u = delta(svc); s = svc.sessions[u]
    report(svc, u, "Is there smoke in the Elevator Lobby?")
    assert s.hazards == {}
    report(svc, u, "Elevator lobby is full of smoke.")
    assert s.hazards == {2: "SMOKE"}
    report(svc, u, "Kitchen clear, no smoke.")
    assert 5 not in s.hazards
    from app.hazards import hazard_of
    assert hazard_of("В холле дым.") == "SMOKE" and hazard_of("Дыма нет.") == "NONE" and hazard_of("Есть ли дым?") is None and hazard_of("Fire exit open") is None
    st = svc.state(u)
    assert st["zones_state"][2]["hazard"] == "SMOKE" and st["hazards"] == {"2": "SMOKE"} and "routes" in st and st["op_rev"] == s.op_rev


# ------------------------------------------------------------------ regimes + routes
def _routes(svc, u, mode, phase=None):
    s = svc.sessions[u]; svc.protocols.set(s, mode, phase); return svc.routes(s)


def test_fire_outward_route_and_smoke_reroute(svc):
    u = delta(svc)
    r = _routes(svc, u, "fire")
    assert r["goal"] == "exit" and r["targets"] == [3]                               # Elevator Lobby prohibited in fire
    earth = next(x for x in r["routes"] if x["from_slot"] == 9)
    assert earth["slots"][-1] == 3 and 2 not in earth["slots"] and earth["status"] == "available"
    report(svc, u, "Podcast Studio is full of smoke.")
    r2 = svc.routes(svc.sessions[u])
    e2 = next(x for x in r2["routes"] if x["from_slot"] == 9)
    assert 7 not in e2["slots"] and e2["slots"][-1] == 3                              # rerouted around the smoke
    assert all(x["slots"] == [] and x["status"] == "unavailable" or x["slots"] for x in r2["routes"])


def test_earthquake_hold_vs_post_shaking_glass_avoidance(svc):
    u = delta(svc)
    h = _routes(svc, u, "earthquake", "active_shaking")
    assert h["goal"] == "hold" and h["hold"] and h["routes"] == []
    p = _routes(svc, u, "earthquake", "post_shaking")
    assert p["goal"] == "exit"
    earth = next(x for x in p["routes"] if x["from_slot"] == 9)
    assert 8 not in earth["slots"][1:-1] or earth["status"] == "caution"              # the Atrium (glass span) is avoided when possible
    assert earth["status"] == "available"


def test_shelter_inward_routing_and_reroute_when_a_shelter_is_lost(svc):
    u = delta(svc)
    r = _routes(svc, u, "shelter")
    assert r["goal"] == "shelter" and r["targets"] == [6, 7] and svc.protocols.view(svc.sessions[u])["provenance"] == "SIMULATED_TOPOLOGY"
    lounge = next(x for x in r["routes"] if x["from_slot"] == 0)
    assert lounge["slots"][-1] in (6, 7) and lounge["kind"] == "shelter"
    report(svc, u, "Call Booths door locked.")
    r2 = svc.routes(svc.sessions[u])
    assert r2["targets"] == [7] and r2["disqualified"] == [6]
    assert all(x["slots"][-1] == 7 for x in r2["routes"] if x["slots"])


def test_blackout_and_normal_sweep_do_not_auto_evacuate(svc):
    u = delta(svc)
    b = _routes(svc, u, "blackout")
    assert b["goal"] == "inspect" and b["routes"] == [] and svc.protocols.view(svc.sessions[u])["priority"] == [2, 6, 7]
    n = _routes(svc, u, "none")
    assert n["mode"] == "none" and n["goal"] == "inspect" and n["routes"] == []


def test_unavailable_route_is_explicit_never_slot_zero(svc):
    u = delta(svc); s = svc.sessions[u]
    svc.protocols.set(s, "fire")
    report(svc, u, "The Assembly is full of smoke.")                               # the only open exit in fire mode is gone
    r = svc.routes(s)
    assert r["targets"] == [] and all(x["status"] == "unavailable" and x["slots"] == [] and "blocked" in x["reason"] for x in r["routes"])


def test_session_record_carries_operational_state(svc, signer):
    from app import service as SV
    u = delta(svc, signer); s = svc.sessions[u]
    svc.protocols.set(s, "earthquake")
    doc = SV.session_record(svc, signer, u)
    assert doc["operational_revision"] == s.op_rev and doc["active_protocol"] == {"mode": "earthquake", "phase": "post_shaking"}
    assert doc["unresolved_prevention_tasks"][0]["id"] == "kitchen_shutoff" and doc["topology_provenance"] == "SIMULATED_REHEARSAL_TOPOLOGY"
    from app.audit import verify
    assert verify(doc)


# ------------------------------------------------------------------ assistant
def test_assistant_read_only_bilingual_and_never_calls_unchecked_safe(svc):
    from app import assistant as AS
    u = delta(svc); s = svc.sessions[u]
    report(svc, u, "Elevator lobby is full of smoke. Someone is injured in Mars Room!")
    svc.protocols.set(s, "fire")
    op, rev = s.op_rev, s.revision
    for q, lang, kind in [("What is happening right now?", "en", "status"), ("Что сейчас происходит?", "ru", "status"),
                          ("Where should people move?", "en", "where"), ("Куда вести людей в этом режиме ЧС?", "ru", "where"),
                          ("What should I check next?", "en", "next"), ("Что проверить и нажать дальше?", "ru", "next"),
                          ("How does SWEEP work offline?", "en", "offline"), ("Как пользоваться платформой без интернета?", "ru", "offline"),
                          ("tell me a joke about the building", "en", "free")]:
        a = AS.answer(svc, u, q, lang, use_model=False)
        assert a["kind"] == kind and a["answer"] and a["op_rev"] == op, (q, a)
        if kind == "status":
            assert ("unknown, not safe" in a["answer"]) or ("это не «безопасно»" in a["answer"])
        if lang == "ru":
            assert a["voice"] is None and "Phonon" in a["voice_note"]
    assert s.op_rev == op and s.revision == rev                                     # read-only
    w = AS.answer(svc, u, "Where should people move?", "en", use_model=False)
    assert "The Assembly" in w["answer"] and 3 in w["focus_slots"] and 10 in w["focus_slots"]
    n = AS.answer(svc, u, "What should I check next?", "en", use_model=False)
    assert n["cta"]["action"] == "open_room" and n["cta"]["slot"] == 10
    from app.service import ApiError
    with pytest.raises(ApiError):
        AS.answer(svc, "00000000-0000-0000-0000-000000000000", "hi", "en", use_model=False)


def test_assistant_fallback_is_fast_without_model(svc):
    from app import assistant as AS
    u = delta(svc)
    t0 = time.perf_counter(); a = AS.answer(svc, u, "why is this taking so long", "en", use_model=False)
    assert a["source"] == "fallback" and (time.perf_counter() - t0) * 1000 < 50
