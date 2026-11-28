"""v10 · authoritative operational snapshot: orthogonal facts, exact inspection partition, history checkpoints, projection.

The legacy reducer keeps its two compressed axes (inspection_status, door_access) for the 0x0x codecs and the legacy UI.
On top of them every accepted quote also writes INDEPENDENT facts:
  smoke  — True / False from an explicit statement (hazard_of); a generic clear never removes it.
  door   — LOCKED / OPEN from an explicit access statement (access_of); a smoke-only report never sets it.
So 'Smoke reported — no passage' (legacy door_access LOCKED projection) and 'Door reported locked' stay distinguishable.
"""
from __future__ import annotations

import copy
import time

from .hazards import access_of, hazard_of

INSPECTION = ("NO_REPORT", "UNCONFIRMED", "REPORTED_CLEAR", "PERSON_INSIDE")
EVIDENCE_KEEP = 8


def blank_fact() -> dict:
    return {"smoke": False, "smoke_at": None, "door": None, "door_at": None, "evidence": []}


def apply_change_facts(facts: dict, ch: dict, report_id: str | None, at_iso: str | None, callsign: str | None):
    """Update one room's independent facts from an accepted change (quote-grounded)."""
    slot = ch["slot"]
    f = facts.setdefault(slot, blank_fact())
    q = ch.get("quote") or ""
    hz, ac = hazard_of(q), access_of(q)
    ev = []
    if hz == "SMOKE":
        f["smoke"], f["smoke_at"] = True, at_iso; ev.append("smoke reported")
    elif hz == "NONE" and f["smoke"]:
        f["smoke"], f["smoke_at"] = False, at_iso; ev.append("smoke negated")
    if ac == "LOCKED":
        f["door"], f["door_at"] = "LOCKED", at_iso; ev.append("door reported locked")
    elif ac == "OPEN":
        f["door"], f["door_at"] = "OPEN", at_iso; ev.append("door reported open")
    a, b = ch["after"]["inspection_status"], ch["before"]["inspection_status"]
    if a != b:
        ev.append(f"inspection {b} → {a}")
    prior = [dict(e) for e in f["evidence"]]
    for e in prior:                     # a later span of the SAME report for this room supersedes the earlier one (self-correction lineage)
        if e.get("report_id") == report_id and e.get("role", "current") == "current":
            e["role"], e["superseded_by"] = "superseded", q
    f["evidence"] = ([{"report_id": report_id, "quote": q, "facts": ev, "at": at_iso, "callsign": callsign, "role": "current"}] + prior)[:EVIDENCE_KEEP]


def counts(state: dict) -> dict:
    """Exact partition of the selected manifest by backend inspection state (always sums to N)."""
    c = {k: 0 for k in INSPECTION}
    for v in state.values():
        c[v["inspection_status"]] += 1
    return c


def restricted(facts: dict) -> list[int]:
    return sorted(i for i, f in facts.items() if f.get("smoke") or f.get("door") == "LOCKED")


def access_label(axes: dict, fact: dict | None) -> str | None:
    """Presentation label for the access dimension. The legacy LOCKED projection of a smoke-only room is NOT a locked door."""
    f = fact or {}
    if f.get("door") == "LOCKED" and f.get("smoke"):
        return "DOOR_LOCKED_AND_SMOKE"
    if f.get("door") == "LOCKED":
        return "DOOR_LOCKED"
    if f.get("smoke"):
        return "SMOKE_NO_PASSAGE"
    if axes.get("door_access") == "LOCKED":
        return "NO_PASSAGE_UNSPECIFIED"
    return None


def make_snapshot(s, mode: str, phase: str | None, checklist_done: set, assignments: dict, pending: list, kind: str, label: str, at: str) -> dict:
    return {"op_rev": s.op_rev, "revision": s.revision, "at": at, "t": time.time(), "kind": kind, "label": label,
            "state": copy.deepcopy(s.state), "facts": copy.deepcopy(s.facts), "mode": mode, "phase": phase,
            "done": sorted(checklist_done), "assignments": copy.deepcopy(assignments), "pending": copy.deepcopy(pending),
            "observed": dict(s.slot_observed_ts)}
