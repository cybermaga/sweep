"""v9 · structured room hazard facts (EN + RU) from accepted quotes and coordinator intents.

hazard_of(text) -> "SMOKE" | "NONE" | None
  "SMOKE" — the quote states smoke / fire in the room;
  "NONE"  — the quote explicitly negates it ("no smoke", "дыма нет") → an existing hazard is cleared;
  None    — no statement about smoke / fire (or the sentence is a question) → hazard unchanged.
Fixed phrases that only contain the word "fire" (fire exit, fire door, fire alarm …) are never hazards.
"""
from __future__ import annotations

import re

_FIXED = re.compile(r"\bfire[- ](exit|door|doors|alarm|alarms|extinguisher|extinguishers|brigade|service|services|marshal|warden|escape|blanket|drill|safety)\b"
                    r"|пожарн\w*\s+(выход|двер\w*|сигнализац\w*|лестниц\w*|расчёт\w*|расчет\w*|служб\w*)", re.I)
_SMOKE = re.compile(r"\b(smoke|smoky|smoke-filled|fire|fires|flames?|burning|ablaze|on fire)\b|дым|задымл|пожар|огон|огн[ёе]м|плам|гори[тм]|горят", re.I)
_NEG = re.compile(r"\b(no|not|without|zero|free of|clear of|isn'?t|aren'?t|there'?s no|there is no)\b(?:(?!\bbut\b|\bhowever\b|\byet\b)[^.,;!?]){0,24}\b(smoke|fire|flames?)\b"
                  r"|\b(smoke|fire)[- ]free\b|\bno sign of (smoke|fire)\b"
                  r"|дыма\s+нет|нет\s+(ни\s+)?дыма|без\s+дыма|не\s+горит|огня\s+нет|нет\s+огня|нет\s+пожара|пожара\s+нет|дым\w*\s+не\s+", re.I)
_QUESTION = re.compile(r"\?\s*$|^\s*(is|are|any|do|does|did|was|were|can|could|should|has|have)\b|\bли\b|^\s*(есть|где|почему|куда|что)\b", re.I)


def hazard_of(text: str | None) -> str | None:
    if not text or not isinstance(text, str):
        return None
    t = text.strip()
    if _QUESTION.search(t):
        return None
    t = _FIXED.sub(" ", t)
    if _NEG.search(t):
        return "NONE"
    if _SMOKE.search(t):
        return "SMOKE"
    return None


# ---------------------------------------------------------------- v10 · door / access facts (independent of smoke and inspection)
_LOCK = re.compile(r"\b(locked|lock(?:ed)? (?:shut|tight)|jammed|barred|can'?t get in|couldn'?t get in|could not get in|cannot get in|"
                   r"can'?t open|couldn'?t open|could not open|no access|won'?t open)\b"
                   r"|заперт|закрыт\w*\s+на\s+ключ|не\s+(могу|смог\w*|получается)\s+(попасть|войти|открыть)|не\s+открыва|заклини", re.I)
_UNLOCK = re.compile(r"\b(unlocked|not locked|isn'?t locked|door (?:is )?open|opened|accessible|got in|now open)\b|не\s+заперт|открыт[ао]?\b|отперт", re.I)


def access_of(text: str | None) -> str | None:
    """'LOCKED' | 'OPEN' | None — what the quote says about door access (never inferred from smoke words)."""
    if not text or not isinstance(text, str):
        return None
    t = text.strip()
    if _QUESTION.search(t):
        return None
    if _UNLOCK.search(t):
        return "OPEN"
    if _LOCK.search(t):
        return "LOCKED"
    return None
