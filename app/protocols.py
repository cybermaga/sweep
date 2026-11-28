"""v9 · operational regimes: Normal sweep · Fire & Smoke · Earthquake (active / post shaking) · Air Alert / Shelter · Blackout.

A protocol is a COORDINATOR POLICY layer on top of the quote-grounded journal: it never writes a "reported" state.
  * goal      — exit (move outward) · hold (drop, cover, hold on) · shelter (move inward) · inspect (stabilise and check)
  * blocked   — rooms the protocol forbids as a route (e.g. elevators). Code 4 for routing and the signed broadcast.
  * caution   — rooms to avoid when an alternate path exists (wide spans / glass after a quake).
  * exposed   — exterior glass / wide-span perimeter rooms (air alert): people move inward from here.
  * shelter_targets — interior protective rooms (SIMULATED_TOPOLOGY: rehearsal plans have no structural survey).
  * priority  — rooms to sweep first.
  * checklist — prevention tasks; `mandatory` ones block a clean sign-off until ticked (or overridden with a reason).
Every accepted change is journaled (PROTOCOL_SET / PREVENTION_CHECK in chDB field_reports) and replayed after a restart.
"""
from __future__ import annotations

import re

from . import topology as T

PROTOCOLS = ("fire", "earthquake", "shelter", "blackout")
MODES = ("none",) + PROTOCOLS
PHASES = ("active_shaking", "post_shaking")
LABEL = {"none": "Normal Sweep", "fire": "Fire & Smoke", "earthquake": "Earthquake", "shelter": "Air Alert / Shelter", "blackout": "Grid Blackout"}
DEFAULT_FOR = {"delta-campus-12": "fire", "hotel-12": "fire"}     # legacy v4.2 console default (the v9 console sets its own mode)
ELEVATOR_RE = re.compile(r"elevator|lift", re.I)
KITCHEN_RE = re.compile(r"kitchen|pantry|galley|plant room|boiler", re.I)
WINDOWLESS_RE = re.compile(r"booth|podcast|studio|\bpod\b|soundproof|server|archive|closet|store", re.I)
WIDE_RE = re.compile(r"atrium|stage|ballroom|glass|hall\b|auditorium", re.I)
EXPOSED_RE = re.compile(r"atrium|stage|glass|lounge|desks|window|deck|terrace|ballroom|auditorium", re.I)
SHELTER_FIXED = {"delta-campus-12": [6, 7]}                       # Call Booths, Podcast Studio
# Venues traced from photographs of wall plans: no shelter, kitchen, "inner room", lift or exit is guessed from a ROOM NAME or from graph depth.
# Targets exist only where an operational profile designates them (none for these demo profiles) — the UI then says "unavailable".
NAME_HEURISTICS_DISABLED = {"kalle-code-1og-full", "kalle-code-1og-rehearsal-16", "kalle-code-1og-16"}
UNSAFE_SHELTER_RE = re.compile(r"fuel|tank|battery|transformer|turbine|boiler|gas|chemical|engine|cowling|nacelle|generator|switchgear|elevator|lift", re.I)


def _text(z):
    return z["name"] + " " + " ".join(z["aliases"])


def _deepest(m: dict, n: int = 3, skip=()) -> list[int]:
    """Interior rooms farthest (BFS hops) from any exit, ties by slot."""
    adj = T.adjacency(m)
    exits = set(T.exit_slots(m))
    dist = {e: 0 for e in exits}
    q = list(exits)
    while q:
        u = q.pop(0)
        for v in sorted(adj[u]):
            if v not in dist:
                dist[v] = dist[u] + 1; q.append(v)
    ranked = sorted((z["slot"] for z in m["zones"] if z["slot"] not in exits and z["slot"] not in skip), key=lambda s: (-dist.get(s, 99), s))
    return sorted(ranked[:n])


def _match(m, rx):
    return [z["slot"] for z in m["zones"] if rx.search(_text(z))]


def _shelters(m: dict, elev: list[int]) -> list[int]:
    if m["site_id"] in SHELTER_FIXED:
        return list(SHELTER_FIXED[m["site_id"]])
    low = min(f["level"] for f in m["floors"])
    low_ids = {f["id"] for f in m["floors"] if f["level"] == low}
    exits = set(T.exit_slots(m))
    safe = lambda z: z["slot"] not in elev and z["slot"] not in exits and not UNSAFE_SHELTER_RE.search(_text(z))   # noqa: E731
    cand = [z["slot"] for z in m["zones"] if safe(z) and WINDOWLESS_RE.search(_text(z)) and (len(m["floors"]) == 1 or z["floor"] in low_ids)]
    if not cand:
        unsafe = {z["slot"] for z in m["zones"] if not safe(z) or (len(m["floors"]) > 1 and z["floor"] not in low_ids)}
        cand = [s for s in _deepest(m, n=6, skip=set(elev) | unsafe) if s not in exits][:2]
    return sorted(cand)[:2]


def _exposed(m: dict, shelters: list[int], elev: list[int]) -> list[int]:
    out = _match(m, EXPOSED_RE)
    if m["site_id"] == "a320-mro-12":
        out += [z["slot"] for z in m["zones"] if z["floor"] == "AIR"]
    if m["site_id"] == "delta-campus-12":
        out += [0, 4, 8]
    return sorted({s for s in out if s not in shelters and s not in elev})


def resolve(m: dict, protocol: str, phase: str | None = None) -> dict:
    if protocol not in PROTOCOLS:
        raise ValueError("protocol must be fire|earthquake|shelter|blackout")
    elev, kitchen, dark, wide = _match(m, ELEVATOR_RE), _match(m, KITCHEN_RE), _match(m, WINDOWLESS_RE), _match(m, WIDE_RE)
    if m["site_id"] == "delta-campus-12":
        elev, kitchen, dark, wide, deep = [2], [5], [6, 7], [8], [9, 10, 11]
    else:
        deep = _deepest(m, skip=set(elev))
    plain = m["site_id"] in NAME_HEURISTICS_DISABLED
    if plain:
        elev, kitchen, dark, wide, deep = [], [], [], [], []
    nm = lambda xs: ", ".join(m["zones"][s]["name"] for s in xs)                                   # noqa: E731
    exits_open = [] if plain else ([s for s in T.exit_slots(m) if s not in elev] or T.exit_slots(m))
    base = {"exposed": [], "shelter_targets": [], "phase": None}
    if protocol == "fire" and plain:
        return {**base, "goal": "exit", "blocked": [], "priority": [], "caution": [],
                "advisory": "Fire & smoke: keep low, close doors behind you. Use the exits configured in the operational profile (demo topology).", "reasons": {},
                "checklist": [{"id": "isolate_elevators", "text": "Keep teams away from lifts; use the configured stair exits", "mandatory": False},
                              {"id": "close_doors", "text": "Close doors behind cleared rooms to contain smoke and oxygen", "mandatory": False}]}
    if protocol == "earthquake" and plain:
        ph = phase if phase in PHASES else "post_shaking"
        return {**base, "goal": "hold" if ph == "active_shaking" else "exit", "phase": ph, "blocked": [], "priority": [], "caution": [],
                "advisory": ("Earthquake — during shaking: drop, cover and hold on next to load-bearing walls. Do not move across the building." if ph == "active_shaking"
                             else "Earthquake: no lifts (aftershocks). Keep away from glass and wide spans. Expect jammed doors."), "reasons": {},
                "checklist": [{"id": "kitchen_shutoff", "text": "Shut off kitchen / plant utilities where present (rooms are not selected automatically)", "mandatory": True,
                               "warning": "Unverified prevention task: utility shutoff"},
                              {"id": "jammed_doors", "text": "Check inner rooms for jammed door frames (rooms are not selected automatically)", "mandatory": False}]}
    if protocol == "shelter" and plain:
        return {**base, "goal": "shelter", "blocked": [], "priority": [], "caution": [], "exposed": [], "shelter_targets": [],
                "advisory": "Air alert: no designated shelter target is configured for this venue, so no shelter is suggested. Lifts prohibited.", "reasons": {},
                "checklist": [{"id": "shelter_target_review", "text": "No designated shelter target exists in this profile; do not choose one by room name", "mandatory": False}]}
    if protocol == "fire":
        return {**base, "goal": "exit", "blocked": elev, "priority": deep, "caution": [],
                "advisory": (f"Fire & smoke: elevators prohibited (vertical smoke shaft). Use {nm(exits_open)}." if elev
                             else f"Fire & smoke: keep low, close doors behind you. Use {nm(exits_open)}."),
                "reasons": {str(s): "Elevators prohibited in fire — vertical smoke shaft risk; use ground/stair exits" for s in elev},
                "checklist": [
                    {"id": "isolate_elevators", "text": f"Isolate elevators — direct team via ground exit ({nm(exits_open)})", "mandatory": False},
                    {"id": "close_doors", "text": "Close doors behind cleared rooms to contain smoke and oxygen", "mandatory": False}]}
    if protocol == "earthquake":
        ph = phase if phase in PHASES else "post_shaking"
        return {**base, "goal": "hold" if ph == "active_shaking" else "exit", "phase": ph, "blocked": elev, "priority": deep, "caution": wide,
                "advisory": ("Earthquake — during shaking: drop, cover and hold on next to load-bearing walls. Do not move across the building."
                             if ph == "active_shaking" else
                             "Earthquake: no elevators (aftershocks). Keep away from glass and wide spans. Expect jammed doors in inner rooms."),
                "reasons": {**{str(s): "Shaft alignment hazard during aftershocks" for s in elev},
                            **{str(s): "Wide span / glass — enter with caution" for s in wide}},
                "checklist": [
                    {"id": "kitchen_shutoff", "text": f"Shut off {nm(kitchen) or 'kitchen'} power and water / heat lines (prevent post-quake fire)",
                     "mandatory": True, "warning": f"Unverified prevention task: {nm(kitchen) or 'Kitchen'} utility shutoff"},
                    {"id": "jammed_doors", "text": f"Check inner rooms for jammed door frames ({nm(deep)})", "mandatory": False}]}
    if protocol == "shelter":
        shel = _shelters(m, elev); exp = _exposed(m, shel, elev)
        return {**base, "goal": "shelter", "blocked": elev, "priority": exp, "caution": exp, "exposed": exp, "shelter_targets": shel,
                "advisory": f"Air alert: move away from glass and the perimeter into interior shelter rooms ({nm(shel)}). Elevators prohibited.",
                "reasons": {**{str(s): "Elevators prohibited — power-loss entrapment risk" for s in elev},
                            **{str(s): "Exterior glass / wide-span perimeter — move inward" for s in exp},
                            **{str(s): "Designated interior shelter (simulated topology)" for s in shel}},
                "checklist": [
                    {"id": "move_inward", "text": f"Move people from the perimeter into {nm(shel)}", "mandatory": False},
                    {"id": "shelter_headcount", "text": "Report who is in each shelter room by radio", "mandatory": False}]}
    return {**base, "goal": "inspect", "blocked": [], "priority": sorted(set(elev + dark)), "caution": [],
            "advisory": "Power blackout: elevators may hold trapped passengers; windowless rooms are pitch dark. Use torches.",
            "reasons": {**{str(s): "Priority 1: check elevator cabs for passengers trapped by the power cut" for s in elev},
                        **{str(s): "Windowless soundproof room — pitch-dark disorientation trap" for s in dark}},
            "checklist": [
                {"id": "elevator_cabs", "text": f"Priority 1: check {nm(elev) or 'elevator'} cabs for passengers trapped by the power cut", "mandatory": False},
                {"id": "dark_pods", "text": f"Check windowless soundproof rooms ({nm(dark) or 'none listed'})", "mandatory": False}]}


class Protocols:
    def __init__(self, svc):
        self.svc = svc
        self.by_session: dict[str, dict] = {}

    def get(self, s) -> dict | None:
        st = self.by_session.get(s.uuid)
        if st is None and s.manifest["site_id"] in DEFAULT_FOR:
            st = self.by_session[s.uuid] = {"protocol": DEFAULT_FOR[s.manifest["site_id"]], "phase": None, "done": set()}
        return st

    # restore (no journal write) — used when chDB field reports are replayed after a restart
    def restore_set(self, s, protocol, phase=None):
        self.by_session[s.uuid] = {"protocol": None if protocol in (None, "none") else protocol, "phase": phase, "done": set()}

    def restore_check(self, s, item, done):
        st = self.get(s)
        if st is not None:
            (st["done"].add if done else st["done"].discard)(item)

    def set(self, s, protocol: str, phase: str | None = None) -> dict | None:
        from .service import ApiError
        if protocol not in MODES:
            raise ApiError(422, "protocol must be none|fire|earthquake|shelter|blackout")
        if phase is not None and (protocol != "earthquake" or phase not in PHASES):
            raise ApiError(422, "phase applies to earthquake only: active_shaking|post_shaking")
        ph = (phase or "post_shaking") if protocol == "earthquake" else None
        with self.svc.lock:
            self.restore_set(s, protocol, ph)
            self.svc.bump_op(s)
        e = self.svc.field._log(s, "coordinator", "console", f"Protocol set: {LABEL[protocol]}" + (f" · {ph}" if ph else ""), "PROTOCOL_SET", "protocol",
                                {"protocol": None if protocol == "none" else protocol, "phase": ph}, "COORDINATOR")
        with self.svc.lock:
            self.svc.checkpoint(s, "protocol_set", f"Mode: {LABEL[protocol]}" + (f" · {ph.replace('_', ' ')}" if ph else ""), e["ts"])
        return self.view(s)

    def check(self, s, item: str, done: bool) -> dict:
        from .service import ApiError
        st = self.get(s)
        if st is None or st["protocol"] is None:
            raise ApiError(409, "no protocol active")
        ids = {c["id"] for c in resolve(s.manifest, st["protocol"], st.get("phase"))["checklist"]}
        if item not in ids:
            raise ApiError(422, "unknown checklist item")
        with self.svc.lock:
            (st["done"].add if done else st["done"].discard)(item)
            self.svc.bump_op(s)
        e = self.svc.field._log(s, "coordinator", "console", f"{'Done' if done else 'Reopened'}: {item}", "PREVENTION_CHECK", "protocol",
                                {"item": item, "done": bool(done)}, "COORDINATOR")
        with self.svc.lock:
            self.svc.checkpoint(s, "prevention_check", f"{'Done' if done else 'Reopened'}: {item}", e["ts"])
        return self.view(s)

    def mode(self, s) -> tuple[str, str | None]:
        st = self.get(s)
        if st is None or st["protocol"] is None:
            return "none", None
        return st["protocol"], st.get("phase")

    def view(self, s) -> dict | None:
        st = self.get(s)
        if st is None or st["protocol"] is None:
            return None
        r = resolve(s.manifest, st["protocol"], st.get("phase"))
        return {"protocol": st["protocol"], "label": LABEL[st["protocol"]], "phase": r["phase"], "goal": r["goal"],
                "blocked": r["blocked"], "priority": r["priority"], "caution": r["caution"], "exposed": r["exposed"],
                "shelter_targets": r["shelter_targets"], "provenance": "SIMULATED_TOPOLOGY",
                "advisory": r["advisory"], "reasons": r["reasons"],
                "checklist": [{**c, "done": c["id"] in st["done"]} for c in r["checklist"]]}

    def unverified(self, s) -> list[dict]:
        v = self.view(s)
        return [] if v is None else [{"id": c["id"], "name": c["warning"]} for c in v["checklist"] if c["mandatory"] and not c["done"]]

    def overlay(self, s, codes: list[int]) -> list[int]:
        """Protocol-blocked rooms become code 4 for routing and the signed broadcast; a person inside (6) is never hidden."""
        v = self.view(s)
        if v is None:
            return codes
        return [4 if (i in v["blocked"] and c != 6) else c for i, c in enumerate(codes)]
