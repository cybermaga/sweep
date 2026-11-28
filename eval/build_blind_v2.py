"""Build the blind conversational holdout v2 (4 new venues, 60 radio messages) and freeze it.

Written 2026-11-25 BEFORE any engine was run on it; gold follows the labelling conventions of eval/holdout.jsonl
(clear -> REPORTED_CLEAR/UNKNOWN, locked/bolted/jammed/padlocked -> UNCONFIRMED/LOCKED, not-yet / negated /
narrowed -> UNCONFIRMED/UNKNOWN, door open + clear -> REPORTED_CLEAR/ACCESSIBLE, questions / guesses / intents /
unnamed all-clear -> NO_CHANGE, same-name-two-floors without qualifier and clear-after-locked -> NEEDS_REVIEW).
Neither app/lexicon.py nor the Qwen prompt were changed for this set. Re-running refuses to overwrite a frozen set.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app.manifest import validate  # noqa: E402

C, U, LK, A = "REPORTED_CLEAR", "UNCONFIRMED", "LOCKED", "ACCESSIBLE"
LABEL = "author-labelled synthetic · blind v2 (frozen before first run) · human review pending"


def venue(site_id, name, floors, zones):
    """zones: (floor, name, aliases, rect)"""
    m = {"schema_version": 1, "site_id": site_id, "name": name,
         "floors": [{"id": f, "name": n, "level": lv} for f, n, lv in floors],
         "zones": [{"slot": i, "id": f"z{i:02d}_" + "_".join(nm.lower().replace("-", " ").split())[:40], "floor": fl,
                    "name": nm, "aliases": al, "rect": r} for i, (fl, nm, al, r) in enumerate(zones)]}
    return validate(m)


def grid(i, cols=4, w=5, d=4):
    return [(i % cols) * (w + 1), (i // cols) * (d + 1), w, d]


HOSP = venue("eval-hospital-12", "St. Aurelia Hospital", [("G", "Ground", 0), ("B1", "Basement", -1), ("L2", "Level Two", 2)], [
    ("G", "Main Reception", ["front desk"], grid(0)), ("G", "Triage Bay", ["triage"], grid(1)),
    ("G", "East Washroom", [], grid(2)), ("G", "West Washroom", [], grid(3)), ("G", "Pharmacy Store", ["pharmacy"], grid(4)),
    ("B1", "Linen Room", ["laundry cage"], grid(0)), ("B1", "Mortuary", ["cold room"], grid(1)), ("B1", "Oxygen Plant", ["o2 plant"], grid(2)),
    ("L2", "East Washroom", [], grid(0)), ("L2", "West Washroom", [], grid(1)), ("L2", "Ward Six", ["ward 6"], grid(2)),
    ("L2", "Day Surgery", ["recovery lounge"], grid(3))])
FERRY = venue("eval-ferry-12", "MV Nordlys Cargo Ferry", [("M", "Main Deck", 1), ("C", "Car Deck", 0), ("E", "Engine Flat", -1)], [
    ("M", "Port Galley", [], grid(0)), ("M", "Starboard Galley", [], grid(1)), ("M", "Bridge", ["wheelhouse"], grid(2)),
    ("M", "Crew Mess", ["mess"], grid(3)), ("C", "Port Lane", ["lane one"], grid(0)), ("C", "Starboard Lane", ["lane four"], grid(1)),
    ("C", "Reefer Bay", ["reefer plugs"], grid(2)), ("C", "Bow Ramp Store", ["bow store"], grid(3)),
    ("E", "Engine Control Room", ["ecr"], grid(0)), ("E", "Port Shaft Tunnel", [], grid(1)), ("E", "Starboard Shaft Tunnel", [], grid(2)),
    ("E", "Steering Gear Room", ["steering flat"], grid(3))])
DC = venue("eval-datacenter-12", "Frankfurt DC-3", [("H", "Hall Floor", 0), ("B", "Basement", -1), ("R", "Roof", 1)], [
    ("H", "Data Hall A", ["hall a"], grid(0)), ("H", "Data Hall B", ["hall b"], grid(1)), ("H", "Meet-Me Room", ["mmr"], grid(2)),
    ("H", "NOC", ["network ops"], grid(3)), ("H", "Loading Dock", [], grid(4)), ("B", "North UPS Room", ["ups north"], grid(0)),
    ("B", "South UPS Room", ["ups south"], grid(1)), ("B", "Battery Room", ["battery string room"], grid(2)),
    ("R", "Chiller Plant", ["chillers"], grid(0)), ("R", "Cooling Tower Deck", ["tower deck"], grid(1)),
    ("B", "Fire Suppression Room", ["gas room"], grid(3)), ("B", "Fuel Tank Vault", ["day tank"], grid(4))])
METRO = venue("eval-metro-8", "Westpark Metro Depot", [("G", "Depot Floor", 0), ("P", "Pit Level", -1)], [
    ("G", "Stabling Road One", ["road one"], grid(0)), ("G", "Stabling Road Two", ["road two"], grid(1)),
    ("G", "Wash Plant", ["train wash"], grid(2)), ("G", "Sand Tower", [], grid(3)),
    ("P", "Inspection Pit North", ["north pit"], grid(0)), ("P", "Inspection Pit South", ["south pit"], grid(1)),
    ("G", "Traction Substation", ["tss"], grid(4)), ("G", "Crew Room", [], grid(5))])
VENUES = [HOSP, FERRY, DC, METRO]


def msg(text, outcome="ACCEPTED", changes=(), callsign=None):
    m = {"text": text, "gold": {"outcome": outcome, "phases": [{"changes": [{"slot": s, "after": [i, d]} for s, i, d in changes]}] if changes else []}}
    if callsign:
        m["callsign"] = callsign
    return m


N = lambda t: msg(t, "NO_CHANGE")          # noqa: E731
R = lambda t: msg(t, "NEEDS_REVIEW")       # noqa: E731
K = "UNKNOWN"
EPISODES = [
    # ---------------- hospital (13 messages)
    ("B01", HOSP, ["slang-locked", "floor-qualifier", "ellipsis"], [msg("Ground floor west washroom's bolted shut, east side's clear.", changes=[(3, U, LK), (2, C, K)])]),
    ("B02", HOSP, ["same-name-two-floors", "slang-locked"], [R("West washroom's bolted shut, east side's clear.")]),
    ("B03", HOSP, ["two-message-correction", "slang-locked"], [msg("Level two east and west washrooms, nobody in either.", changes=[(8, C, K), (9, C, K)]),
                                                               msg("Correction, east only, west one's door is jammed.", changes=[(9, U, LK)])]),
    ("B04", HOSP, ["alias", "ellipsis"], [msg("Triage is empty, front desk too.", changes=[(1, C, K), (0, C, K)])]),
    ("B05", HOSP, ["question"], [N("Pharmacy? Has anyone been in the pharmacy?")]),
    ("B06", HOSP, ["not-yet", "alias"], [msg("Cold room not done yet, linen room all good.", changes=[(6, U, K), (5, C, K)])]),
    ("B07", HOSP, ["not-entered"], [msg("O2 plant looks fine from the corridor, didn't go in.", changes=[(7, U, K)])]),
    ("B08", HOSP, ["cross-steward", "negation"], [msg("Ward six checked, empty.", changes=[(10, C, K)], callsign="alpha"),
                                                  msg("Ward six isn't clear, there's a patient still in bed four.", changes=[(10, U, K)], callsign="bravo")]),
    ("B09", HOSP, ["alias-same-zone"], [msg("Day surgery swept, recovery lounge clear as well.", changes=[(11, C, K)])]),
    ("B10", HOSP, ["unnamed-all-clear"], [N("Everyone's out of level two.")]),
    ("B11", HOSP, ["two-message", "revoke-locked"], [msg("Pharmacy store done, all empty.", changes=[(4, C, K)]),
                                                     msg("Pharmacy alarm went, door's sealed now, can't get back in.", changes=[(4, U, LK)])]),
    ("B12", HOSP, ["same-name-two-floors", "floor-qualifier"], [msg("Ground floor east washroom and level two east washroom both clear.", changes=[(2, C, K), (8, C, K)])]),
    # ---------------- ferry (15 messages)
    ("F01", FERRY, ["slang", "ellipsis", "jammed"], [msg("Nobody in the port galley, starboard latch is jammed.", changes=[(0, C, K), (1, U, LK)])]),
    ("F02", FERRY, ["scratch-that", "two-message", "alias"], [msg("Lane one and lane four walked, no stowaways.", changes=[(4, C, K), (5, C, K)]),
                                                              msg("Scratch that, lane four wasn't walked, lashing crew still there.", changes=[(5, U, K)])]),
    ("F03", FERRY, ["alias", "secure"], [msg("Wheelhouse secure, mess is empty.", changes=[(2, C, K), (3, C, K)])]),
    ("F04", FERRY, ["in-message-correction", "retarget"], [msg("ECR checked… correction, it was the steering flat I checked, not the ECR.", changes=[(8, U, K), (11, C, K)])]),
    ("F05", FERRY, ["coordination"], [msg("Port and starboard shaft tunnels, both clear.", changes=[(9, C, K), (10, C, K)])]),
    ("F06", FERRY, ["locked-then-clear-without-access", "two-message"], [msg("Reefer bay is locked.", changes=[(6, U, LK)]), R("Reefer bay clear.")]),
    ("F07", FERRY, ["question", "intent"], [N("Should I do the bow store now?")]),
    ("F08", FERRY, ["door-open"], [msg("Bow store checked, door left open, nobody inside.", changes=[(7, C, A)])]),
    ("F09", FERRY, ["guess"], [N("Port galley's probably fine.")]),
    ("F10", FERRY, ["cross-steward", "slang-locked"], [msg("Starboard lane checked, clear.", changes=[(5, C, K)], callsign="deck1"),
                                                       msg("Starboard lane's chained off, couldn't get in.", changes=[(5, U, LK)], callsign="deck2")]),
    ("F11", FERRY, ["not-yet", "intent"], [msg("Crew mess and wheelhouse not checked yet, starting with engine control.", changes=[(3, U, K), (2, U, K)])]),
    ("F12", FERRY, ["slang-locked", "negative"], [msg("Port tunnel clear. Starboard tunnel, negative, hatch dogged shut.", changes=[(9, C, K), (10, U, LK)])]),
    # ---------------- data centre (15 messages)
    ("D01", DC, ["alias", "coordination"], [msg("Hall A and hall B swept, both empty.", changes=[(0, C, K), (1, C, K)])]),
    ("D02", DC, ["two-message-correction", "badge-locked"], [msg("North and south UPS rooms checked, clear.", changes=[(5, C, K), (6, C, K)]),
                                                             msg("Correction: north only, south UPS door's badge-locked.", changes=[(6, U, LK)])]),
    ("D03", DC, ["negation", "alias"], [msg("MMR clear, NOC is not clear, two engineers still on shift.", changes=[(2, C, K), (3, U, K)])]),
    ("D04", DC, ["trailing-incomplete"], [N("Battery room... um... stand by.")]),
    ("D05", DC, ["alias", "coordination"], [msg("Chillers and tower deck both done, nobody up there.", changes=[(8, C, K), (9, C, K)])]),
    ("D06", DC, ["not-yet", "alias"], [msg("Gas room hasn't been checked.", changes=[(10, U, K)])]),
    ("D07", DC, ["alias", "locked"], [msg("Day tank vault is clear, loading dock is shuttered and locked.", changes=[(11, C, K), (4, U, LK)])]),
    ("D08", DC, ["question"], [N("Did anyone sweep data hall B?")]),
    ("D09", DC, ["locked-then-unlocked", "two-message"], [msg("Battery string room locked.", changes=[(7, U, LK)]),
                                                          msg("Battery string room now open, checked, empty.", changes=[(7, C, A)])]),
    ("D10", DC, ["except", "not-yet"], [msg("Both data halls clear except hall B, haven't reached it.", changes=[(0, C, K), (1, U, K)])]),
    ("D11", DC, ["repetition"], [msg("Hall A empty, hall A again, confirmed empty.", changes=[(0, C, K)])]),
    ("D12", DC, ["cross-steward", "negative"], [msg("Meet-me room checked, empty.", changes=[(2, C, K)], callsign="dc1"),
                                                msg("Negative on the meet-me room, contractor inside.", changes=[(2, U, K)], callsign="dc2")]),
    # ---------------- metro depot (17 messages)
    ("M01", METRO, ["alias", "slang"], [msg("Road one and road two walked end to end, no one on the tracks.", changes=[(0, C, K), (1, C, K)])]),
    ("M02", METRO, ["two-message-correction", "padlocked"], [msg("North and south pits both empty.", changes=[(4, C, K), (5, C, K)]),
                                                             msg("Correction, south only. North pit gate is padlocked.", changes=[(4, U, LK)])]),
    ("M03", METRO, ["alias", "ellipsis"], [msg("Train wash checked, sand tower too.", changes=[(2, C, K), (3, C, K)])]),
    ("M04", METRO, ["alias", "locked"], [msg("TSS locked, no keys.", changes=[(6, U, LK)])]),
    ("M05", METRO, ["unnamed-all-clear"], [N("All good in the depot.")]),
    ("M06", METRO, ["in-message-correction", "retarget"], [msg("Crew room checked, nobody in... wait, no, that was the wash plant, crew room still to do.", changes=[(7, U, K), (2, C, K)])]),
    ("M07", METRO, ["cross-steward", "negation"], [msg("Road two clear.", changes=[(1, C, K)], callsign="yard1"),
                                                   msg("Road two isn't clear, there's a cleaner in car three.", changes=[(1, U, K)], callsign="yard2")]),
    ("M08", METRO, ["guess"], [N("North pit, I think it's empty.")]),
    ("M09", METRO, ["intent"], [N("Heading to the sand tower now.")]),
    ("M10", METRO, ["door-open", "alias"], [msg("Wash plant clear, tss clear, both doors open.", changes=[(2, C, A), (6, C, A)])]),
    ("M11", METRO, ["negation"], [msg("Sand tower's not clear, it's not been looked at.", changes=[(3, U, K)])]),
    ("M12", METRO, ["two-message", "say-again"], [msg("South pit clear.", changes=[(5, C, K)]),
                                                  msg("Say again, south pit is NOT clear, tools and a person down there.", changes=[(5, U, K)])]),
]


def main():
    out = ROOT / "eval" / "blind_holdout_v2.jsonl"
    frozen = ROOT / "eval" / "FROZEN_BLIND_V2.json"
    if frozen.exists() and "--force" not in sys.argv:
        raise SystemExit("blind v2 is frozen; refusing to rebuild (would invalidate the blind measurement)")
    lines = []
    for eid, man, cats, msgs in EPISODES:
        lines.append(json.dumps({"id": eid, "domain": man["site_id"].split("-")[1], "manifest": man["site_id"], "categories": cats,
                                 "messages": msgs, "label_status": LABEL}, ensure_ascii=False))
    n = sum(len(e[3]) for e in EPISODES)
    if not (n == 60):
        raise ValueError(n)
    for eid, man, _, msgs in EPISODES:            # every gold slot must exist in its venue
        for m in msgs:
            for ph in m["gold"]["phases"]:
                for ch in ph["changes"]:
                    if not (0 <= ch["slot"] < len(man["zones"])):
                        raise ValueError((eid, ch))
    data = ("\n".join(lines) + "\n").encode()
    out.write_bytes(data)
    sha = {"eval/blind_holdout_v2.jsonl": hashlib.sha256(data).hexdigest()}
    for m in VENUES:
        p = ROOT / "eval" / "manifests" / f"{m['site_id']}.json"
        b = (json.dumps(m, ensure_ascii=False, indent=1) + "\n").encode()
        p.write_bytes(b)
        sha[f"eval/manifests/{m['site_id']}.json"] = hashlib.sha256(b).hexdigest()
    frozen.write_text(json.dumps({"frozen_at_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                                  "episodes": len(EPISODES), "messages": n, "venues": [m["site_id"] for m in VENUES],
                                  "note": "Gold frozen before any engine output was produced. Author knows the system (not third-party blind); "
                                          "no lexicon/prompt/verifier change was made for this set. " + LABEL,
                                  "sha256": sha}, indent=2) + "\n")
    print(json.dumps(sha, indent=1), n, "messages")


if __name__ == "__main__":
    main()
