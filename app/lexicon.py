"""Manifest-driven lexicon: tokenizing, zone mention matching and predicate cues.

Shared by the Rules extractor and by the server-side verifier that checks every
operation (from Rules or Qwen) against the literal report text. Nothing here
branches on demo phrases or built-in zone IDs: all vocabulary for places comes
from the loaded manifest.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

TOKEN_RE = re.compile(r"[A-Za-z0-9А-Яа-яЁё]+(?:['’][A-Za-z]+)?")      # Cyrillic tokens (RU reports; room names stay as in the plan)

PAIR_WORDS = {
    "east": "west", "west": "east", "left": "right", "right": "left",
    "port": "starboard", "starboard": "port", "north": "south", "south": "north",
    "forward": "aft", "aft": "forward", "upper": "lower", "lower": "upper",
}

POSITIVE = {"checked", "empty", "inspected", "clear", "cleared", "secure", "secured", "swept", "vacant"}
POSITIVE_PHRASES = [("nobody",), ("no", "one"), ("no", "people"), ("nothing", "inside"), ("no", "one", "inside")]
LOCK = {"locked", "padlocked", "jammed", "barred"}
LOCK_PHRASES = [("no", "access"), ("could", "not", "get", "in"), ("couldn't", "get", "in"), ("can't", "get", "in"),
                ("cannot", "get", "in"), ("would", "not", "open"), ("wouldn't", "open"), ("won't", "open")]
UNLOCK = {"unlocked", "accessible", "reopened"}
UNLOCK_PHRASES = [("now", "open"), ("door", "open"), ("is", "open"), ("was", "open"), ("open", "now"),
                  ("door", "opened"), ("got", "in")]
NEG = {"not", "no", "never", "cannot", "without", "yet", "unchecked", "unconfirmed", "uncleared"}
INTENT = {"will", "going", "gonna", "need", "needs", "should", "please", "maybe", "probably", "might",
          "think", "guess", "assume", "presumably", "hopefully", "supposed", "heading", "shall",
          "let's", "lets", "may", "perhaps", "plan", "planning"}
RETRACT = {"scratch", "disregard", "ignore", "cancel", "retract", "strike", "unchecked", "unconfirmed"}
BOTH = {"both", "each"}
# PERSON_INSIDE: a person / casualty reported inside a zone (the 4th, red status)
PERSON = {"casualty", "injured", "wounded", "unconscious", "unresponsive", "conscious", "breathing", "bleeding",
          "victim", "hurt", "collapsed", "trapped", "someone's", "somebody's"}
PERSON_PHRASES = [(w, x) for w in ("someone", "somebody", "person", "man", "woman", "child", "kid", "worker", "patient")
                  for x in ("inside", "down", "trapped", "here", "there", "still", "on", "in", "lying", "stuck")]
# "a person is in Mars Room" / "someone is still inside" (copula between the subject and the location word)
PERSON_PHRASES3 = [(w, "is", x) for w in ("someone", "somebody", "person", "man", "woman", "child", "kid", "worker", "patient")
                   for x in ("inside", "trapped", "still", "in", "lying", "stuck")]
# groups of people reported inside ("people sheltering in the drill hall", "staff are still inside")
GROUP_SUBJECTS = ("people", "staff", "crew", "kids", "children", "students", "pupils", "passengers", "families", "family",
                  "occupants", "workers", "civilians", "residents", "guests", "visitors", "patients")
PERSON |= {"sheltering"}
PERSON_PHRASES += [(w, x) for w in GROUP_SUBJECTS for x in ("inside", "trapped", "still", "in", "stuck", "hiding", "waiting", "taking")]
PERSON_PHRASES3 += [(w, "are", x) for w in GROUP_SUBJECTS for x in ("inside", "trapped", "still", "in", "stuck", "sheltering", "hiding")]
# no answer to a call from the doorway is not an inspection ("nobody answered")
NO_ANSWER_PHRASES = [(w, v) for w in ("nobody", "none") for v in ("answered", "answers", "answering", "responded", "responding",
                                                                    "replied", "replying", "answer", "respond", "reply")]
NO_ANSWER_PHRASES += [("no", "one", v) for v in ("answered", "answering", "responded", "replied")]
NO_ANSWER_PHRASES += [("no", x) for x in ("answer", "response", "reply")]
# a cry for help / distress sound: somebody may be there, never a clear
DISTRESS = {"help", "shouting", "screaming", "yelling", "crying", "moaning", "groaning", "knocking", "banging", "screams", "shouts"}
DISTRESS_PHRASES = [("calling", "for"), ("calling", "out"), ("calling", "from"), ("cry", "for"), ("cries", "for")]
PERSON_ABSENT = {"no", "nobody", "none", "zero", "without", "nothing", "no-one"}
# "no <noun>" reporting the ABSENCE of people / hazards is a positive finding, not a negation of the report
ABSENCE_NOUNS = {"casualty", "smoke", "fire", "flame", "people", "person", "stowaway", "injury", "injured", "victim",
                 "intruder", "sign", "trace", "damage", "hazard", "leak", "gas", "fume", "odour", "odor", "spill",
                 "occupant", "passenger", "patient", "worker", "staff", "body", "movement"}
# hazard / impassable path -> same wire meaning as LOCKED (code 4 = blocked, do not route through)
HAZARD = {"smoke", "smoky", "blocked", "impassable", "flames", "burning", "flooded", "obstructed"}
HAZARD_PHRASES = [("filled", "with", "smoke"), ("heavy", "smoke"), ("on", "fire"), ("no", "way", "through"),
                  ("ceiling", "collapsed"), ("roof", "collapsed"), ("wall", "collapsed"), ("has", "collapsed", "ceiling"),
                  ("full", "of", "smoke"), ("can't", "pass"), ("cannot", "pass")]
DOOR_EVIDENCE = {"door", "open", "opened", "unlocked", "ajar", "wedged", "access", "accessible", "forced", "hatch", "gate",
                 "latch", "propped", "unbolted"}
# taking a person out of a zone: the only way back from PERSON_INSIDE to REPORTED_CLEAR
EVAC = {"evacuated", "rescued", "extracted", "evac'd"}
EVAC_PHRASES = [("brought", "out"), ("carried", "out"), ("cleared", "out"), ("empty", "now"), ("now", "empty"),
                ("got", "them", "out"), ("got", "him", "out"), ("got", "her", "out"), ("is", "out"), ("are", "out"),
                ("handed", "over"), ("with", "paramedic")]
# explicit negation of the inspection ACTION (blocks REPORTED_CLEAR for every engine); absence words
# such as "no stowaways", "no smoke", "nobody" are NOT in here
INSPECT_VERBS = {"checked", "check", "inspected", "inspect", "cleared", "swept", "sweep", "done", "go", "gone", "went",
                 "enter", "entered", "looked", "look", "searched", "search", "walked", "reached", "visited", "been"}
INSPECT_NEG_TOKENS = {"unchecked", "never", "haven't", "hasn't", "uninspected", "unswept"}
INSPECT_NEG_PHRASES = [("still", "to"), ("to", "be", "checked"), ("yet", "to"), ("not", "yet"), ("pending",)]
ONLY = {"only", "just"}
# a person heard or moving inside a zone ("someone calling from under the debris", "we can hear him")
VOICE = ("calling", "shouting", "screaming", "yelling", "crying", "moving", "banging", "knocking", "moaning", "groaning", "sheltering", "hiding")
PERSON_PHRASES += [(w, x) for w in ("someone", "somebody", "person", "man", "woman", "child", "kid", "worker") for x in VOICE]
PERSON_PHRASES3 += [(w, "is", x) for w in ("someone", "somebody", "person", "man", "woman", "child", "kid", "worker") for x in VOICE]
PERSON_PHRASES += [("hear", x) for x in ("him", "her", "them", "someone", "somebody", "voices", "a", "people")]
# earthquake collapse wording -> blocked path
HAZARD |= {"rubble", "debris", "debri", "pancaked"}
HAZARD_PHRASES += [(x, v, "down") for x in ("ceiling", "ceiling's", "roof", "roof's", "wall", "wall's") for v in ("came", "come", "fell", "coming")]
HAZARD_PHRASES += [(x, "down") for x in ("ceiling's", "roof's", "wall's")] + [("ceiling", "dropped"), ("ceiling", "fell"), ("roof", "fell")]
# "we got the casualty out of", "carried the two casualties out", "pulled him out"
# "nobody got out" / "couldn't get him out" / "haven't got them out yet" is the opposite of an evacuation
EVAC_NEG = {"nobody", "no", "none", "not", "never", "didn't", "couldn't", "haven't", "hasn't", "can't", "cannot", "won't", "no-one", "one"}
EVAC_VERBS = {"got", "carried", "brought", "pulled", "dragged", "helped", "led", "took", "lifted", "walked", "moved"}
# "the aft one still needs a look" = not yet checked (inspection negated), not an intention
INSPECT_NEG_PHRASES += [("still", "needs"), ("still", "need"), ("needs", "a", "look"), ("need", "a", "look"), ("needs", "a", "check"),
                        ("needs", "checking"), ("needs", "a", "re-check"), ("needs", "re-checking"), ("not", "re-checked"),
                        ("haven't", "re-checked"), ("hasn't", "been", "re-checked")]

# ---------------------------------------------------------------- Russian report vocabulary (same cue model, no new branch logic)
# Room names are matched exactly as written in the venue plan; Russian predicates, negations, absence and correction markers below.
POSITIVE |= {"чисто", "чист", "чиста", "пусто", "пуст", "пуста", "проверено", "проверена", "проверен", "осмотрено", "осмотрена", "осмотрен", "свободно"}
POSITIVE_PHRASES += [("никого",), ("никого", "нет"), ("людей", "нет"), ("нет", "людей")]
LOCK |= {"заперто", "заперт", "заперта", "заперты", "заклинило", "заклинена", "заклинен"}
LOCK_PHRASES += [("не", "могу", "попасть"), ("не", "смог", "попасть"), ("не", "смогла", "попасть"), ("не", "смогли", "попасть"),
                 ("не", "открывается"), ("нет", "доступа"), ("не", "могу", "войти"), ("не", "смог", "войти"), ("не", "смогла", "войти")]
UNLOCK |= {"отперто", "отперта", "открыта", "открыто", "доступна", "доступно"}
UNLOCK_PHRASES += [("дверь", "открыта"), ("смог", "войти"), ("смогла", "войти")]
NEG |= {"не", "нет", "никогда", "пока"}
INTENT |= {"наверное", "возможно", "может", "вероятно", "если", "надо", "нужно", "должен", "должна", "собираюсь", "пойду", "проверю",
           "проверим", "давай", "давайте", "думаю", "кажется", "видимо", "пожалуйста"}
RETRACT |= {"отмена", "отменяю", "игнорируй"}
PERSON |= {"пострадавший", "пострадавшая", "пострадавшие", "ранен", "ранена", "раненый", "раненая", "человек", "люди", "застрял",
           "застряла", "дышит", "сознании", "сознания"}
PERSON_ABSENT |= {"нет", "ни", "никого"}
ABSENCE_NOUNS |= {"дыма", "огня", "людей", "пострадавших", "никого"}
HAZARD |= {"дым", "задымлено", "задымлен", "задымлена", "задымление", "огонь", "горит", "пожар", "завал", "завалено"}
EVAC |= {"эвакуирован", "эвакуирована", "эвакуированы", "выведен", "выведена", "вынесли", "вывели", "спасен", "спасена"}
INSPECT_VERBS |= {"проверена", "проверено", "проверен", "проверял", "проверяла", "осмотрена", "осмотрено", "заходил", "заходила", "дошли"}
INSPECT_NEG_TOKENS |= {"непроверена", "непроверено", "непроверен"}
LANDMARK_PREPS = [("next", "to"), ("near",), ("beside",), ("opposite",), ("behind",), ("past",),
                  ("across", "from"), ("adjacent", "to"), ("outside",), ("towards",), ("toward",)]
CORRECTION_RE = re.compile(
    r"\b(correction|scratch\s+that|strike\s+that|disregard\s+that|ignore\s+that|let\s+me\s+correct|"
    r"i\s+mean|no\s+wait|wait,?\s+no|actually|amend(?:ment)?|update|поправка|исправляю|исправление|точнее|вернее)\b[:,]?",
    re.IGNORECASE)


def norm_token(t: str) -> str:
    t = t.lower().replace("’", "'").replace("ё", "е")
    if len(t) > 4 and t.endswith("ies") and "'" not in t:
        return t[:-3] + "y"
    if len(t) > 3 and t.endswith("s") and not t.endswith("ss") and "'" not in t:
        t = t[:-1]
    return t


@dataclass
class Tok:
    text: str
    norm: str
    start: int  # code point index in the transcript
    end: int


def tokenize(text: str, offset: int = 0) -> list[Tok]:
    return [Tok(m.group(0), norm_token(m.group(0)), m.start() + offset, m.end() + offset)
            for m in TOKEN_RE.finditer(text)]


def is_neg(tok: Tok) -> bool:
    return tok.norm in NEG or tok.norm.endswith("n't")


@dataclass
class Mention:
    slots: list[int]          # candidate slots (len > 1 means ambiguous)
    start: int                # code point span of the mention in the transcript
    end: int
    tok_i: int                # first token index within the clause
    tok_j: int                # one past last token index
    via: str = "name"         # name | coord | direction | both
    landmark: bool = False
    context_ref: list[int] = field(default_factory=list)


class Lexicon:
    def __init__(self, manifest: dict):
        self.m = manifest
        self.zones = manifest["zones"]
        self.floor_of = {z["slot"]: z["floor"] for z in self.zones}
        self.forms: list[tuple[tuple[str, ...], int]] = []
        for z in self.zones:
            seen = set()
            for s in [z["name"], *z["aliases"]]:
                f = tuple(t.norm for t in tokenize(s))
                if f and f not in seen:
                    seen.add(f)
                    self.forms.append((f, z["slot"]))
        self.forms.sort(key=lambda x: -len(x[0]))
        self.floor_forms: list[tuple[tuple[str, ...], str]] = []
        for fl in manifest["floors"]:
            for s in {fl["id"], fl["name"]}:
                f = tuple(t.norm for t in tokenize(s))
                if f:
                    self.floor_forms.append((f, fl["id"]))
        self.floor_forms.sort(key=lambda x: -len(x[0]))
        self.zone_words = {z["slot"]: {t.norm for s in [z["name"], *z["aliases"]] for t in tokenize(s)}
                           for z in self.zones}

    # ---------- floors ----------
    def floor_qualifiers(self, toks: list[Tok]) -> tuple[set[str], set[int]]:
        floors, used = set(), set()
        norms = [t.norm for t in toks]
        for f, fid in self.floor_forms:
            n = len(f)
            for i in range(len(norms) - n + 1):
                if tuple(norms[i:i + n]) == f and not (set(range(i, i + n)) & used):
                    floors.add(fid)
                    used |= set(range(i, i + n))
        return floors, used

    # ---------- zone mentions ----------
    def mentions(self, toks: list[Tok], floor_hint: set[str], group: list[int]) -> list[Mention]:
        norms = [t.norm for t in toks]
        _, floor_tok = self.floor_qualifiers(toks)
        raw: list[Mention] = []
        n_t = len(norms)
        for f, slot in self.forms:
            n = len(f)
            for i in range(n_t - n + 1):
                if tuple(norms[i:i + n]) == f:
                    raw.append(Mention([slot], toks[i].start, toks[i + n - 1].end, i, i + n, "name"))
            # coordination: "<A> and <B> <rest...>" where f == (A, rest...)
            if n >= 2:
                for i in range(n_t - n - 1):
                    if (norms[i] == f[0] and norms[i] in PAIR_WORDS and norms[i + 1] in ("and", "&", "or")
                            and i + 2 < n_t and norms[i + 2] in PAIR_WORDS
                            and tuple(norms[i + 3:i + 3 + n - 1]) == f[1:]):
                        m = Mention([slot], toks[i].start, toks[i + 2 + n - 1].end, i, i + 2 + n, "coord")
                        m.coord_word = f[0]
                        raw.append(m)
        # merge same span with several candidate zones (same name on two floors stays ambiguous
        # until a floor qualifier narrows it); drop spans inside longer spans
        by_span: dict[tuple, Mention] = {}
        for mt in raw:
            key = (mt.tok_i, mt.tok_j, mt.via, getattr(mt, "coord_word", ""))
            if key in by_span:
                if mt.slots[0] not in by_span[key].slots:
                    by_span[key].slots.append(mt.slots[0])
            else:
                by_span[key] = mt
        cands = list(by_span.values())
        kept = []
        for mt in cands:
            inside = any(o is not mt and o.via == "name" and mt.via == "name" and o.tok_i <= mt.tok_i
                         and mt.tok_j <= o.tok_j and (o.tok_j - o.tok_i) > (mt.tok_j - mt.tok_i) for o in cands)
            if not inside:
                kept.append(mt)
        # floor disambiguation
        for mt in kept:
            if len(mt.slots) > 1 and floor_hint:
                narrowed = [s for s in mt.slots if self.floor_of[s] in floor_hint]
                if narrowed:
                    mt.slots = narrowed
        covered = set()
        for mt in kept:
            covered |= set(range(mt.tok_i, mt.tok_j))
        # bare direction words resolved against the focus group
        for i, w in enumerate(norms):
            if i in covered or i in floor_tok or w not in PAIR_WORDS:
                continue
            hits = [s for s in group if w in self.zone_words[s]]
            mt = Mention(hits if hits else [], toks[i].start, toks[i].end, i, i + 1, "direction")
            mt.context_ref = list(group)
            kept.append(mt)
        # landmark marking: "next to <zone>" etc.
        for mt in kept:
            for prep in LANDMARK_PREPS:
                k = len(prep)
                j = mt.tok_i
                # allow an article between the preposition and the mention
                for gap in (0, 1):
                    a = j - gap - k
                    if a >= 0 and tuple(norms[a:a + k]) == prep and (gap == 0 or norms[j - 1] in ("the", "a")):
                        mt.landmark = True
        kept.sort(key=lambda m: (m.tok_i, m.slots[0] if m.slots else -1))
        return kept


def has_phrase(norms: list[str], phrases) -> bool:
    for p in phrases:
        k = len(p)
        for i in range(len(norms) - k + 1):
            if tuple(norms[i:i + k]) == p:
                return True
    return False


@dataclass
class Cues:
    positive: bool
    lock: bool
    unlock: bool
    neg: bool
    intent: bool
    question: bool
    retract: bool
    both: bool
    only: bool
    person: bool = False       # a person / casualty is reported inside
    evac: bool = False         # the person was taken out (evacuated, rescued, brought out)
    inspect_neg: bool = False  # the inspection action itself is negated ("didn't go in", "not checked")
    no_answer: bool = False    # a doorway call got no answer ("nobody answered") - not an inspection
    distress: bool = False     # a cry for help / distress sound - never a clear


def _person(toks: list[Tok], norms: list[str]) -> bool:
    hits = [i for i, n in enumerate(norms) if n in PERSON]
    for p in PERSON_PHRASES:
        for i in range(len(norms) - 1):
            if tuple(norms[i:i + 2]) == p:
                hits.append(i)
    for p in PERSON_PHRASES3:
        for i in range(len(norms) - 2):
            if tuple(norms[i:i + 3]) == p:
                hits.append(i)
    for i in hits:
        window = norms[max(0, i - 2):i]
        if not (set(window) & PERSON_ABSENT or tuple(window[-2:]) == ("no", "one") or norms[i + 1:i + 2] == ["нет"]):
            return True
    return False


def strip_next_door(norms: list[str]) -> list[str]:
    """'next door in the laundry' names a neighbouring room, not a door state."""
    out, i = [], 0
    while i < len(norms):
        if norms[i] == "next" and i + 1 < len(norms) and norms[i + 1] == "door":
            i += 2
            continue
        out.append(norms[i]); i += 1
    return out


def _hazard(norms: list[str]) -> bool:
    if has_phrase(norms, HAZARD_PHRASES):
        return True
    for i, n in enumerate(norms):
        if n in HAZARD and not (set(norms[max(0, i - 2):i]) & PERSON_ABSENT) and norms[i + 1:i + 2] != ["нет"]:   # "no smoke" / "дыма нет"
            return True
    return False


# a hedge or condition earlier in the SAME sentence ("Probably, X is clear." / "Наверное, X чисто." / "If X is clear, …")
# makes every following clause hypothetical, even when a comma splits it into its own sub-clause.
HEDGE = {"probably", "maybe", "perhaps", "presumably", "hopefully", "might", "think", "guess", "assume", "if", "unless", "supposedly",
         "наверное", "возможно", "может", "вероятно", "кажется", "думаю", "видимо", "если", "якобы"}
_SENT_END = re.compile(r"\.(?!\d)|[!?\n]")


def hedged_before(transcript: str, start: int) -> bool:
    s = 0
    for m in _SENT_END.finditer(transcript, 0, max(0, start)):
        s = m.end()
    return any(t.norm in HEDGE for t in tokenize(transcript[s:start]))


def door_evidence(toks: list[Tok]) -> bool:
    return bool(set(strip_next_door([t.norm for t in toks])) & DOOR_EVIDENCE)


def _inspect_neg(toks: list[Tok], norms: list[str]) -> bool:
    if any(n in INSPECT_NEG_TOKENS for n in norms) or has_phrase(norms, INSPECT_NEG_PHRASES):
        return True
    for i, t in enumerate(toks):
        if is_neg(t) and t.norm not in ("no", "nobody", "without", "нет"):
            if any(n in INSPECT_VERBS for n in norms[i + 1:i + 3]):
                return True
    return False


def cues(toks: list[Tok], raw_text: str) -> Cues:
    norms = [t.norm for t in toks]
    dnorms = strip_next_door(norms)          # door / path cues ignore "next door" (a neighbouring room)
    no_answer = has_phrase(norms, NO_ANSWER_PHRASES)
    # "nobody answered" is silence, not emptiness: the bare "nobody" / "no one" phrase is not a positive finding then
    pos_phrase = has_phrase(norms, [p for p in POSITIVE_PHRASES if p not in (("nobody",), ("no", "one"))] if no_answer else POSITIVE_PHRASES)
    neg_toks = [t for t in toks if is_neg(t)]
    # "no one"/"nobody" inside expresses emptiness, not negation
    if pos_phrase:
        neg_toks = [t for t in neg_toks if t.norm not in ("no", "nobody", "нет")]
    absence = [i for i, t in enumerate(toks) if t.norm in ("no", "нет") and i + 1 < len(toks) and toks[i + 1].norm in ABSENCE_NOUNS]
    absence += [i for i, t in enumerate(toks) if t.norm == "нет" and i > 0 and toks[i - 1].norm in ABSENCE_NOUNS]
    if absence:
        drop = {toks[i].start for i in absence}
        neg_toks = [t for t in neg_toks if t.start not in drop]
        pos_phrase = True
    lock = any(n in LOCK for n in dnorms) or has_phrase(dnorms, LOCK_PHRASES) or _hazard(dnorms)
    unlock = any(n in UNLOCK for n in dnorms) or has_phrase(dnorms, UNLOCK_PHRASES)
    neg = bool(neg_toks)
    # "not locked" means accessible
    if lock and neg:
        for i, n in enumerate(norms):
            if (n in LOCK or n in HAZARD) and i > 0 and (is_neg(toks[i - 1]) or (i > 1 and is_neg(toks[i - 2]))):
                lock, unlock = False, True
    positive = any(n in POSITIVE for n in norms) or pos_phrase
    # imperative "check the X" at clause start is a request, not a report
    intent = any(n in INTENT for n in norms) or (bool(norms) and norms[0] in ("check", "inspect", "sweep"))
    evac = any(n in EVAC for n in norms) or has_phrase(norms, EVAC_PHRASES) or any(
        n in EVAC_VERBS and "out" in norms[i + 1:i + 5] and not (set(norms[max(0, i - 3):i]) & EVAC_NEG)
        and not (set(norms[i + 1:i + 7]) & {"yet", "still"}) for i, n in enumerate(norms))
    if evac and has_phrase(norms, [(x, v) for x in ("haven't", "hasn't", "didn't", "couldn't", "can't", "not", "never") for v in ("got", "get", "brought", "carried")]):
        evac = False        # "we haven't got them out yet" / "couldn't get him out" is not an evacuation
    # "casualty evacuated" resolves the person; "one rescued, another still trapped" does not
    person = _person(toks, norms) and not (evac and not ({"still", "another", "second", "more"} & set(norms)))
    return Cues(positive=positive, lock=lock, unlock=unlock, neg=neg, intent=intent,
                question="?" in raw_text or "ли" in norms, retract=any(n in RETRACT for n in norms),
                both=any(n in BOTH for n in norms), only=any(n in ONLY for n in norms),
                person=person, evac=evac, inspect_neg=_inspect_neg(toks, norms), no_answer=no_answer,
                distress=any(n in DISTRESS for n in norms) or has_phrase(norms, DISTRESS_PHRASES))
