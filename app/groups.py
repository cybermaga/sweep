"""Rehearsal abstraction: the 39 KALLE source spaces -> 16 logical transfer zones (for the compact 0x05 frame, which carries at most 16 zones).

This is NOT permission to merge rooms: the canonical state stays 39 individual rooms (reports, evidence, review). The 16-group value is a
CONSERVATIVE PROJECTION derived from one immutable committed revision:
  person anywhere in the group        -> code 6  (person somewhere in this sector; never "all rooms occupied")
  any member needs recheck / has a locked-door or smoke report / a stale clear -> code 3  (recheck; a single locked member never becomes a group-wide LOCKED)
  every member has a fresh accepted clear and nothing else        -> code 1  (REPORTED_CLEAR)
  otherwise (unknown / partly checked)                            -> code 0  (NO_REPORT)
Code 6 and code 3 lose the independent person / smoke / door facts, the member identity and the exact room: the UI says so.
Groups are named by location/function only as far as the photographed CODE plan supports; restrooms are assigned by proximity and flagged for review."""
from __future__ import annotations

import hashlib
import json

GROUP_SITE = "kalle-code-1og-groups-16"
SOURCE_SITE = "kalle-code-1og-full"
MAPPING_VERSION = 1

# (group id, short name, member source-space ids, human-review note)
GROUPS = [
    ("g01_oxygen", "Oxygen Terrace", ["oxygen_terrace"], "exterior terrace named on the plan"),
    ("g02_cantina_houston", "Cantina & Houston", ["cantina_kitchen", "houston_a14"], "west side, adjacent on the plan"),
    ("g03_dark_matter_block", "Dark Matter · B.15 · B.16", ["dark_matter_b14", "cape_canaveral_b15", "otter_space_b16"], "three distinct rooms drawn together; never synonyms"),
    ("g04_cosmos_hydrogen", "COSMOS & Hydrogen", ["cosmos_community_space", "hydrogen"], "COSMOS open space and the adjacent Hydrogen box; distinct rooms"),
    ("g05_alexandria_row", "Alexandria row", ["alexandria_library", "mf_room_b10", "hans_zimmer_b12", "the_middle"], "library strip with MF Room, Han's Zimmer, The Middle; distinct rooms"),
    ("g06_tet_ris", "Tet Ris", ["tet_ris_a11_a12"], "large south-west room"),
    ("g07_b2_b7_row", "B.2–B.7 small rooms", ["w_room_b7", "b_after_b6", "b_present_b5", "b4", "peace_b3", "aang_b2"], "partly illegible labels in the photo: review"),
    ("g08_muted_makers", "Muted · Makers · South restrooms", ["muted_a6", "makers_space_a5", "restrooms_south"], "south edge; restrooms assigned by proximity (review)"),
    ("g09_hive", "HIVE", ["hive_project_space_a3"], "south-east corner room"),
    ("g10_jungle", "Jungle", ["jungle_a2"], "east side"),
    ("g11_babylon", "Babylon", ["babylon_a1"], "east side"),
    ("g12_garden", "Garden Main Entrance", ["garden_main_entrance"], "east side; lift lobby on the plan"),
    ("g13_b17_b19", "B17–B19 · North restrooms", ["b17", "b18", "b19", "restrooms_north"], "along the central void; north restrooms by proximity (review)"),
    ("g14_b20_b23", "B20–B23", ["b20_silent_runner", "b21", "pluto_family_room_b23", "artemis_service_desk_b22"], "east of the central void"),
    ("g15_a22_a23", "A22 · A23", ["a22_mrei", "a23_cemetary"], "north-east block"),
    ("g16_a24_a26", "A24 · A25 · A26", ["a24_pandora", "a25_mrei", "a26"], "north-east / east block"),
]


def mapping_doc() -> dict:
    return {"type": "SWEEP_GROUP_MAPPING", "version": MAPPING_VERSION, "source_site": SOURCE_SITE, "group_site": GROUP_SITE,
            "status": "REHEARSAL_ABSTRACTION · NOT_REVIEWED",
            "groups": [{"index": i, "id": gid, "name": nm, "members": mem, "review": note} for i, (gid, nm, mem, note) in enumerate(GROUPS)]}


def canonical(obj) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def mapping_sha256() -> str:
    return hashlib.sha256(canonical(mapping_doc())).hexdigest()


def validate(source_ids: list[str]) -> None:
    """Total and disjoint: every source space is in exactly one of exactly 16 groups; nothing omitted, invented or duplicated."""
    if len(GROUPS) != 16 or len({g[0] for g in GROUPS}) != 16:
        raise ValueError("exactly 16 unique groups required")
    seen: dict[str, str] = {}
    for gid, _n, mem, _r in GROUPS:
        if not mem:
            raise ValueError(f"group {gid} is empty")
        for sid in mem:
            if sid in seen:
                raise ValueError(f"{sid} is in both {seen[sid]} and {gid}")
            seen[sid] = gid
    missing, extra = set(source_ids) - set(seen), set(seen) - set(source_ids)
    if missing or extra:
        raise ValueError(f"mapping not total: missing {sorted(missing)} unknown {sorted(extra)}")


def group_of(source_id: str) -> int:
    for i, (_g, _n, mem, _r) in enumerate(GROUPS):
        if source_id in mem:
            return i
    raise KeyError(source_id)


def project(manifest: dict, state: dict, facts: dict, ages: dict, max_age_s: float = 900.0) -> list[dict]:
    """state[slot] = {inspection_status, door_access}; facts[slot] = {smoke, door}; ages[slot] = seconds since the observation (or absent).
    Returns one dict per group with the compact code and everything the coordinator needs to see what the code loses."""
    by_id = {z["id"]: z["slot"] for z in manifest["zones"]}
    out = []
    for i, (gid, name, members, _note) in enumerate(GROUPS):
        rows = []
        for sid in members:
            s = by_id[sid]; st = state[s]; f = facts.get(s) or {}
            age = ages.get(s)
            rows.append({"slot": s, "id": sid, "name": manifest["zones"][s]["name"], "inspection": st["inspection_status"], "smoke": bool(f.get("smoke")),
                         "locked": f.get("door") == "LOCKED" or st["door_access"] == "LOCKED", "age_s": None if age is None else int(age),
                         "stale": age is not None and age > max_age_s})
        person = [r for r in rows if r["inspection"] == "PERSON_INSIDE"]
        fresh_clear = [r for r in rows if r["inspection"] == "REPORTED_CLEAR" and not r["smoke"] and not r["locked"] and not r["stale"]]
        recheck = [r for r in rows if r["inspection"] == "UNCONFIRMED" or r["smoke"] or r["locked"] or (r["inspection"] == "REPORTED_CLEAR" and r["stale"])]
        if person:
            code, why = 6, "person reported in at least one member"
        elif recheck:
            code, why = 3, "a member needs recheck (locked door, smoke, unconfirmed or stale clear)"
        elif len(fresh_clear) == len(rows):
            code, why = 1, "every member has a fresh accepted clear"
        else:
            code, why = 0, "not every member has been checked"
        facts_present = {"person": bool(person), "smoke": any(r["smoke"] for r in rows), "locked": any(r["locked"] for r in rows), "recheck": bool(recheck)}
        loses = sum(facts_present.values()) > 1 or (code in (3, 6) and any(facts_present.values()))
        out.append({"index": i, "id": gid, "name": name, "code": code, "why": why, "checked": len(fresh_clear), "members": len(rows), "rows": rows,
                    "facts": facts_present, "compact_loses_detail": bool(loses)})
    return out


_GM = None


def group_manifest():
    """(validated 16-group manifest, its SHA-256, its uint16 site hash, profile dict). Distinct canonical venue with its own hashes."""
    global _GM
    if _GM is None:
        from pathlib import Path
        from .manifest import validate, fingerprint
        root = Path(__file__).resolve().parent.parent
        m = validate(json.loads((root / "manifests" / f"{GROUP_SITE}.json").read_text(encoding="utf-8")))
        sha, site = fingerprint(m)
        _GM = (m, sha, site, json.loads((root / "operational_profiles" / f"{GROUP_SITE}.json").read_text(encoding="utf-8")))
    return _GM
