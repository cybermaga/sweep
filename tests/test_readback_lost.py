"""A speaker who does not know where they are gets a plain instruction (fixed template), never an invented room."""
from app import readback as RB

M = {"zones": [{"slot": 0, "name": "Babylon A.1"}, {"slot": 1, "name": "Jungle A.2"}, {"slot": 2, "name": "Cantina Kitchen"}]}


def _rb(text):
    return RB.build(M, {"transcript": text, "proposal": {"status": "NEEDS_REVIEW", "items": []}})


def test_lost_speaker_gets_the_instruction_and_every_room_as_one_tap():
    for text in ("I don't know which room I'm in, help me", "Help, I am lost", "I have no idea where I am", "Where am I? There is smoke"):
        r = _rb(text)
        assert r["kind"] == "clarify" and r.get("all_rooms") and len(r["options"]) == 3, text
        assert "Stay where you are" in r["text"] and "nearest door" in r["text"], text
    assert _rb("Where am I? There is smoke")["text"].startswith("Fire or smoke — ")
    assert _rb("Help, I am lost")["text"].startswith("A person needing help — ")


def test_a_named_room_is_never_overridden_by_the_lost_template():
    r = _rb("I think I am lost near Jungle A.2")
    assert "Jungle A.2" in " ".join(o["name"] for o in r["options"]) and "Stay where you are" not in r["text"]


def test_ordinary_unmatched_report_keeps_the_short_question():
    r = _rb("The corridor is empty")
    assert r["text"].endswith("Which room? Tap it below or say the room name.")


def test_a_described_room_is_offered_as_a_choice_never_applied():
    r = _rb("I don't know the room name, there is a big fridge and a coffee machine")
    assert r["kind"] == "clarify" and [o["name"] for o in r["options"]] == ["Cantina Kitchen"] and r["text"].endswith("Did you mean Cantina Kitchen?")
    m = {"zones": M["zones"] + [{"slot": 3, "name": "Orion B.7", "landmarks": ["red sofa", "piano"]}]}
    r2 = RB.build(m, {"transcript": "I am in a room with a red sofa", "proposal": {"status": "NEEDS_REVIEW", "items": []}})
    assert [o["name"] for o in r2["options"]] == ["Orion B.7"]
    assert _rb("there is a red sofa here")["options"] and _rb("there is a red sofa here").get("all_rooms")     # no landmark on file: every room, no guess
