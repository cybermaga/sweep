"""Offline first-aid reminders: fixed cards, keyword-chosen, never triggered by a negation, always tell the speaker to call 112."""
from app import first_aid as FA, readback as RB

M = {"zones": [{"slot": 0, "name": "Babylon A.1"}]}


def test_card_selection_and_priority():
    assert FA.card_for("He collapsed and is not breathing, there is smoke")["id"] == "not_breathing"       # most urgent wins
    assert FA.card_for("she is bleeding a lot")["id"] == "bleeding"
    assert FA.card_for("I burned my hand")["id"] == "burn"
    assert FA.card_for("Smoke in the corridor")["id"] == "smoke"
    assert FA.card_for("Babylon is clear, no smoke") is None and FA.card_for("Room checked and empty") is None


def test_every_card_is_fixed_text_with_the_emergency_number():
    for c in FA.all_cards():
        assert 3 <= len(c["steps"]) <= 6 and "112" in " ".join(c["steps"]) + c["note"] and "Not medical advice" in c["note"]


def test_readback_carries_the_card_and_keeps_its_question():
    rb = RB.build(M, {"transcript": "Someone is bleeding badly in Babylon A.1", "proposal": {"status": "NEEDS_REVIEW", "items": []}})
    assert rb["first_aid"]["id"] == "bleeding" and rb["kind"] in ("clarify", "confirm") and rb["text"]
    assert "first_aid" not in RB.build(M, {"transcript": "Babylon A.1 is clear", "proposal": {"status": "NEEDS_REVIEW", "items": []}})
