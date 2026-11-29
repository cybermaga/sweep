"""Offline first-aid reminders for the speaker's phone: a fixed, reviewed card per situation, chosen by plain keywords in the
speaker's own words. No model writes this text. It is a reminder of general public first-aid guidance, not medical advice; every
card starts with calling the emergency number. The coordinator still receives the report as usual."""
from __future__ import annotations

import re

NOTE = "112 & Workplace Emergency Reminder — not a medical diagnosis. Not medical advice. Call 112 (EU emergency number) as soon as you can."

CARDS = {
    "not_breathing": {
        "title": "Not breathing / no response",
        "match": r"not breathing|isn'?t breathing|stopped breathing|no pulse|cardiac|heart attack|collapsed|unconscious|unresponsive|not responding|passed out",
        "steps": ["Call 112, or shout for someone to call. Ask for a defibrillator (AED) if the building has one.",
                  "Check: do they respond? Are they breathing normally?",
                  "Not breathing normally: push hard and fast in the centre of the chest, about two pushes per second.",
                  "Do not stop until help takes over or they start breathing.",
                  "Breathing but not responding: roll them onto their side, head tilted back, and watch their breathing."]},
    "bleeding": {
        "title": "Heavy bleeding",
        "match": r"bleeding|blood everywhere|lot of blood|deep cut|cut (his|her|my|their)",
        "steps": ["Call 112.", "Press hard on the wound with a clean cloth or your hand.",
                  "Keep pressing. If blood soaks through, add more cloth on top; do not lift the first one.",
                  "Keep the person lying down and warm until help arrives."]},
    "burn": {
        "title": "Burn",
        "match": r"\bburn(ed|t|s)?\b|scald",
        "steps": ["Cool the burn under cool running water for at least 10 minutes, ideally 20.",
                  "Take off rings, watches or tight clothing near the burn, unless stuck to the skin.",
                  "Cover loosely with clean cling film or a clean cloth. No ice, creams or butter.",
                  "Call 112 for large, deep, facial or chemical burns, or if the person is a child."]},
    "choking": {
        "title": "Choking",
        "match": r"chok(e|ing)|can'?t breathe|cannot breathe|something stuck in (his|her|my|their) throat",
        "steps": ["If they can cough or speak, encourage them to keep coughing.",
                  "If they cannot: give up to 5 firm blows between the shoulder blades.",
                  "Still blocked: give up to 5 quick inward-and-upward pushes just above the navel.",
                  "Repeat both. Call 112. If they stop responding, start chest compressions."]},
    "smoke": {
        "title": "Smoke or fire near you",
        "match": r"smoke|smoky|fire|flames?|burning smell",
        "steps": ["Stay low: the air is cleaner near the floor. Cover your nose and mouth.",
                  "Feel a door before opening it. If it is hot, do not open it.",
                  "Close doors behind you. Do not use lifts.",
                  "If you cannot get out: shut the door, block the gap under it, go to a window and signal. Call 112."]},
}
ORDER = ("not_breathing", "choking", "bleeding", "burn", "smoke")
_RX = {k: re.compile(r"(" + CARDS[k]["match"] + r")", re.I) for k in ORDER}
_NEG = re.compile(r"\b(no|not|never|without|isn'?t any|there is no)\b(\W+\w+){0,2}\W+(smoke|fire|flames?|bleeding|burns?)\b", re.I)


def card_for(text: str) -> dict | None:
    """The single most urgent matching card, or None. Plain negations ("no smoke", "not bleeding") do not trigger a card."""
    t = text or ""
    for k in ORDER:
        m = _RX[k].search(t)
        if m and not (k in ("smoke", "bleeding", "burn") and _NEG.search(t)):
            c = CARDS[k]
            return {"id": k, "title": c["title"], "steps": list(c["steps"]), "note": NOTE}
    return None


def all_cards() -> list[dict]:
    return [{"id": k, "title": CARDS[k]["title"], "steps": list(CARDS[k]["steps"]), "note": NOTE} for k in ORDER]
