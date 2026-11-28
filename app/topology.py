"""Topological risk diffusion over the venue plan.

Adjacency comes only from the manifest: zones on the same floor whose rects touch or are separated by
at most GAP plan units along one axis (with overlapping extent on the other axis) are neighbours; floors
are linked through one stair node per floor. A connection is OPEN unless either side's door is LOCKED.

clearance_stability (REPORTED_CLEAR zones only): 1.0 when no open neighbour is unreported, falling
linearly to FLOOR (0.81) when every neighbour is open and NO_REPORT — an open contour means anybody
could have walked in from an unchecked room.

next_optimal_slot: the unreported, not-locked zone that maximises own weight (1) + the number of
REPORTED_CLEAR zones it would seal (open neighbours). Ties → more sealed zones on the same floor, then lower slot. A BFS route from the floor's
stair node is returned for drawing.
"""
from __future__ import annotations

import re
from collections import deque

GAP = 1.0
FLOOR = 0.81
STAIR_RE = re.compile(r"stair|lobby|corridor|loading|gate|door|entrance|hall", re.I)


def _touch(a, b) -> bool:
    ax, az, aw, ad = a; bx, bz, bw, bd = b
    gx = max(bx - (ax + aw), ax - (bx + bw))          # gap along x (negative = overlap)
    gz = max(bz - (az + ad), az - (bz + bd))
    ox, oz = -gx, -gz                                   # overlap lengths
    return (0 <= gx <= GAP and oz > 0) or (0 <= gz <= GAP and ox > 0) or (gx < 0 and gz < 0)


def stair_nodes(manifest: dict) -> dict[str, int]:
    out = {}
    for f in manifest["floors"]:
        zs = [z for z in manifest["zones"] if z["floor"] == f["id"]]
        if not zs:
            continue
        named = [z for z in zs if STAIR_RE.search(z["name"] + " " + " ".join(z["aliases"]))]
        pick = named[0] if named else min(zs, key=lambda z: (z["rect"][0] + z["rect"][1], z["slot"]))
        out[f["id"]] = pick["slot"]
    return out


def adjacency(manifest: dict) -> dict[int, set[int]]:
    zones = manifest["zones"]
    adj = {z["slot"]: set() for z in zones}
    for i, a in enumerate(zones):
        for b in zones[i + 1:]:
            if a["floor"] == b["floor"] and _touch(a["rect"], b["rect"]):
                adj[a["slot"]].add(b["slot"]); adj[b["slot"]].add(a["slot"])
    floors = sorted(manifest["floors"], key=lambda f: f["level"])
    st = stair_nodes(manifest)
    for lo, hi in zip(floors, floors[1:]):
        if lo["id"] in st and hi["id"] in st:
            a, b = st[lo["id"]], st[hi["id"]]
            adj[a].add(b); adj[b].add(a)
    return adj


def _open(state, a, b) -> bool:
    return state[a]["door_access"] != "LOCKED" and state[b]["door_access"] != "LOCKED"


def compute(manifest: dict, state: dict) -> dict:
    adj = adjacency(manifest)
    stability, diffusion = {}, []
    for slot, ax in state.items():
        if ax["inspection_status"] != "REPORTED_CLEAR":
            continue
        nb = adj[slot]
        exposed = [n for n in nb if _open(state, slot, n) and state[n]["inspection_status"] == "NO_REPORT"]
        frac = (len(exposed) / len(nb)) if nb else 0.0
        stability[slot] = round(1.0 - (1.0 - FLOOR) * frac, 4)
        diffusion += [{"from": n, "to": slot} for n in sorted(exposed)]
    floor_of = {z["slot"]: z["floor"] for z in manifest["zones"]}
    best, best_score, best_key = None, -1.0, None
    for slot, ax in sorted(state.items()):
        if ax["inspection_status"] != "NO_REPORT" or ax["door_access"] == "LOCKED":
            continue
        sealed = [n for n in adj[slot] if _open(state, slot, n) and state[n]["inspection_status"] == "REPORTED_CLEAR"]
        score = 1.0 + len(sealed)
        same_floor = sum(1 for n in sealed if floor_of[n] == floor_of[slot])   # tie-break: seal through a wall, not a stair
        key = (score, same_floor, -slot)
        if best_key is None or key > best_key:
            best, best_score, best_key = slot, score, key
    route = []
    if best is not None:
        floor = next(z["floor"] for z in manifest["zones"] if z["slot"] == best)
        start = stair_nodes(manifest).get(floor, best)
        route = _bfs(adj, start, best) or [best]
    return {"adjacency": {str(k): sorted(v) for k, v in adj.items()},
            "clearance_stability": {str(k): v for k, v in stability.items()},
            "diffusion": diffusion, "next_optimal_slot": best,
            "next_score": best_score if best is not None else None, "route": route,
            "stair_nodes": stair_nodes(manifest), "floor": FLOOR}


def _bfs(adj, a, b):
    prev, q = {a: None}, deque([a])
    while q:
        u = q.popleft()
        if u == b:
            path = []
            while u is not None:
                path.append(u); u = prev[u]
            return path[::-1]
        for v in sorted(adj[u]):
            if v not in prev:
                prev[v] = u; q.append(v)
    return None


# ---------------------------------------------------------------- Round 11 · escape routing + CRDT map merge
EXIT_RE = re.compile(r"lobby|entrance|loading|gate|assembly|exit", re.I)
DESIGNATED_EXITS = {"delta-campus-12": [2, 3]}          # Elevator Lobby, The Assembly
BLOCKED_CODE = 4                                         # UNCONFIRMED · LOCKED = blocked / impassable (smoke, fire, locked)
CRDT_RANK = {0: 0, 1: 1, 2: 1, 3: 2, 5: 2, 4: 3, 6: 4}


def exit_slots(manifest: dict) -> list[int]:
    if manifest["site_id"] in DESIGNATED_EXITS:
        return list(DESIGNATED_EXITS[manifest["site_id"]])
    hits = [z["slot"] for z in sorted(manifest["zones"], key=lambda z: z["slot"])
            if EXIT_RE.search(z["name"] + " " + " ".join(z["aliases"]))]
    return hits or [0]


def safe_escape_route(manifest: dict, codes: list[int], start: int) -> list[int]:
    """Shortest path (BFS, neighbours in ascending slot order) from start to the nearest exit; no traversed or exit
    slot may be BLOCKED (code 4). The start room itself is allowed (the occupant is already there). [] = no safe route."""
    adj = adjacency(manifest)
    exits = set(exit_slots(manifest))
    if start not in adj:
        return []
    prev, q = {start: None}, deque([start])
    while q:
        u = q.popleft()
        if u in exits and (u == start and codes[u] != BLOCKED_CODE or u != start):
            path = []
            while u is not None:
                path.append(u); u = prev[u]
            return path[::-1]
        for v in sorted(adj[u]):
            if v not in prev and codes[v] != BLOCKED_CODE:
                prev[v] = u; q.append(v)
    return []


def crdt_merge_codes(a: list[int], b: list[int]) -> list[int]:
    """Join of two partial maps: per slot the higher safety rank wins (person > blocked > unconfirmed > clear > none);
    equal rank -> higher code (more information). Commutative, associative, idempotent."""
    if len(a) != len(b):
        raise ValueError("maps of different venues cannot be merged")
    return [max(x, y, key=lambda c: (CRDT_RANK[c], c)) for x, y in zip(a, b)]


# ---------------------------------------------------------------- v9 · deterministic route evaluator
CAUTION_COST = 100


def _passable(state: dict, hazards: dict, blocked: set, slot: int) -> bool:
    ax = state[slot]
    return ax["door_access"] != "LOCKED" and hazards.get(slot) != "SMOKE" and slot not in blocked


def _dijkstra(adj, start, targets, ok, caution):
    """Cheapest path start -> any target; each hop costs 1, entering a caution room costs +CAUTION_COST.
    The start room is always allowed (people are already there); every other room must be passable."""
    import heapq
    if start not in adj:
        return []
    dist, prev, heap = {start: 0}, {start: None}, [(0, start)]
    while heap:
        d, u = heapq.heappop(heap)
        if d > dist.get(u, 1e18):
            continue
        if u in targets and (u != start or ok(u)):
            path = []
            while u is not None:
                path.append(u); u = prev[u]
            return path[::-1]
        for v in sorted(adj[u]):
            if not ok(v):
                continue
            nd = d + 1 + (CAUTION_COST if v in caution else 0)
            if nd < dist.get(v, 1e18):
                dist[v] = nd; prev[v] = u; heapq.heappush(heap, (nd, v))
    return []


def safe_shelter_route(manifest: dict, codes: list[int], shelter_slots: list[int], start: int) -> list[int]:
    """Shortest path from start into the nearest open shelter room (no traversed or target slot BLOCKED)."""
    adj = adjacency(manifest)
    ok = lambda s: codes[s] != BLOCKED_CODE                                            # noqa: E731
    return _dijkstra(adj, start, set(shelter_slots), ok, set())


def evaluate_routes(manifest: dict, state: dict, hazards: dict, view: dict | None, op_rev: int = 0) -> dict:
    mode = view["protocol"] if view else "none"
    phase = view.get("phase") if view else None
    goal = view.get("goal", "inspect") if view else "inspect"
    names = {z["slot"]: z["name"] for z in manifest["zones"]}
    blocked = set(view["blocked"]) if view else set()
    caution = set(view.get("caution", [])) if view else set()
    out = {"mode": mode, "phase": phase, "goal": goal, "provenance": "SIMULATED_TOPOLOGY", "operational_revision": op_rev,
           "routes": [], "primary": None, "targets": [], "disqualified": [], "hold": goal == "hold", "reason": None}
    if goal == "hold":
        out["reason"] = "Drop, cover and hold on — no movement across the building while shaking"
        return out
    if goal == "inspect":
        out["reason"] = "No evacuation routing in this mode: check rooms (priority first)"
        return out
    adj = adjacency(manifest)
    ok = lambda s: _passable(state, hazards, blocked, s)                               # noqa: E731
    if goal == "shelter":
        raw = list(view.get("shelter_targets", []))
        targets = [s for s in raw if ok(s)]
        out["disqualified"] = [s for s in raw if s not in targets]
        kind = "shelter"
    else:
        raw = exit_slots(manifest)
        targets = [s for s in raw if ok(s)]
        out["disqualified"] = [s for s in raw if s not in targets]
        kind = "exit"
    out["targets"] = targets
    tset = set(targets)
    for z in manifest["zones"]:
        s = z["slot"]
        if s in tset:
            continue
        path = _dijkstra(adj, s, tset, ok, caution) if tset else []
        if not path:
            why = ("every designated " + ("shelter room" if kind == "shelter" else "exit") + " is blocked (smoke, locked door or protocol)") if not tset \
                else "no passable connection from this room (smoke, locked doors or no stair connector)"
            out["routes"].append({"from_slot": s, "to_slot": None, "slots": [], "status": "unavailable", "kind": kind, "reason": why})
            continue
        crosses = [x for x in path[1:] if x in caution]
        out["routes"].append({"from_slot": s, "to_slot": path[-1], "slots": path, "status": "caution" if crosses else "available", "kind": kind,
                              "reason": ("via " + " → ".join(names[x] for x in path[1:])) + (f" (crosses caution: {', '.join(names[x] for x in crosses)})" if crosses else "")})
    # primary route: from a reported person, else from the first exposed / priority room that is not a target
    persons = [s for s, ax in sorted(state.items()) if ax["inspection_status"] == "PERSON_INSIDE"]
    seeds = persons + [s for s in (view.get("exposed") or view.get("priority") or [])] + [r["from_slot"] for r in out["routes"]]
    by_from = {r["from_slot"]: r for r in out["routes"]}
    for s in seeds:
        if s in by_from:
            out["primary"] = by_from[s]; break
    return out
