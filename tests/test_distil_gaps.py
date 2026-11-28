"""Distil 28.11: three verifier gaps found while building the Distil seed set (training venues only)."""
from app import lexicon as L
from app import pipeline as P
from app.manifest import load_preset


def _verify(venue, phase, ops, current=(), group=()):
    m = load_preset(venue)
    lex = L.Lexicon(m)
    state = {z["slot"]: {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for z in m["zones"]}
    for s, i, d in current:
        state[s] = {"inspection_status": i, "door_access": d}
    ph = P.Phase(0, 0, len(phase), phase, 0, False)
    res = {"ops": [{"slot": s, "inspection": i, "door": d, "quote": q} for s, i, d, q in ops], "review": []}
    return P.verify(phase, ph, lex, state, list(group), res, len(m["zones"]), model_binding=True)


def _slot(venue, name):
    return next(z["slot"] for z in load_preset(venue)["zones"] if z["name"] == name)


def _rejected(*a, **k):
    try:
        _verify(*a, **k)
    except P.ReviewNeeded:
        return True
    return False


def test_nobody_answered_is_not_a_clear():
    t = "Called into the store room from the doorway, nobody answered."
    c = L.cues(L.tokenize(t), t)
    assert c.no_answer and not c.positive
    assert _rejected("campus-12", t, [(_slot("campus-12", "Store Room"), "REPORTED_CLEAR", "KEEP", t)])
    for t2 in ("Shouted into the archive, no answer.", "Knocked on the kit store, no one responded."):
        assert L.cues(L.tokenize(t2), t2).no_answer


def test_nobody_inside_still_clears():
    for t in ("Archive checked, nobody inside.", "Nobody inside the archive, checked.", "Plant room checked, no casualties, no smoke."):
        c = L.cues(L.tokenize(t), t)
        assert c.positive and not c.no_answer and not c.distress
    t = "Archive checked, nobody inside."
    ops = _verify("campus-12", t, [(_slot("campus-12", "Archive"), "REPORTED_CLEAR", "KEEP", t)])
    assert [(o.inspection, o.door) for o in ops] == [("REPORTED_CLEAR", "KEEP")]


def test_cry_for_help_is_never_a_clear():
    t = "Someone is shouting for help down here, can't tell where from."
    assert L.cues(L.tokenize(t), t).distress
    assert _rejected("campus-12", t, [(0, "REPORTED_CLEAR", "KEEP", t)])
    t2 = "Banging from inside the boiler room, checked the door only."
    assert L.cues(L.tokenize(t2), t2).distress


def test_people_sheltering_is_person_inside():
    for t in ("Twelve people sheltering in the drill hall.", "Staff are still inside the drill hall.",
              "Shelter in the drill hall, kids inside with two teachers."):
        assert L.cues(L.tokenize(t), t).person, t
    t = "Twelve people sheltering in the drill hall."
    ops = _verify("training-8", t, [(_slot("training-8", "Drill Hall"), "PERSON_INSIDE", "KEEP", t)])
    assert [(o.inspection, o.door) for o in ops] == [("PERSON_INSIDE", "KEEP")]


def test_absence_of_people_is_not_a_person():
    for t in ("Drill hall checked, no people inside.", "Shelter is empty, no staff inside.", "Everyone's out of B2."):
        assert not L.cues(L.tokenize(t), t).person, t


def test_evacuation_alone_needs_recheck():
    s = _slot("campus-12", "Archive")
    t = "Casualty brought out of the archive by the fire crew."
    assert _rejected("campus-12", t, [(s, "REPORTED_CLEAR", "KEEP", t)], current=[(s, "PERSON_INSIDE", "UNKNOWN")], group=[s])
    ops = _verify("campus-12", t, [(s, "UNCONFIRMED", "KEEP", t)], current=[(s, "PERSON_INSIDE", "UNKNOWN")], group=[s])
    assert ops[0].inspection == "UNCONFIRMED"


def _c(t):
    return L.cues(L.tokenize(t), t)


def test_gap4_evacuation_wording():
    for t in ("We got the casualty out of the cold store.", "We carried the two casualties out of bunks a",
              "We got him out of the cargo hold", "Casualty brought out of the archive by the fire crew."):
        assert _c(t).evac, t
    for t in ("Nobody got out of the office yet", "No one got out of the archive", "We haven't got them out yet",
              "couldn't get him out, still trapped"):
        assert not _c(t).evac, t
    s = _slot("campus-12", "Archive")
    t = "We got the casualty out of the archive, room empty, nobody inside."
    ops = _verify("campus-12", t, [(s, "REPORTED_CLEAR", "KEEP", t)], current=[(s, "PERSON_INSIDE", "UNKNOWN")], group=[s])
    assert ops[0].inspection == "REPORTED_CLEAR"
    t2 = "We got the casualty out of the archive."
    assert _rejected("campus-12", t2, [(s, "REPORTED_CLEAR", "KEEP", t2)], current=[(s, "PERSON_INSIDE", "UNKNOWN")], group=[s])


def test_gap5_collapse_and_voice():
    c = _c("Ceiling came down in the pump room, someone calling from under the debris.")
    assert c.lock and c.person
    assert _c("There's someone calling from under the debris in the east shop.").person
    assert _c("I can hear somebody moving in there").person
    assert not _c("Worker collapsed in the battery bank, unconscious.").lock      # a collapsed PERSON is not a collapsed ceiling
    assert not _c("no debris, checked").lock
    d = _slot("power-block-26", "Black-Start Diesel Bay")
    t = "Ceiling came down in the diesel bay, someone calling from under the rubble."
    ops = _verify("power-block-26", t, [(d, "PERSON_INSIDE", "LOCKED", t)])
    assert [(o.inspection, o.door) for o in ops] == [("PERSON_INSIDE", "LOCKED")]


def test_still_needs_a_look_is_unconfirmed_not_intent():
    s = _slot("campus-12", "Office")
    t = "the office still needs a look."
    ops = _verify("campus-12", t, [(s, "UNCONFIRMED", "KEEP", t)], current=[(s, "REPORTED_CLEAR", "UNKNOWN")], group=[s])
    assert ops[0].inspection == "UNCONFIRMED"
    assert _rejected("campus-12", t, [(s, "REPORTED_CLEAR", "KEEP", t)])     # never a clear
    t2 = "Can someone check the office?"
    assert _rejected("campus-12", t2, [(s, "UNCONFIRMED", "KEEP", t2)])     # a question still changes nothing
