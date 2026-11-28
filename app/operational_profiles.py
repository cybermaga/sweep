"""v10 · explicit operational profiles and the policy / route evaluator built on them.

Three truth layers stay separate:
  geometry      — the manifest (rooms, floors, rects); never changed by a report.
  topology      — operational_profiles/<site_id>.json: explicit doors / exits / stairs / targets with provenance.
  observations  — the session's committed facts (inspection axis + independent smoke / door facts).
A mode changes policy; it never invents a hazard, an occupant or a shelter. Every path computed from a DEMO_ASSUMPTION
profile is labelled simulated. No room-name regex, rectangle adjacency or slot zero is used here.
"""
from __future__ import annotations

import hashlib
import heapq
import json
import math
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROFILE_DIR = ROOT / "operational_profiles"
PROVENANCE = {"DEMO_ASSUMPTION", "VENUE_REVIEWED"}
ZONE_KINDS = {"room", "lift_lobby", "stair", "corridor", "plant"}
CONN_KINDS = {"door", "exit_door", "stair"}
MODES = ("none", "fire", "earthquake", "shelter", "blackout")
PHASES = ("active_shaking", "post_shaking")
CAUTION_COST = 40.0

# The versioned policy table. Its canonical hash is bound into every signed context envelope.
POLICY = {
    "policy_version": "sweep-policy-1",
    "none": {"goal": "inspect", "path": False, "exclude": [], "label": "Routine sweep"},
    "fire": {"goal": "exit", "path": True, "exclude": ["smoke", "door_locked"], "label": "Fire & smoke"},
    "earthquake.active_shaking": {"goal": "hold", "path": False, "exclude": [], "label": "Earthquake — active shaking"},
    "earthquake.post_shaking": {"goal": "exit", "path": True, "exclude": ["smoke", "door_locked"], "caution": "earthquake.caution",
                                "label": "Earthquake — post-shaking"},
    "shelter": {"goal": "shelter", "path": True, "exclude": ["smoke", "door_locked"], "caution": "shelter.exposed",
                "threat_profile": "blast_air_attack", "label": "Air alert / shelter"},
    "blackout": {"goal": "inspect", "path": False, "exclude": [], "priority": "blackout.priority", "label": "Blackout"},
}


def canonical(obj) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


POLICY_SHA256 = hashlib.sha256(canonical(POLICY)).hexdigest()


class ProfileError(ValueError):
    pass


def _req(cond, msg):
    if not cond:
        raise ProfileError(msg)


def validate_profile(p: dict, manifest: dict, manifest_sha: str) -> dict:
    """Strict structural validation + binding to the full original manifest hash."""
    _req(isinstance(p, dict) and p.get("type") == "SWEEP_OPERATIONAL_PROFILE" and p.get("schema_version") == 1, "not a v1 operational profile")
    _req(p.get("site_id") == manifest["site_id"], "profile site_id does not match the manifest")
    _req(p.get("manifest_sha256") == manifest_sha, "profile is bound to a different manifest hash")
    _req(p.get("provenance") in PROVENANCE, "profile provenance must be DEMO_ASSUMPTION or VENUE_REVIEWED")
    if p["provenance"] == "VENUE_REVIEWED":
        rv = p.get("review") or {}
        _req(rv.get("status") == "REVIEWED" and rv.get("reviewed_by") and rv.get("evidence"), "VENUE_REVIEWED requires review evidence")
    n = len(manifest["zones"])
    floors = {f["id"] for f in manifest["floors"]}
    for k, v in (p.get("zone_kinds") or {}).items():
        _req(k.isdigit() and int(k) < n and v in ZONE_KINDS, f"bad zone kind {k}:{v}")
    exits = {x["id"]: x for x in p.get("exits", [])}
    for x in exits.values():
        _req(x.get("floor") in floors and isinstance(x.get("at"), list) and len(x["at"]) == 2, f"bad exit {x.get('id')}")
        _req(x.get("provenance") in PROVENANCE, f"exit {x['id']} needs provenance")
    ids = set()
    for c in p.get("connectors", []):
        _req(c.get("kind") in CONN_KINDS and c.get("id") not in ids, f"bad connector {c.get('id')}")
        ids.add(c["id"])
        _req(isinstance(c.get("a"), int) and 0 <= c["a"] < n, f"connector {c['id']} side a")
        if c["kind"] == "exit_door":
            _req(c.get("b") in exits, f"connector {c['id']} must lead to a declared exit")
        else:
            _req(isinstance(c.get("b"), int) and 0 <= c["b"] < n and c["b"] != c["a"], f"connector {c['id']} side b")
        _req(c.get("provenance") in PROVENANCE, f"connector {c['id']} needs provenance")
    for sect, key in (("shelter", "designated"), ("shelter", "exposed"), ("earthquake", "caution"), ("blackout", "priority")):
        for t in (p.get(sect) or {}).get(key, []):
            _req(isinstance(t.get("slot"), int) and 0 <= t["slot"] < n and t.get("provenance") in PROVENANCE, f"bad {sect}.{key} entry")
    fr = (p.get("freshness") or {}).get("route_max_observation_age_s")
    _req(fr is None or (isinstance(fr, int) and fr > 0), "freshness threshold must be a positive integer or absent")
    return p


@lru_cache(maxsize=32)
def _load_raw(site_id: str) -> tuple[bytes | None, str | None]:
    f = PROFILE_DIR / f"{site_id}.json"
    if not f.is_file():
        return None, None
    b = f.read_bytes()
    return b, hashlib.sha256(b).hexdigest()          # SHA-256 of the exact file bytes the phone precaches (no cross-language JSON ambiguity)


def load_for(manifest: dict, manifest_sha: str) -> dict | None:
    """Profile for this exact manifest, or None (imported / changed plans have no operational topology)."""
    raw, sha = _load_raw(manifest["site_id"])
    if raw is None:
        return None
    p = json.loads(raw)
    if p.get("manifest_sha256") != manifest_sha:
        return None
    validate_profile(p, manifest, manifest_sha)
    p["_sha256"] = sha
    return p


def slots(p: dict | None, sect: str, key: str) -> list[int]:
    return [t["slot"] for t in ((p or {}).get(sect) or {}).get(key, [])]


def policy_key(mode: str, phase: str | None) -> str:
    if mode == "earthquake":
        return f"earthquake.{phase if phase in PHASES else 'post_shaking'}"
    return mode if mode in POLICY else "none"


def _center(z):
    x, y, w, d = z["rect"]
    return [x + w / 2, y + d / 2]


def _excluded(facts: dict, slot: int, rules: list[str]) -> list[str]:
    f = facts.get(slot) or {}
    out = []
    if "smoke" in rules and f.get("smoke"):
        out.append("smoke")
    if "door_locked" in rules and f.get("door") == "LOCKED":
        out.append("door_locked")
    return out


def _dijkstra(manifest, prof, facts, start: int, goal_slots: set[int] | None, rules, caution: set[int]):
    """Shortest path over explicit connector waypoints. Nodes are connectors; moving between two connectors of the same
    room costs their straight-line distance inside that room (rooms are rectangles, so the segment stays inside)."""
    zones = manifest["zones"]
    conns = prof["connectors"]
    by_zone: dict[int, list[int]] = {}
    for i, c in enumerate(conns):
        by_zone.setdefault(c["a"], []).append(i)
        if isinstance(c["b"], int):
            by_zone.setdefault(c["b"], []).append(i)

    def pt(i, zone):
        c = conns[i]
        if c["kind"] == "stair" and zone == c["b"]:
            return c["at_b"]
        return c["at"]

    def passable(zone):
        return zone == start or not _excluded(facts, zone, rules)

    def other(i, zone):
        c = conns[i]
        return c["b"] if c["a"] == zone else c["a"]

    def cost(zone, a, b):
        d = math.dist(a, b)
        return d * (1 + CAUTION_COST / 10) if zone in caution and zone != start else d

    sc = _center(zones[start])
    dist, prev, pq = {}, {}, []
    for i in by_zone.get(start, []):
        key = (i, start)
        d = cost(start, sc, pt(i, start))
        if d < dist.get(key, 1e18):
            dist[key] = d; prev[key] = None; heapq.heappush(pq, (d, i, start))
    best = None
    while pq:
        d, i, zone = heapq.heappop(pq)
        if d > dist.get((i, zone), 1e18):
            continue
        c = conns[i]
        nxt = other(i, zone)
        if goal_slots is None and c["kind"] == "exit_door" and zone == c["a"]:
            best = (d, i, zone, c["b"]); break
        if not isinstance(nxt, int) or not passable(nxt) or nxt == zone:
            continue
        if goal_slots is not None and nxt in goal_slots:
            d2 = d + math.dist(pt(i, nxt), _center(zones[nxt]))
            best = (d2, i, zone, nxt); break
        for j in by_zone.get(nxt, []):
            if j == i:
                continue
            nd = d + cost(nxt, pt(i, nxt), pt(j, nxt))
            if nd < dist.get((j, nxt), 1e18):
                dist[(j, nxt)] = nd; prev[(j, nxt)] = (i, zone); heapq.heappush(pq, (nd, j, nxt))
    if best is None:
        return None
    d, i, zone, end = best
    chain = []
    key = (i, zone)
    while key is not None:
        chain.append(key); key = prev.get(key)
    chain.reverse()
    pts = [[*sc, zones[start]["floor"]]]
    zs, cids = [start], []
    for ci, z in chain:
        c = conns[ci]
        pts.append([*pt(ci, z), zones[z]["floor"]])
        cids.append(c["id"])
        nz = other(ci, z)
        if c["kind"] == "stair":
            pts.append([*pt(ci, nz), zones[nz]["floor"]])
        if isinstance(nz, int) and nz not in zs:
            zs.append(nz)
    if isinstance(end, int):
        pts.append([*_center(zones[end]), zones[end]["floor"]])
    return {"waypoints": pts, "zones": zs, "connectors": cids, "end": end, "length": round(d, 2)}


def evaluate(manifest: dict, prof: dict | None, state: dict, facts: dict, mode: str, phase: str | None,
             ages: dict | None = None, now: float | None = None) -> dict:
    """Route / target / priority result for every room under the current mode. Pure function of one committed snapshot."""
    key = policy_key(mode, phase)
    pol = POLICY[key]
    n = len(manifest["zones"])
    base = {"mode": mode, "phase": phase if mode == "earthquake" else None, "policy": key, "goal": pol["goal"],
            "policy_version": POLICY["policy_version"], "policy_sha256": POLICY_SHA256, "label": pol["label"]}
    if prof is None:
        return {**base, "provenance": "NO_TOPOLOGY", "profile_sha256": None, "targets": [], "candidates": [], "exposed": [],
                "priority": [], "by_source": {str(i): {"status": "UNAVAILABLE", "reason": "no operational topology for this plan"} for i in range(n)},
                "summary": "No operational topology for this plan: paths and targets unavailable"}
    prov = prof["provenance"]
    common = {**base, "provenance": prov, "profile_sha256": prof["_sha256"], "profile_version": prof["profile_version"],
              "review": prof["review"]["status"], "exits": prof["exits"], "freshness_s": (prof.get("freshness") or {}).get("route_max_observation_age_s")}
    rules = pol["exclude"]
    restricted = {i: _excluded(facts, i, ["smoke", "door_locked"]) for i in range(n)}
    restricted = {i: r for i, r in restricted.items() if r}
    exposed = slots(prof, "shelter", "exposed") if mode == "shelter" else []
    caution = set(slots(prof, *pol["caution"].split("."))) if pol.get("caution") else set()
    designated = slots(prof, "shelter", "designated") if mode == "shelter" else []
    targets = [t for t in designated if not _excluded(facts, t, rules)]
    blocked_targets = [t for t in designated if t not in targets]
    priority = []
    if pol.get("priority"):
        priority = slots(prof, *pol["priority"].split("."))
        priority += [i for i in range(n) if (facts.get(i) or {}).get("door") == "LOCKED" and i not in priority
                     and any(c.get("powered") and i in (c["a"], c["b"]) for c in prof["connectors"])]
    if mode == "none":
        priority = [i for i in range(n) if state[i]["inspection_status"] in ("NO_REPORT", "UNCONFIRMED")]
    by_source: dict[str, dict] = {}
    for i in range(n):
        if pol["goal"] == "hold":
            by_source[str(i)] = {"status": "HOLD", "reason": "Active shaking: movement guidance suppressed (drop, cover, hold on)"}
            continue
        if not pol["path"]:
            by_source[str(i)] = {"status": "NOT_APPLICABLE", "reason": "This mode sets inspection priorities, not movement paths"}
            continue
        if mode == "shelter":
            if i in targets:
                by_source[str(i)] = {"status": "AT_TARGET", "reason": "Simulated designated shelter target", "end": i}
                continue
            if not targets:
                by_source[str(i)] = {"status": "UNAVAILABLE", "reason": "No eligible designated shelter target in this profile"
                                     + (f" (blocked: {', '.join(manifest['zones'][t]['name'] for t in blocked_targets)})" if blocked_targets else "")}
                continue
            r = _dijkstra(manifest, prof, facts, i, set(targets), rules, caution)
        else:
            r = _dijkstra(manifest, prof, facts, i, None, rules, caution)
        if r is None:
            why = sorted({f"{manifest['zones'][z]['name']}: {' + '.join(v).replace('_', ' ')}" for z, v in restricted.items() if z != i})
            by_source[str(i)] = {"status": "UNAVAILABLE", "reason": "No path in the simulated topology avoids " + ("; ".join(why) if why else "the excluded connectors")}
            continue
        unchecked = [z for z in r["zones"][1:] if state[z]["inspection_status"] in ("NO_REPORT", "UNCONFIRMED")]
        status = "CONDITIONAL_PATH" if unchecked else "SIMULATED_PATH"
        stale = []
        fr = common["freshness_s"]
        if fr and ages is not None:
            stale = [z for z in r["zones"] if z in ages and ages[z] is not None and ages[z] > fr]
        if stale:
            status = "STALE_CONTEXT"
        by_source[str(i)] = {"status": status, **r, "unchecked": unchecked, "stale": stale,
                             "reason": ("Simulated path through rooms without a current clear report: " + ", ".join(manifest['zones'][z]['name'] for z in unchecked))
                             if unchecked else "Simulated path through reported rooms"}
    return {**common, "targets": targets, "blocked_targets": blocked_targets, "candidates": [], "exposed": exposed,
            "caution": sorted(caution), "priority": priority, "restricted": {str(k): v for k, v in restricted.items()}, "by_source": by_source}


def invalidations(manifest: dict, before: dict, after: dict, facts: dict) -> list[dict]:
    """Which previously available paths are no longer valid, and the concrete reason (zone + fact)."""
    out = []
    for k, b in before.get("by_source", {}).items():
        a = after.get("by_source", {}).get(k, {})
        if b.get("status") in ("SIMULATED_PATH", "CONDITIONAL_PATH", "STALE_CONTEXT") and (a.get("zones") != b.get("zones")):
            hit = [z for z in b.get("zones", [])[1:] if _excluded(facts, z, ["smoke", "door_locked"])]
            if not hit and before.get("mode") == after.get("mode"):
                continue
            out.append({"source": int(k), "before": b.get("connectors"), "after_status": a.get("status"), "after": a.get("connectors"),
                        "because": [{"slot": z, "name": manifest["zones"][z]["name"], "facts": _excluded(facts, z, ['smoke', 'door_locked'])} for z in hit],
                        "mode_changed": before.get("mode") != after.get("mode") or before.get("phase") != after.get("phase")})
    return out
