"""Radio read-back: after a field report is understood, the speaker hears/sees one clean sentence and confirms it ("Yes, send") or is
asked one clarifying question (which room?). The sentence is built from the verified proposal with fixed templates — never free text
from a model — so it can only say what the system actually understood. Confirmation is the speaker's; the map still changes only by
the coordinator's Apply. Urgent (P1) reports are shown to the coordinator immediately, confirmed or not.
"""
from __future__ import annotations

import difflib
import re

HAZARD = re.compile(r"\b(fire|smoke|smoky|burning|flames?)\b", re.I)
PERSON = re.compile(r"\b(person|people|someone|somebody|man|woman|child|injured|trapped|help|sos)\b", re.I)
# "I don't know which room I'm in" / "I'm lost": the speaker needs an instruction, not another question about a room name they cannot give.
LOST = re.compile(r"\b(lost|no clue|(do\s*n[o']?t|don'?t|do not|no idea|not sure|can'?t tell|cannot tell)\b[^.?!]{0,40}\b(know|sure|idea|tell)?[^.?!]{0,30}\b(where|which room|what room)|where am i|which room am i|what room (is this|am i))\b", re.I)
LOST_HELP = ("Stay where you are — the coordinator can see your call for help. "
             "Look at the nearest door: read me the name or number on its sign, or scan the QR label on it. "
             "If you cannot see a sign, tap the room you were last in below. Keep this page open.")
STOP = {"have", "had", "has", "was", "were", "what", "where", "when", "with", "this", "that", "they", "them", "then", "than", "see", "yet",
        "room", "the", "is", "in", "a", "an", "and", "at", "of", "to", "i", "it", "there", "here", "near", "next", "floor", "door", "clear",
        "fire", "smoke", "help", "locked", "correction", "sorry", "not", "could", "enter", "get", "inside", "person", "someone", "checked"}


def _phrase(p: dict) -> str:
    """'<Room>: <what>' in plain words, e.g. 'MF Room B.10: smoke, needs a recheck'."""
    n, a = p["name"], p.get("after") or {}
    bits = []
    if a.get("inspection") == "PERSON_INSIDE":
        bits.append("a person is inside")
    if a.get("inspection") == "REPORTED_CLEAR":
        bits.append("checked and clear")
    if a.get("smoke"):
        bits.append("smoke")
    if a.get("door") == "LOCKED":
        bits.append("door locked, could not enter")
    if a.get("inspection") == "UNCONFIRMED":
        bits.append("needs a recheck")
    return f"{n}: " + (", ".join(bits) or "report")


# Describing a room instead of naming it ("a kitchen with a big fridge", "the terrace outside"): everyday words map to a room KIND,
# and a room is offered when its plan name, alias or coordinator-entered landmarks carry that kind. Offered as choices only.
DESCRIPTORS = {
    "kitchen": ("kitchen", "cantina", "canteen", "cafeteria", "fridge", "stove", "cooking", "coffee machine", "sink", "microwave"),
    "terrace": ("terrace", "balcony", "outside", "outdoor", "rooftop", "open air", "fresh air"),
    "restroom": ("restroom", "toilet", "bathroom", "washroom", "wc", "lavatory"),
    "entrance": ("entrance", "entry", "reception", "front door", "main door", "lobby", "foyer"),
    "garden": ("garden", "plants", "trees", "courtyard", "greenery"),
    "workshop": ("workshop", "makers", "maker", "tools", "3d printer", "printers", "workbench", "soldering"),
    "stage": ("stage", "auditorium", "assembly", "podium", "big screen", "rows of chairs"),
    "library": ("library", "books", "bookshelf", "shelves"),
    "storage": ("storage", "storeroom", "archive", "boxes", "warehouse"),
    "laundry": ("laundry", "washing machine", "washing machines"),
    "community": ("community", "sofas", "sofa", "couches", "lounge", "common room", "hangout"),
    "project": ("project", "whiteboards", "whiteboard", "group tables"),
}


def described(manifest: dict, text: str, landmarks: dict | None = None) -> list[dict]:
    low = " " + re.sub(r"[^a-z0-9 ]+", " ", text.lower()) + " "
    kinds = [k for k, words in DESCRIPTORS.items() if any(f" {w} " in low for w in words)]
    out = []
    for z in manifest.get("zones", []):
        marks = [*z.get("landmarks", []), *((landmarks or {}).get(z["slot"]) or [])]
        hay = " ".join([z.get("name", ""), *z.get("aliases", []), *marks]).lower()
        if any(k in hay or any(w in hay for w in DESCRIPTORS[k][:3]) for k in kinds) or any(f" {str(m).lower()} " in low for m in marks):
            out.append({"slot": z["slot"], "name": z["name"]})
    return out


def candidates(manifest: dict, text: str, limit: int = 4, landmarks: dict | None = None) -> list[dict]:
    """Rooms the speaker may have meant: a spoken number matches a room code (10 → B.10, never A.1 for 1x), a garbled word close to a name."""
    zones, out = manifest["zones"], []
    nums = set(re.findall(r"\b(\d{1,2})\b", text))
    for z in zones:
        m = re.search(r"\b[A-Z]\.(\d{1,2})\b", z["name"])
        if m and m.group(1) in nums:
            out.append(z)
    words = [w for w in re.findall(r"[a-z]{3,}", text.lower()) if w not in STOP]
    first = {}
    for z in zones:
        for w in re.findall(r"[a-z]{3,}", z["name"].lower()):
            if w not in STOP:
                first.setdefault(w, []).append(z)
    for w in words:
        for hit in difflib.get_close_matches(w, list(first), n=2, cutoff=0.8):
            out.extend(first[hit])
    out.extend(described(manifest, text, landmarks))                 # a described room kind ("kitchen", "terrace") or a coordinator-entered landmark
    seen, res = set(), []
    for z in out:
        if z["slot"] not in seen:
            seen.add(z["slot"]); res.append({"slot": z["slot"], "name": z["name"]})
    return res[:limit]


def build(manifest: dict, it: dict, landmarks: dict | None = None) -> dict:
    """The read-back for the speaker, plus one fixed offline first-aid reminder when their own words call for it."""
    from . import first_aid
    rb = _build(manifest, it, landmarks)
    card = first_aid.card_for((it.get("analysis_text") or it.get("transcript") or ""))
    if card:
        rb["first_aid"] = card
    return rb


def _build(manifest: dict, it: dict, landmarks: dict | None = None) -> dict:
    """{kind: confirm|clarify|repeat, text, options[]} for the speaker of this report."""
    tr = (it.get("analysis_text") or it.get("transcript") or "").strip()
    if not tr:
        return {"kind": "repeat", "text": "I could not hear you. Please hold the button and say it again.", "options": []}
    p = it.get("proposal") or {}
    items = p.get("items") or []
    if p.get("status") == "READY_TO_APPLY" and items:
        return {"kind": "confirm", "text": "I understood: " + "; ".join(_phrase(x) for x in items) + ". Is that right?", "options": []}
    what = "Fire or smoke" if HAZARD.search(tr) else "A person needing help" if PERSON.search(tr) else None
    opts = candidates(manifest, tr, landmarks=landmarks)
    if LOST.search(tr) and not named_room(manifest, tr):       # lost: keep only rooms matched by what the speaker DESCRIBED, never number guesses
        opts = described(manifest, tr, landmarks)[:4]
    issue = (p.get("issue") or "").lower()
    if "all clear" in issue:
        return {"kind": "clarify", "text": "A whole-floor “all clear” cannot be accepted. Which rooms did you check? Say each room name.", "options": opts}
    if len(opts) == 1:
        q = f"Did you mean {opts[0]['name']}?"
    elif opts:
        q = "Which room: " + " or ".join(o["name"] for o in opts) + "?"
    else:                                                           # nothing matched: offer every room of this floor, one tap, no re-recording
        q = "Which room? Tap it below or say the room name."
        if LOST.search(tr):                                         # the speaker said they do not know where they are: instruct first
            q = LOST_HELP
        opts = [{"slot": z["slot"], "name": z["name"]} for z in sorted(manifest.get("zones", []), key=lambda z: z["name"].lower())]
        return {"kind": "clarify", "text": (f"{what} — " if what else "") + q, "options": opts, "all_rooms": True}
    return {"kind": "clarify", "text": (f"{what} — " if what else "") + q, "options": opts}




UNSURE = re.compile(r"\b(maybe|perhaps|unsure|not sure|i think|might|probably)\b", re.I)


def _negated(words: str, cue: str) -> bool:
    """A cue counts as negated only when a negation stands right before it ("no smoke", "not locked", "nobody trapped")."""
    return bool(re.search(r"\b(no|not|never|nobody|no ?one|without|isn'?t|wasn'?t|aren'?t|n't)\b(\W+\w+){0,2}?\W+(" + cue + r")\b", words, re.I))


def normalise(words: str, room: str) -> str | None:
    """The speaker picked (or plainly named) the room: turn their words into one plain sentence about that room ONLY for conditions
    stated without negation (fire/smoke, a person, a locked door). Uncertain words, negated conditions and any "clear" stay in the
    speaker's own words (None) — a template must never flip "not checked" into "checked and clear"."""
    if UNSURE.search(words):
        return None
    out = []
    if HAZARD.search(words) and not _negated(words, HAZARD.pattern[3:-3]):
        out.append(f"Fire or smoke in {room}.")
    person = r"person|people|someone|somebody|child|injured|trapped"
    if re.search(r"\b(" + person + r")\b", words, re.I) and not _negated(words, person):
        out.append(f"A person is inside {room}.")
    if re.search(r"\b(locked|shut|blocked)\b", words, re.I) and not _negated(words, r"locked|shut|blocked"):
        out.append(f"{room} is locked, I could not get in.")
    return " ".join(out) or None


def named_room(manifest: dict, words: str) -> dict | None:
    """Exactly one room of the plan whose full name appears in the words (e.g. "Babylon A.1")."""
    low = words.lower()
    hits = [z for z in manifest["zones"] if z["name"].lower() in low]
    hits = [z for z in hits if not any(z is not o and z["name"].lower() in o["name"].lower() for o in hits)]
    return {"slot": hits[0]["slot"], "name": hits[0]["name"]} if len(hits) == 1 else None
