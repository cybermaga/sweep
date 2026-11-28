"""Round 10 (feature freeze): PERSON_INSIDE (wire code 6), model-binding support rules, judge trap,
human-centred sign-off with a mandatory reason, Qwen fast path."""
import json
import uuid

import pytest

from conftest import axes, make_manifest, report

DEMO_PERSON = "Someone's on the floor in the archive… Correction: not archive, next door in the laundry room, conscious and breathing!"
FULL = "B2 east and west restrooms checked. Both empty… Correction: east only. West was locked."


@pytest.fixture
def signer(qa_dir):
    from app.audit import Signer
    return Signer(qa_dir / "keys")


def campus(svc):
    return svc.create_session({"preset": "campus-12"})["session_uuid"]


# ---------------------------------------------------------------- wire code 6
def test_code6_roundtrip_and_code7_reserved():
    from app import codec
    p = codec.encode(0x8C5A, 42, 3, [6] + [0] * 11 + [6] * 52)
    d = codec.decode(p, 64)
    assert d["codes"][0] == 6 and d["codes"][12:] == [6] * 52
    assert codec.CODES[6] == ("PERSON_INSIDE", "UNKNOWN") and 7 not in codec.CODES
    for door in ("UNKNOWN", "ACCESSIBLE", "LOCKED"):
        assert codec.axes_code("PERSON_INSIDE", door) == 6
    with pytest.raises(codec.PacketError):
        codec.encode(0x8C5A, 42, 3, [7] * 6)


# ---------------------------------------------------------------- reducer
def test_apply_op_person_priority_and_door_keep():
    from app import pipeline as P
    blank = {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"}
    clear = {"inspection_status": "REPORTED_CLEAR", "door_access": "ACCESSIBLE"}
    assert P.apply_op(blank, "PERSON_INSIDE", "LOCKED") == ({"inspection_status": "PERSON_INSIDE", "door_access": "LOCKED"}, "PERSON_INSIDE")
    assert P.apply_op(clear, "PERSON_INSIDE", "KEEP")[0] == {"inspection_status": "PERSON_INSIDE", "door_access": "ACCESSIBLE"}
    pin = {"inspection_status": "PERSON_INSIDE", "door_access": "ACCESSIBLE"}
    assert P.apply_op(pin, "KEEP", "LOCKED")[0] == {"inspection_status": "PERSON_INSIDE", "door_access": "LOCKED"}
    assert P.apply_op(pin, "REPORTED_CLEAR", "KEEP") == ({"inspection_status": "REPORTED_CLEAR", "door_access": "ACCESSIBLE"}, "EVACUATED")
    assert P.apply_op(pin, "UNCONFIRMED", "KEEP")[1] == "PERSON_RETRACTED"
    with pytest.raises(P.ReviewNeeded):   # LOCKED -> green still needs explicit access
        P.apply_op({"inspection_status": "PERSON_INSIDE", "door_access": "LOCKED"}, "REPORTED_CLEAR", "KEEP")


# ---------------------------------------------------------------- Rules end to end on Campus 12
def test_rules_person_inside_with_location_correction(svc):
    u = campus(svc)
    r = report(svc, u, DEMO_PERSON)
    assert r["outcome"] == "ACCEPTED", r["issue"]
    assert axes(svc, u, 9) == ("UNCONFIRMED", "UNKNOWN")          # archive rolled back
    assert axes(svc, u, 10) == ("PERSON_INSIDE", "UNKNOWN")       # laundry is the casualty zone
    reasons = [(c["slot"], c["reason"]) for f in r["frames"] for c in f["changes"]]
    assert reasons == [(9, "PERSON_INSIDE"), (9, "PERSON_RETRACTED"), (10, "PERSON_INSIDE")]
    assert r["summary_text"].startswith("Person inside: Laundry. Rescue needed.")
    snap = svc.snapshot(u)
    from app import codec
    assert codec.decode(snap["payload"], 12)["codes"][10] == 6
    h = svc.zone_history(u, 10)
    assert h["inspection_status"] == "PERSON_INSIDE" and "conscious and breathing" in h["entries"][-1]["quote"]


def test_rules_person_needs_explicit_evacuation(svc):
    u = campus(svc)
    assert report(svc, u, "Casualty in the laundry, trapped behind the shelving.")["outcome"] == "ACCEPTED"
    assert axes(svc, u, 10)[0] == "PERSON_INSIDE"
    assert report(svc, u, "Laundry door is locked now.")["outcome"] == "ACCEPTED"
    assert axes(svc, u, 10) == ("PERSON_INSIDE", "LOCKED")         # door-only news keeps the casualty
    assert report(svc, u, "Laundry is clear.")["outcome"] == "NEEDS_REVIEW"
    assert axes(svc, u, 10) == ("PERSON_INSIDE", "LOCKED")
    assert report(svc, u, "Laundry door now open.")["outcome"] == "ACCEPTED"
    r = report(svc, u, "Casualty brought out of the laundry, room empty now.")
    assert r["outcome"] == "ACCEPTED" and axes(svc, u, 10) == ("REPORTED_CLEAR", "ACCESSIBLE")
    assert "person evacuated" in r["summary_text"]


@pytest.mark.parametrize("text", ["No casualties in the archive, checked and empty.", "Archive checked, nobody injured, empty."])
def test_absence_of_people_is_not_person_inside(svc, text):
    u = campus(svc)
    assert report(svc, u, text)["outcome"] == "ACCEPTED"
    assert axes(svc, u, 9) == ("REPORTED_CLEAR", "UNKNOWN")


# ---------------------------------------------------------------- judge trap
@pytest.mark.parametrize("text", ["All clear on the ground floor.", "Everything is clear on B2.", "Whole building checked, all good."])
def test_judge_trap_general_all_clear_changes_nothing(svc, text):
    u = campus(svc)
    r = report(svc, u, text)
    assert r["outcome"] == "NO_CHANGE" and r["issue"].startswith("general “all clear” is not accepted")
    assert all(axes(svc, u, i) == ("NO_REPORT", "UNKNOWN") for i in range(12))


def test_model_unnamed_all_clear_is_rejected_by_verifier():
    """Even if a model emits ops for an area-wide all-clear, the deterministic verifier refuses them."""
    from app import lexicon as L, pipeline as P
    from app.manifest import load_preset
    m = load_preset("campus-12"); lex = L.Lexicon(m)
    st = {z["slot"]: {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for z in m["zones"]}
    t = "All clear on the ground floor."
    ph = P.segment(t)[0]
    bad = {"ops": [{"slot": s, "inspection": "REPORTED_CLEAR", "door": "KEEP", "quote": t} for s in range(6)], "review": []}
    with pytest.raises(P.UnnamedAllClear):
        P.verify(t, ph, lex, st, [], bad, 12, model_binding=True)


# ---------------------------------------------------------------- model binding: conversational wording vs hard interlocks
def _cues(t):
    from app import lexicon as L
    return L.cues(L.tokenize(t), t)


BLANK = {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"}


@pytest.mark.parametrize("quote,ins,door", [
    ("Ground floor west washroom's bolted shut", "UNCONFIRMED", "LOCKED"),
    ("Triage is empty, front desk too.", "REPORTED_CLEAR", "KEEP"),
    ("linen room all good.", "REPORTED_CLEAR", "KEEP"),
    ("Lane one and lane four walked, no stowaways.", "REPORTED_CLEAR", "KEEP"),
    ("Bow store checked, door left open, nobody inside.", "REPORTED_CLEAR", "ACCESSIBLE"),
    ("Starboard tunnel, negative, hatch dogged shut.", "UNCONFIRMED", "LOCKED"),
    ("No smoke in the archive, all good.", "REPORTED_CLEAR", "KEEP"),
])
def test_model_binding_accepts_conversational_wording(quote, ins, door):
    from app import pipeline as P
    assert P.support_issue(_cues(quote), ins, door, BLANK, False, model_binding=True) is None


@pytest.mark.parametrize("quote,ins,door", [
    ("front desk too.", "REPORTED_CLEAR", "KEEP"), ("linen room all good.", "REPORTED_CLEAR", "KEEP"),
    ("Ground floor west washroom's bolted shut", "UNCONFIRMED", "LOCKED"), ("hatch dogged shut.", "UNCONFIRMED", "LOCKED"),
    ("door left open", "KEEP", "ACCESSIBLE")])
def test_rules_binding_still_requires_lexicon_words(quote, ins, door):
    """Rules/Regex keep the literal word checks unchanged: that is exactly what the model is allowed to go beyond."""
    from app import pipeline as P
    assert P.support_issue(_cues(quote), ins, door, BLANK, False, model_binding=False) is not None


@pytest.mark.parametrize("quote", [
    "O2 plant looks fine from the corridor, didn't go in.", "Cold room not done yet", "Gas room hasn't been checked.",
    "Archive clear? Has anyone been in?", "I think the archive is probably clear.", "Scratch that, archive clear.",
    "Archive is locked, clear inside I guess", "Archive clear, someone's still inside",
])
def test_model_binding_keeps_hard_interlocks(quote):
    from app import pipeline as P
    assert P.support_issue(_cues(quote), "REPORTED_CLEAR", "KEEP", BLANK, False, model_binding=True) is not None


def test_model_binding_person_needs_evacuation():
    from app import pipeline as P
    pin = {"inspection_status": "PERSON_INSIDE", "door_access": "ACCESSIBLE"}
    assert P.support_issue(_cues("Laundry all good."), "REPORTED_CLEAR", "KEEP", pin, False, True) is not None
    assert P.support_issue(_cues("Laundry casualty rescued, room empty."), "REPORTED_CLEAR", "KEEP", pin, False, True) is None
    assert P.support_issue(_cues("Laundry not confirmed."), "UNCONFIRMED", "KEEP", pin, False, True) is not None
    assert P.support_issue(_cues("not laundry, the archive"), "UNCONFIRMED", "KEEP", pin, True, True) is None


# ---------------------------------------------------------------- human-centred sign-off
def test_signoff_warning_override_with_reason(svc, signer):
    from app import service as SV
    from app.audit import verify
    u = campus(svc)
    assert report(svc, u, FULL)["outcome"] == "ACCEPTED"
    assert report(svc, u, DEMO_PERSON)["outcome"] == "ACCEPTED"
    code, doc = SV.signoff(svc, signer, u)
    assert code == 409 and doc["decision"] == "INCOMPLETE_SWEEP_WARNING" and doc["default_action"] == "KEEP_SWEEP_OPEN"
    assert doc["person_inside"] == [{"slot": 10, "name": "Laundry", "floor": "B2", "door_access": "UNKNOWN"}]
    assert [x["name"] for x in doc["locked"]] == ["West Restrooms"] and doc["no_report"] == 8
    for bad in ("", "ok", "  no  ", "abc\x01def"):
        with pytest.raises(SV.ApiError) as e:
            SV.signoff(svc, signer, u, bad)
        assert e.value.status == 422
    reason = "B2 West sealed for renovation, keyholder confirmed"
    code, doc = SV.signoff(svc, signer, u, reason)
    assert code == 200 and doc["decision"] == "OVERRIDE_WITH_EXCEPTIONS" and doc["override_reason"] == reason
    rec = doc["record"]
    assert rec["type"] == "OVERRIDE_WITH_EXCEPTIONS" and rec["not_a_clearance"] is True and verify(rec)
    assert rec["exceptions"]["person_inside"][0]["name"] == "Laundry" and rec["override_reason"] == reason
    rows = svc.store.query_rows("SELECT decision, document FROM signoffs WHERE session_uuid = {u:String} ORDER BY created_at", {"u": u})
    assert [r["decision"] for r in rows] == ["INCOMPLETE_SWEEP_WARNING", "OVERRIDE_WITH_EXCEPTIONS"]
    assert json.loads(rows[-1]["document"])["override_reason"] == reason
    c = svc.store.signoff_counts(u)
    assert int(c["blocked"]) == 1 and int(c["override"]) == 1 and int(c["certified"]) == 0
    a = SV.analytics(svc, u)
    assert a["signoffs_override"] == 1 and a["person_inside"][0]["slot"] == 10


def test_signoff_clean_sweep_certifies_without_reason(svc, signer):
    from app import service as SV
    m = make_manifest(6)
    u = svc.create_session({"manifest": m})["session_uuid"]
    for i in range(6):
        assert report(svc, u, f"Room {i} vault checked, empty.")["outcome"] == "ACCEPTED"
    code, doc = SV.signoff(svc, signer, u)
    assert code == 200 and doc["decision"] == "CLEARANCE_CERTIFIED"


# ---------------------------------------------------------------- Qwen fast path
def test_qwen_fast_path_skips_tokenizer_calls(monkeypatch):
    from app import lexicon as L, qwen as Q
    from app.manifest import load_preset
    calls = []
    monkeypatch.setattr(Q, "count_tokens", lambda m: calls.append(1) or 10)
    for pid in ("campus-12", "a320-mro-12", "power-block-26"):
        lex = L.Lexicon(load_preset(pid))
        st = {z["slot"]: {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for z in lex.zones}
        assert Q.pages_for(lex, "x" * 399, [], st) == [sorted(z["slot"] for z in lex.zones)]
    assert calls == []
    lex = L.Lexicon(load_preset("campus-12"))
    st = {z["slot"]: {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for z in lex.zones}
    Q.pages_for(lex, "x" * 400, [], st)
    assert calls, "long phases keep the exact token count"


def test_qwen_prompt_has_no_rect_and_static_prefix():
    from app import lexicon as L, qwen as Q
    from app.manifest import load_preset
    lex = L.Lexicon(load_preset("campus-12"))
    st = {z["slot"]: {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for z in lex.zones}
    a = Q._messages(lex, list(range(12)), "Lobby clear.", [], st)
    st[0] = {"inspection_status": "REPORTED_CLEAR", "door_access": "UNKNOWN"}
    b = Q._messages(lex, list(range(12)), "Archive locked.", [6, 7], st, True)
    ua, ub = json.loads(a[-1]["content"]), json.loads(b[-1]["content"])
    assert list(ua)[:2] == ["PLAN", "FLOORS"] and all(len(z) == 4 for z in ua["PLAN"])
    assert a[:-1] == b[:-1]
    pre = a[-1]["content"].split('"FOCUS_GROUP"')[0]
    assert b[-1]["content"].startswith(pre)       # byte-identical prefix up to the changing fields
    assert "PERSON_INSIDE" in json.dumps(Q.schema([0, 1]))
