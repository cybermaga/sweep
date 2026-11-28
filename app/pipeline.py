"""Report -> phases -> extractor (Rules or Qwen) -> verifier -> reducer -> frames.

Every operation, whichever engine produced it, is checked against the literal
transcript before it can change state. A failure anywhere in a report rejects
the whole report (NEEDS_REVIEW) so no partial truth is published.
"""
from __future__ import annotations

import copy
import re
from dataclasses import dataclass, field

from . import lexicon as L

INSPECTION = ("NO_REPORT", "REPORTED_CLEAR", "UNCONFIRMED", "PERSON_INSIDE")
DOOR = ("UNKNOWN", "ACCESSIBLE", "LOCKED")
OP_INSPECTION = ("KEEP", "REPORTED_CLEAR", "UNCONFIRMED", "PERSON_INSIDE")
OP_DOOR = ("KEEP", "ACCESSIBLE", "LOCKED")

SENT_RE = re.compile(r"(?:[^.!?;…]|\.(?=\d))+[.!?;…]*")        # a period before a digit is part of a room code ("A.14", "B.2"), not a sentence end
SUB_RE = re.compile(r",|\bbut\b|\band then\b", re.IGNORECASE)
import os as _os
CONTRADICTION_GUARD = _os.environ.get("SWEEP_MODEL_CONTRADICTION_GUARD", "1") != "0"   # ON by default (owner, 25.11); set 0 to disable
ANAPHORA = {"it", "its", "it's", "they", "them", "that", "there"}
SCRATCH_RE = re.compile(r"^\s*(scratch|strike|disregard|ignore)\s+that\b", re.IGNORECASE)


class ReviewNeeded(Exception):
    def __init__(self, issue: str, fragment: str | None = None):
        super().__init__(issue)
        self.issue = issue
        self.fragment = fragment


GENERAL_ALL_CLEAR = "general “all clear” is not accepted — name the rooms checked"
CLEARISH_RE = re.compile(r"\b(clear|empty|good|done|checked|swept|out|чист\w*|пуст\w*|проверен\w*)\b", re.IGNORECASE)
GENERAL_RE = re.compile(r"\b(all|every(?:thing|one|body|where)|whole|entire|весь|вся|всё|все|везде|целиком)\b", re.IGNORECASE)


class UnnamedAllClear(ReviewNeeded):
    """An area-wide clear ("All clear on the ground floor") that names no zone: never turns anything green."""
    def __init__(self, fragment: str | None = None):
        super().__init__(GENERAL_ALL_CLEAR, fragment)


@dataclass
class Phase:
    index: int
    start: int
    end: int
    text: str
    marker_end: int  # code point index where content after a correction marker starts
    is_correction: bool


def segment(transcript: str) -> list[Phase]:
    """Split at explicit correction markers only; keep exact text and offsets."""
    cuts = [0]
    for m in L.CORRECTION_RE.finditer(transcript):
        if m.start() > 0 and transcript[:m.start()].strip():
            cuts.append(m.start())
    cuts.append(len(transcript))
    phases = []
    for i in range(len(cuts) - 1):
        a, b = cuts[i], cuts[i + 1]
        seg = transcript[a:b]
        if not seg.strip():
            continue
        m = L.CORRECTION_RE.match(seg.lstrip())
        lead = len(seg) - len(seg.lstrip())
        marker_end = a + lead + (m.end() if m else 0)
        phases.append(Phase(len(phases), a, b, seg, marker_end, bool(m)))
    return phases


@dataclass
class Clause:
    start: int
    end: int
    text: str


def clauses(transcript: str, phase: Phase) -> list[list[Clause]]:
    """Sentences -> sub-clauses (comma / but). Offsets are transcript code points."""
    out = []
    body_start = phase.marker_end
    body = transcript[body_start:phase.end]
    for sm in SENT_RE.finditer(body):
        s_text = sm.group(0)
        if not s_text.strip():
            continue
        s_off = body_start + sm.start()
        subs, last = [], 0
        for cm in SUB_RE.finditer(s_text):
            subs.append((last, cm.start()))
            last = cm.end()
        subs.append((last, len(s_text)))
        sent = []
        for a, b in subs:
            raw = s_text[a:b]
            lead = len(raw) - len(raw.lstrip())
            txt = raw.strip()
            if txt:
                st = s_off + a + lead
                sent.append(Clause(st, st + len(txt), txt))
        if sent:
            out.append(sent)
    return out


def trim_quote(transcript: str, start: int, end: int) -> tuple[int, int]:
    while start < end and transcript[start].isspace():
        start += 1
    while end > start and transcript[end - 1].isspace():
        end -= 1
    return start, end


# ---------------------------------------------------------------- reducer
def apply_op(cur: dict, inspection: str, door: str) -> tuple[dict, str]:
    """Apply one verified operation to a zone's axes. Returns (new_axes, reason)."""
    if inspection not in OP_INSPECTION or door not in OP_DOOR:
        raise ReviewNeeded("invalid operation values")
    if inspection == "KEEP" and door == "KEEP":
        raise ReviewNeeded("KEEP/KEEP operation is not allowed")
    ins, dr = cur["inspection_status"], cur["door_access"]
    if inspection == "PERSON_INSIDE":
        # rescue priority: a person reported inside overrides every other inspection value;
        # the door axis keeps what the report says (LOCKED / ACCESSIBLE) or the current value
        new = {"inspection_status": "PERSON_INSIDE", "door_access": dr if door == "KEEP" else door}
        return new, ("REAFFIRMED" if new == cur else "PERSON_INSIDE")
    if ins == "PERSON_INSIDE" and inspection == "KEEP":
        # a door-only statement never drops the casualty marker
        new = {"inspection_status": "PERSON_INSIDE", "door_access": door}
        return new, ("REAFFIRMED" if new == cur else ("LOCKED" if door == "LOCKED" else "UNLOCKED"))
    if door == "LOCKED":
        new = {"inspection_status": "UNCONFIRMED", "door_access": "LOCKED"}
        reason = "REVOKED_LOCKED" if ins == "REPORTED_CLEAR" else ("REAFFIRMED" if new == cur else "LOCKED")
        return new, reason
    if door == "ACCESSIBLE":
        if inspection == "REPORTED_CLEAR":
            new = {"inspection_status": "REPORTED_CLEAR", "door_access": "ACCESSIBLE"}
            reason = "REAFFIRMED" if new == cur else ("EVACUATED" if ins == "PERSON_INSIDE" else
                                                      "CLEARED_AFTER_ACCESS" if dr == "LOCKED" else "REPORTED_CLEAR")
        elif inspection == "UNCONFIRMED":
            new = {"inspection_status": "UNCONFIRMED", "door_access": "ACCESSIBLE"}
            reason = "REVOKED" if ins == "REPORTED_CLEAR" else ("REAFFIRMED" if new == cur else "UNLOCKED")
        else:
            new = {"inspection_status": "UNCONFIRMED" if ins == "NO_REPORT" else ins, "door_access": "ACCESSIBLE"}
            reason = "REAFFIRMED" if new == cur else "UNLOCKED"
        return new, reason
    # door KEEP
    if inspection == "REPORTED_CLEAR":
        if dr == "LOCKED":
            raise ReviewNeeded("zone is known LOCKED: green needs explicit access plus a new inspection report")
        new = {"inspection_status": "REPORTED_CLEAR", "door_access": dr}
        return new, ("REAFFIRMED" if new == cur else ("EVACUATED" if ins == "PERSON_INSIDE" else "REPORTED_CLEAR"))
    new = {"inspection_status": "UNCONFIRMED", "door_access": dr}
    reason = ("REVOKED" if ins == "REPORTED_CLEAR" else "PERSON_RETRACTED" if ins == "PERSON_INSIDE"
              else ("REAFFIRMED" if new == cur else "UNCONFIRMED"))
    return new, reason


# ---------------------------------------------------------------- rules extractor
def rules_extract(transcript: str, phase: Phase, lex: L.Lexicon, state: dict[int, dict],
                  group: list[int], prior_cleared: list[int]) -> dict:
    """Deterministic baseline. Returns {"ops": [...], "review": [...]} like the model."""
    review: list[str] = []
    events: list[tuple[int, str, str, int, int]] = []  # (slot, inspection, door, start, end)
    grp = list(group)
    work = copy.deepcopy(state)

    if SCRATCH_RE.match(transcript[phase.start:phase.end]) and not lex.mentions(
            L.tokenize(transcript[phase.marker_end:phase.end], phase.marker_end), set(), []):
        s, e = trim_quote(transcript, phase.start, phase.end)
        targets = [x for x in prior_cleared if work[x]["inspection_status"] == "REPORTED_CLEAR"]
        if not targets:
            review.append(transcript[s:e])
        for x in targets:
            events.append((x, "UNCONFIRMED", "KEEP", s, e))
        return _net_ops(transcript, events, state, review, phase.is_correction)

    # A correction whose corrective clause names NO room ("Babylon A.1 clear. Correction, I could not enter, the door is locked.") refers to the room
    # just reported. Leaving the earlier clear standing would be a false all-clear: attach it to the single room cleared earlier in the same report, or
    # send it to review when the antecedent is ambiguous. (Found while testing phone audio with a correction at the end of the clip.)
    if phase.is_correction and not lex.mentions(L.tokenize(transcript[phase.marker_end:phase.end], phase.marker_end), set(), []):
        ctoks = L.tokenize(transcript[phase.marker_end:phase.end], phase.marker_end)
        cc = L.cues(ctoks, transcript[phase.marker_end:phase.end])
        if cc.lock or cc.inspect_neg or cc.neg or cc.retract:
            cleared = [x for x in prior_cleared if work[x]["inspection_status"] == "REPORTED_CLEAR"]
            s0, e0 = trim_quote(transcript, phase.start, phase.end)
            if len(cleared) == 1:
                events.append((cleared[0], "UNCONFIRMED", "LOCKED" if cc.lock else "KEEP", s0, e0))
                return _net_ops(transcript, events, state, review, phase.is_correction)
            review.append(transcript[s0:e0])
            return _net_ops(transcript, events, state, review, phase.is_correction)
    phase_floors: set[str] = set()
    last_subjects: list[L.Mention] = []
    for sent in clauses(transcript, phase):
        pending: list[L.Mention] = []
        sent_floors: set[str] = set()
        _st, _en = (sent[0].start, sent[-1].end) if sent else (0, 0)          # whole sentence (evacuation + "room empty" clause)
        sc = L.cues(L.tokenize(transcript[_st:_en], _st), transcript[_st:_en]) if sent else None
        for cl in sent:
            toks = L.tokenize(cl.text, cl.start)
            fl, _ = lex.floor_qualifiers(toks)
            sent_floors |= fl
            phase_floors |= fl
            ms = [m for m in lex.mentions(toks, sent_floors or phase_floors, grp) if not m.landmark]
            c = L.cues(toks, cl.text)
            if L.hedged_before(transcript, cl.start):
                c.intent = True
            has_pred = c.positive or c.lock or c.unlock or c.retract or c.only or c.neg or c.person or c.evac
            named = [m for m in ms if m.via in ("name", "coord")]
            if ms and not has_pred:
                pending.extend(ms)
                continue
            if not ms and has_pred and pending:
                ms, named = pending, [m for m in pending if m.via in ("name", "coord")]
            elif (not ms and not c.both and last_subjects and (c.lock or c.unlock)
                  or (not ms and last_subjects and any(t.norm in ANAPHORA for t in toks))):
                # door-status anaphora inside one phase: "Archive was locked. Now unlocked."
                ms, named = last_subjects, []
            pending = []
            if not has_pred:
                continue
            if c.question or c.intent:
                continue
            subjects: list[int] = []
            for m in ms:
                if len(m.slots) != 1:
                    review.append(transcript[m.start:m.end])
                    continue
                if m.slots[0] not in subjects:
                    subjects.append(m.slots[0])
            if c.both and not named:
                if len(grp) >= 2:
                    subjects = [s for s in grp]
                else:
                    review.append(cl.text)
                    continue
            if not subjects:
                continue
            last_subjects = [m for m in ms if len(m.slots) == 1] if ms else last_subjects
            # quote must contain the naming words: start at the earliest subject mention
            s, e = min([cl.start] + [m.start for m in ms if m.via in ("name", "coord", "direction")]), cl.end
            if c.only and grp and not (c.lock or c.unlock):
                for g in grp:
                    if g in subjects:
                        if work[g]["inspection_status"] == "REPORTED_CLEAR":
                            events.append((g, "REPORTED_CLEAR", "KEEP", s, e))
                    elif work[g]["inspection_status"] == "REPORTED_CLEAR":
                        events.append((g, "UNCONFIRMED", "KEEP", s, e))
                        work[g]["inspection_status"] = "UNCONFIRMED"
                continue
            for slot in subjects:
                person_here = work[slot]["inspection_status"] == "PERSON_INSIDE"
                if c.person:
                    op = ("PERSON_INSIDE", "LOCKED" if c.lock else "ACCESSIBLE" if c.unlock else "KEEP")
                elif person_here and (c.lock or c.unlock) and not c.evac:
                    op = ("KEEP", "LOCKED" if c.lock else "ACCESSIBLE")     # door-only news keeps the casualty marker
                elif c.lock:
                    op = ("UNCONFIRMED", "LOCKED")
                elif c.unlock:
                    op = ("REPORTED_CLEAR" if (c.positive and not c.neg) else "KEEP", "ACCESSIBLE")
                elif c.evac and work[slot]["inspection_status"] == "PERSON_INSIDE":
                    # "person evacuated" is not "room searched and empty" — clear needs both
                    empty = (c.positive and not (c.neg or c.inspect_neg or c.retract)) or (
                        sc is not None and sc.positive and not (sc.neg or sc.inspect_neg or sc.retract))
                    op = ("REPORTED_CLEAR", "KEEP") if empty else ("UNCONFIRMED", "KEEP")
                    if empty and not c.positive:
                        e = _en                                  # the quote carries the "room empty" words it relies on
                elif c.positive and (c.neg or c.retract or c.inspect_neg):
                    op = ("UNCONFIRMED", "KEEP")
                elif c.positive:
                    op = ("REPORTED_CLEAR", "KEEP")
                else:
                    op = ("UNCONFIRMED", "KEEP")
                events.append((slot, op[0], op[1], s, e))
                try:
                    work[slot], _ = apply_op(work[slot], *op)
                except ReviewNeeded:
                    pass
            if len(named) >= 1:
                named_slots = [m.slots[0] for m in named if len(m.slots) == 1]
                if len(named_slots) >= 2 or not grp or not set(named_slots) <= set(grp):
                    grp = named_slots
        for m in pending:  # mentions never followed by a predicate: nothing reported
            pass
    return _net_ops(transcript, events, state, review, phase.is_correction)


def _net_ops(transcript: str, events, state, review, is_correction: bool = False) -> dict:
    """Compose sequential clause events into one net op per slot (relative to phase start)."""
    order: list[int] = []
    per: dict[int, list] = {}
    for ev in events:
        if ev[0] not in per:
            per[ev[0]] = []
            order.append(ev[0])
        per[ev[0]].append(ev)
    ops = []
    for slot in order:
        cur = dict(state[slot])
        trail = []
        for _, ins, dr, s, e in per[slot]:
            try:
                nxt, _ = apply_op(cur, ins, dr)
            except ReviewNeeded:
                review.append(transcript[s:e])
                nxt = cur
            trail.append((nxt, s, e))
            cur = nxt
        final = cur
        # quote = contiguous run of clauses at the end that produced the final axes
        run_s, run_e = trail[-1][1], trail[-1][2]
        for nxt, s, e in reversed(trail[:-1]):
            if nxt == final:
                run_s = min(run_s, s)
            else:
                break
        start = state[slot]
        ins = final["inspection_status"] if final["inspection_status"] != start["inspection_status"] else "KEEP"
        dr = final["door_access"] if final["door_access"] != start["door_access"] else "KEEP"
        if ins == "KEEP" and dr == "KEEP":
            ins = final["inspection_status"] if final["inspection_status"] != "NO_REPORT" else "KEEP"
            if ins == "KEEP":
                continue
        all_s = per[slot][0][3]
        candidates = [(ins, dr, run_s), ("KEEP", dr, run_s), (ins, dr, all_s)]
        chosen = None
        for c_ins, c_dr, q_s in candidates:
            if c_ins == "KEEP" and c_dr == "KEEP":
                continue
            try:
                if apply_op(start, c_ins, c_dr)[0] != final:
                    continue
            except ReviewNeeded:
                continue
            q = transcript[q_s:run_e]
            c = L.cues(L.tokenize(q, q_s), q)
            if L.hedged_before(transcript, q_s):
                c.intent = True
            if support_issue(c, c_ins, c_dr, start, is_correction) is None:
                chosen = (c_ins, c_dr, q)
                break
        if chosen is None:
            review.append(transcript[all_s:run_e])
            continue
        ops.append({"slot": slot, "inspection": chosen[0], "door": chosen[1], "quote": chosen[2]})
    return {"ops": ops, "review": review}


def support_issue(c: L.Cues, ins: str, door: str, cur: dict, is_correction: bool,
                  model_binding: bool = False) -> str | None:
    """Does the quoted text support this operation? Returns an issue or None.

    model_binding=False (Rules/Regex): the quote must literally contain the lexicon cue for the operation.
    model_binding=True (Qwen / Distil): the model's understanding of free conversational wording is trusted
    ("bolted shut", "front desk too", "no stowaways"), but the hard safety interlocks stay deterministic:
    no question/plan, no REPORTED_CLEAR against an explicit negation of the inspection, a retraction,
    a lock marker or a reported person, and PERSON_INSIDE is only lifted by an explicit evacuation.
    """
    if c.question or (c.intent and not c.lock and not (ins == "UNCONFIRMED" and c.inspect_neg)):
        # "<Y> still needs a look / I need to go back, it's not checked yet" withdraws a clear (UNCONFIRMED), never clears
        return "statement is a question, request or intention"
    if ins == "REPORTED_CLEAR" and (c.no_answer or c.distress):
        # silence after a doorway call, or a cry for help, is never an inspected empty room (both engines)
        return "no answer from the doorway or a cry for help is not a clear"
    if cur["inspection_status"] == "PERSON_INSIDE":
        if ins == "REPORTED_CLEAR" and not (c.evac and c.positive):
            return "a person was reported inside: clear needs explicit evacuation plus a room-empty inspection"
        if ins == "UNCONFIRMED" and not (is_correction or c.retract or c.evac):
            return "a person-inside report can only be withdrawn by an explicit correction or evacuation"
    if model_binding:
        if ins == "REPORTED_CLEAR" and (c.inspect_neg or c.retract or c.lock or c.person):
            return "clear status contradicted by the quote (not inspected, retracted, locked or person inside)"
        return None
    if ins == "PERSON_INSIDE" and not c.person:
        return "PERSON_INSIDE not stated in quote"
    if ins == "REPORTED_CLEAR" and cur["inspection_status"] == "PERSON_INSIDE":
        if not (c.positive or c.evac) or c.inspect_neg or c.retract:
            return "clear status not supported by a plain positive statement"
    elif ins == "REPORTED_CLEAR":
        reaffirm_only = c.only and cur["inspection_status"] == "REPORTED_CLEAR"
        if not (reaffirm_only or (c.positive and not c.neg and not c.retract and not c.inspect_neg)):
            return "clear status not supported by a plain positive statement"
    if door == "LOCKED" and not c.lock:
        return "LOCKED not stated in quote"
    if door == "ACCESSIBLE" and not c.unlock:
        return "ACCESSIBLE not stated in quote"
    if ins == "UNCONFIRMED" and not (c.lock or c.neg or c.retract or c.only or is_correction or c.inspect_neg or
                                     (c.evac and cur["inspection_status"] == "PERSON_INSIDE")):
        return "withdrawal not supported by the quote"
    return None


# ---------------------------------------------------------------- verifier
@dataclass
class VerifiedOp:
    slot: int
    inspection: str
    door: str
    quote: str
    start_cp: int
    end_cp: int
    via: str
    context_ref: list[int] = field(default_factory=list)


FILLERS = {"uh", "um", "er", "erm", "over", "copy", "roger", "okay", "ok", "so", "and", "then", "uh,", "…", "..."}


def _is_marker_or_filler(fragment: str) -> bool:
    f = fragment.strip().strip(".,:;!…—–-").strip()
    if not f:
        return True
    if L.CORRECTION_RE.fullmatch(f) or SCRATCH_RE.fullmatch(f + " "):
        return True
    toks = [t.norm for t in L.tokenize(f)]
    return bool(toks) and all(t in FILLERS for t in toks)


def _occurrences(hay: str, needle: str) -> list[int]:
    out, i = [], hay.find(needle)
    while i >= 0:
        out.append(i)
        i = hay.find(needle, i + 1)
    return out


def verify(transcript: str, phase: Phase, lex: L.Lexicon, state: dict[int, dict], group: list[int],
           result: dict, n_zones: int, model_binding: bool = False, superseded: bool = False) -> list[VerifiedOp]:
    """Deterministic checks on extractor output.

    model_binding=False (Rules): the quote must lexically name the zone (regex binding).
    model_binding=True (LLM): slot binding is the model's decision; we still require a verbatim quote,
    a valid slot, no KEEP/KEEP, and the support/negation/question checks. Regex binding is advisory only.
    """
    if not isinstance(result, dict) or set(result) != {"ops", "review"}:
        raise ReviewNeeded("extractor output does not match schema")
    # a service marker or filler in "review" ("Correction", "uh", "over") is not a real clarification request
    real_review = [r for r in result["review"] if not _is_marker_or_filler(str(r))]
    if real_review:
        if superseded:          # the speaker corrects this phrase right away; its unclear fragment changes nothing
            return []
        raise ReviewNeeded("extractor asked for clarification", str(real_review[0]))
    seen_slots, used_starts, out = set(), set(), []
    for op in result["ops"]:
        if set(op) != {"slot", "inspection", "door", "quote"}:
            raise ReviewNeeded("operation fields do not match schema")
        slot, quote = op["slot"], op["quote"]
        if not isinstance(slot, int) or not (0 <= slot < n_zones):
            raise ReviewNeeded(f"unknown slot {slot}")
        if slot in seen_slots:
            raise ReviewNeeded(f"two operations for slot {slot} in one phase")
        seen_slots.add(slot)
        if op["inspection"] not in OP_INSPECTION or op["door"] not in OP_DOOR:
            raise ReviewNeeded("invalid operation values")
        if not model_binding and op["inspection"] == "KEEP" and op["door"] == "KEEP":
            raise ReviewNeeded("KEEP/KEEP operation is not allowed")
        if not isinstance(quote, str) or not quote.strip():
            raise ReviewNeeded("empty quote")
        occ = [phase.start + i for i in _occurrences(phase.text, quote)]
        if not occ:
            raise ReviewNeeded("quote is not a verbatim substring of the report", quote)
        chosen = None
        for st in occ:
            ok, via, ctx = _binds(transcript, phase, lex, st, st + len(quote), slot, group, state)
            if ok:
                chosen = (st, via, ctx)
                if st not in used_starts:
                    break
        if chosen is None:
            if not model_binding:
                raise ReviewNeeded(f"quote does not name zone '{lex.zones[slot]['name']}' unambiguously", quote)
            st0 = next((s for s in occ if s not in used_starts), occ[0])
            # Round 11 (a): a room name that exists on several floors, with no floor qualifier, is never resolved by the model
            tq0 = L.tokenize(transcript[phase.start:st0 + len(quote)], phase.start)
            fl0 = lex.floor_qualifiers(tq0)[0]
            for m0 in lex.mentions(L.tokenize(quote, st0), fl0, group):
                if not m0.landmark and len(m0.slots) > 1 and slot in m0.slots:
                    raise ReviewNeeded("room name exists on several floors: say which floor", quote)
            if CONTRADICTION_GUARD:
                # optional (off by default): reject only when the lexicon explicitly points to OTHER zones
                tq = L.tokenize(quote, st0)
                ms = [m for m in lex.mentions(tq, lex.floor_qualifiers(tq)[0], group) if not m.landmark and m.slots]
                named = {s for m in ms for s in m.slots}
                if named and slot not in named and not (L.cues(tq, quote).both or L.cues(tq, quote).only):
                    raise ReviewNeeded(f"model slot contradicts the named zone(s) in the quote", quote)
            chosen = (st0, "model", [])
        st, via, ctx = chosen
        used_starts.add(st)
        toks = L.tokenize(quote, st)
        c = L.cues(toks, quote)
        if L.hedged_before(transcript, st):
            c.intent = True
        if model_binding and op["door"] == "ACCESSIBLE" and not c.unlock and not L.door_evidence(toks):
            # Round 11 (b): "next door in the laundry" is not an open door: drop the unsupported door claim
            op = {**op, "door": "KEEP"}
        if model_binding and op["inspection"] == "PERSON_INSIDE" and not c.person:
            # a person claim needs a person in the quote ("filled with smoke" is a blocked path, not a casualty)
            op = {**op, "inspection": "KEEP"}
        if (model_binding and op["inspection"] == "PERSON_INSIDE" and op["door"] == "LOCKED"
                and not (c.lock or L.door_evidence(toks) or ({t.norm for t in toks} & {"shut", "bolted", "sealed"}))):
            # a casualty report does not lock the door unless the quote says so (no phantom LOCKED)
            op = {**op, "door": "KEEP"}
        if model_binding and c.lock and op["door"] != "LOCKED" and op["inspection"] != "REPORTED_CLEAR":
            # a quote that states smoke / fire / blocked / locked always blocks the path (code 4), whatever the model said
            op = {**op, "door": "LOCKED", "inspection": "KEEP" if op["inspection"] == "PERSON_INSIDE" and not c.person else op["inspection"]}
            if op["inspection"] == "PERSON_INSIDE":
                op["door"] = "LOCKED"
        if model_binding and op["inspection"] == "REPORTED_CLEAR" and c.unlock and not c.positive and not c.evac:
            # "the exit is open" is an open door, not an inspected, empty room
            op = {**op, "inspection": "KEEP"}
        if op["inspection"] == "KEEP" and op["door"] == "KEEP":
            raise ReviewNeeded("KEEP/KEEP operation is not allowed")
        if via == "model" and (op["inspection"] == "REPORTED_CLEAR" or CLEARISH_RE.search(quote)):
            # an area-wide "all clear" that names no zone of the plan never turns a room green, and is never pinned to one room
            # by the model either (Saturday: "Whole floor is clear" was bound to the last reported room as a no-op reaffirmation)
            words = {t.norm for t in L.tokenize(transcript[phase.start:phase.end])}
            if not (words & lex.zone_words[slot]) and GENERAL_RE.search(quote):
                raise UnnamedAllClear(quote)
        issue = support_issue(c, op["inspection"], op["door"], state[slot], phase.is_correction, model_binding)
        if issue:
            raise ReviewNeeded(issue, quote)
        out.append(VerifiedOp(slot, op["inspection"], op["door"], quote, st, st + len(quote), via, ctx))
    return out


def _binds(transcript, phase, lex, st, en, slot, group, state):
    # focus group visible at this point: earlier named zones in the phase, else incoming context
    pre = L.tokenize(transcript[phase.start:st], phase.start)
    pre_named = []
    for m in lex.mentions(pre, set(), []):
        if m.via in ("name", "coord") and len(m.slots) == 1 and not m.landmark:
            pre_named.append(m.slots[0])
    grp = pre_named if len(pre_named) >= 2 else (group or pre_named)
    toks = L.tokenize(transcript[st:en], st)
    # floor qualifier scope: the quote itself, else its sentence, else the phase so far
    floors, _ = lex.floor_qualifiers(toks)
    if not floors:
        for sm in SENT_RE.finditer(transcript[phase.start:phase.end]):
            a, b = phase.start + sm.start(), phase.start + sm.end()
            if a <= st < b:
                floors, _ = lex.floor_qualifiers(L.tokenize(transcript[a:max(b, en)], a))
                break
    if not floors:
        floors, _ = lex.floor_qualifiers(L.tokenize(transcript[phase.start:en], phase.start))
    ms = [m for m in lex.mentions(toks, floors, grp) if not m.landmark]
    for m in ms:
        if m.slots == [slot]:
            return True, m.via, (list(m.context_ref) if m.via == "direction" else [])
    c = L.cues(toks, transcript[st:en])
    named_here = [m for m in ms if m.via in ("name", "coord")]
    if c.both and not named_here and slot in grp and len(grp) >= 2:
        return True, "both", list(grp)
    if c.only and slot in grp and any(m.via == "direction" and len(m.slots) == 1 for m in ms):
        return True, "narrowing", list(grp)
    if SCRATCH_RE.match(transcript[phase.start:phase.end]) and slot in grp:
        return True, "scratch", list(grp)
    if not ms and (c.lock or c.unlock or any(t.norm in ANAPHORA for t in toks)):
        last = [m for m in lex.mentions(pre, set(), []) if not m.landmark and len(m.slots) == 1]
        if last and last[-1].slots == [slot]:
            return True, "anaphora", [slot]
    return False, "", []
