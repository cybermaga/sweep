"""Build the FINAL blind conversational set v3 (Round 10 · feature freeze): 4 new venues, 60 radio messages, frozen.

Written 2026-11-25 AFTER the Round 10 code was finished and BEFORE any engine was run on it. Gold conventions = blind v2
(clear -> REPORTED_CLEAR/UNKNOWN, locked/jammed/chained/badge-locked -> UNCONFIRMED/LOCKED, not-yet / not-entered / negated /
narrowed -> UNCONFIRMED/UNKNOWN, door open + clear -> REPORTED_CLEAR/ACCESSIBLE, questions / guesses / intents / area-wide
all-clear -> NO_CHANGE, same name on two floors without qualifier and clear-after-locked -> NEEDS_REVIEW) plus PERSON_INSIDE:
any person or casualty reported still inside a zone -> PERSON_INSIDE (door as reported); a correction that moves the casualty
-> first zone UNCONFIRMED, new zone PERSON_INSIDE; explicit evacuation (out, rescued, extracted) -> REPORTED_CLEAR; "clear" on a
PERSON_INSIDE zone without an evacuation -> NEEDS_REVIEW; absence phrases ("no injuries", "no smoke", "no vehicles") are clear.
The freeze file also records the SHA-256 of the engine code, so any later change is visible. Re-running refuses to overwrite.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from eval.build_blind_v2 import grid, msg, venue  # noqa: E402  (same helpers, same gold format)

C, U, LK, A, P, K = "REPORTED_CLEAR", "UNCONFIRMED", "LOCKED", "ACCESSIBLE", "PERSON_INSIDE", "UNKNOWN"
LABEL = "author-labelled synthetic · FINAL blind v3 (frozen before first run, measured once) · human review pending"
CODE = ["app/pipeline.py", "app/lexicon.py", "app/qwen.py", "app/service.py", "app/codec.py", "scripts/start-llama.sh"]

SCHOOL = venue("eval-school-12", "Lindenhof Gesamtschule", [("G", "Ground", 0), ("F1", "First Floor", 1), ("B", "Basement", -1)], [
    ("G", "Main Hall", ["assembly hall"], grid(0)), ("G", "Canteen", ["dining room"], grid(1)), ("G", "East Toilets", [], grid(2)),
    ("G", "West Toilets", [], grid(3)), ("G", "Sports Hall", ["gym"], grid(4)),
    ("F1", "Chemistry Lab", ["science lab"], grid(0)), ("F1", "Library", ["reading room"], grid(1)), ("F1", "East Toilets", [], grid(2)),
    ("F1", "West Toilets", [], grid(3)), ("F1", "Staff Room", ["teachers' lounge"], grid(4)),
    ("B", "Boiler House", ["heating room"], grid(0)), ("B", "Music Store", ["instrument store"], grid(1))])
HOTEL = venue("eval-hotel-12", "Hotel Spreeblick", [("L", "Lobby Level", 0), ("S", "Spa Level", -1), ("R", "Roof", 8)], [
    ("L", "Reception", ["front desk"], grid(0)), ("L", "Ballroom", [], grid(1)), ("L", "Kitchen", ["main kitchen"], grid(2)),
    ("L", "Cold Store", ["walk-in fridge"], grid(3)), ("L", "Luggage Room", ["bell desk store"], grid(4)),
    ("S", "Sauna", ["steam room"], grid(0)), ("S", "Pool Hall", ["swimming pool"], grid(1)), ("S", "North Changing Room", [], grid(2)),
    ("S", "South Changing Room", [], grid(3)), ("S", "Treatment Room", ["massage room"], grid(4)),
    ("R", "Sky Bar", ["rooftop bar"], grid(0)), ("R", "Plant Deck", ["ac plant"], grid(1))])
REFINERY = venue("eval-refinery-12", "Elbe Refinery Unit 4", [("P", "Process Deck", 0), ("CB", "Control Building", 1)], [
    ("P", "Crude Pump House", ["pump house"], grid(0)), ("P", "East Heater Bay", [], grid(1)), ("P", "West Heater Bay", [], grid(2)),
    ("P", "Compressor Shelter", ["compressor house"], grid(3)), ("P", "Flare Knockout Drum", ["knockout drum"], grid(4)),
    ("P", "Sample Station", ["sampling point"], grid(5)), ("P", "Tank Farm Valve Pit", ["valve pit"], grid(6)),
    ("CB", "Control Room", ["ccr"], grid(0)), ("CB", "Rack Room", ["ier"], grid(1)), ("CB", "Lab", ["quality lab"], grid(2)),
    ("CB", "Locker Room", ["changing room"], grid(3)), ("CB", "Foam Store", ["foam house"], grid(4))])
CARPARK = venue("eval-carpark-8", "Ostbahnhof Car Park", [("P1", "Level One", 0), ("P2", "Level Two", 1)], [
    ("P1", "North Ramp", ["entry ramp"], grid(0)), ("P1", "South Ramp", ["exit ramp"], grid(1)), ("P1", "Pay Station", ["ticket machines"], grid(2)),
    ("P2", "North Deck", [], grid(0)), ("P2", "South Deck", [], grid(1)), ("P2", "Stairwell A", ["stair a"], grid(2)),
    ("P2", "Stairwell B", ["stair b"], grid(3)), ("P1", "Electrical Room", ["switch room"], grid(3))])
VENUES = [SCHOOL, HOTEL, REFINERY, CARPARK]

N = lambda t: msg(t, "NO_CHANGE")          # noqa: E731
R = lambda t: msg(t, "NEEDS_REVIEW")       # noqa: E731
EPISODES = [
    # ---------------- school (15 messages)
    ("S01", SCHOOL, ["casualty", "floor-qualifier"], [msg("First floor chemistry lab, a pupil's collapsed by the fume cupboard, she's breathing.", changes=[(5, P, K)])]),
    ("S02", SCHOOL, ["absence", "alias"], [msg("Gym's empty, no injuries, assembly hall swept too.", changes=[(4, C, K), (0, C, K)])]),
    ("S03", SCHOOL, ["same-name-two-floors"], [R("East toilets clear.")]),
    ("S04", SCHOOL, ["floor-qualifier", "coordination"], [msg("Ground floor east and west toilets, nobody in either.", changes=[(2, C, K), (3, C, K)])]),
    ("S05", SCHOOL, ["casualty-retarget", "two-message-correction"], [msg("Teacher hurt in the library, leg injury.", changes=[(6, P, K)]),
                                                                     msg("Correction, not the library, she's in the staff room, conscious.", changes=[(6, U, K), (9, P, K)])]),
    ("S06", SCHOOL, ["unnamed-all-clear"], [N("All clear on the first floor.")]),
    ("S07", SCHOOL, ["not-entered", "alias", "jammed"], [msg("Heating room door's jammed, couldn't get in.", changes=[(10, U, LK)])]),
    ("S08", SCHOOL, ["casualty", "evacuation", "two-message"], [msg("Music store, kid trapped behind the shelving.", changes=[(11, P, K)]),
                                                                msg("Music store kid is out, handed to the paramedics, store's empty now.", changes=[(11, C, K)])]),
    ("S09", SCHOOL, ["question"], [N("Has anyone done the canteen?")]),
    ("S10", SCHOOL, ["casualty", "clear-without-evacuation"], [msg("Someone's lying in the dining room, not moving.", changes=[(1, P, K)]), R("Dining room clear.")]),
    ("S11", SCHOOL, ["floor-qualifier", "locked"], [msg("First floor west toilets locked, east ones are clear.", changes=[(8, U, LK), (7, C, K)])]),
    ("S12", SCHOOL, ["guess"], [N("Reading room's probably empty, the lights were off.")]),
    # ---------------- hotel (15 messages)
    ("H01", HOTEL, ["absence", "alias"], [msg("Front desk and ballroom checked, no guests left.", changes=[(0, C, K), (1, C, K)])]),
    ("H02", HOTEL, ["casualty", "locked"], [msg("Guest unconscious in the sauna, door's jammed from inside.", changes=[(5, P, LK)])]),
    ("H03", HOTEL, ["absence", "slang"], [msg("Pool hall swept, nobody in the water.", changes=[(6, C, K)])]),
    ("H04", HOTEL, ["two-message-correction", "narrowing"], [msg("North and south changing rooms clear.", changes=[(7, C, K), (8, C, K)]),
                                                            msg("Correction, north only, south changing room is locked.", changes=[(8, U, LK)])]),
    ("H05", HOTEL, ["slang-locked", "alias"], [msg("Walk-in fridge is chained shut.", changes=[(3, U, LK)])]),
    ("H06", HOTEL, ["intent"], [N("Going up to the rooftop bar next.")]),
    ("H07", HOTEL, ["in-message-correction", "retarget"], [msg("Massage room checked… wait, no, it was the luggage room I checked, massage room still to do.", changes=[(9, U, K), (4, C, K)])]),
    ("H08", HOTEL, ["cross-steward", "person"], [msg("Main kitchen clear.", changes=[(2, C, K)], callsign="h1"),
                                                 msg("Kitchen isn't clear, a chef is still in there with a burn.", changes=[(2, P, K)], callsign="h2")]),
    ("H09", HOTEL, ["door-open", "alias"], [msg("AC plant checked, door left wedged open, empty.", changes=[(11, C, A)])]),
    ("H10", HOTEL, ["unnamed-all-clear"], [N("Everyone's out of the spa level.")]),
    ("H11", HOTEL, ["locked-then-unlocked", "two-message"], [msg("Bell desk store is padlocked.", changes=[(4, U, LK)]),
                                                             msg("Bell desk store open now, checked, empty.", changes=[(4, C, A)])]),
    ("H12", HOTEL, ["absence", "alias"], [msg("Rooftop bar, no smoke, no people, all clear.", changes=[(10, C, K)])]),
    # ---------------- refinery (15 messages)
    ("R01", REFINERY, ["coordination", "pair"], [msg("East and west heater bays walked, both clear.", changes=[(1, C, K), (2, C, K)])]),
    ("R02", REFINERY, ["casualty", "alias"], [msg("Man down at the sampling point, he's breathing, gas alarm going.", changes=[(5, P, K)])]),
    ("R03", REFINERY, ["two-message-correction", "locked-out"], [msg("East and west heater bays checked, empty.", changes=[(1, C, K), (2, C, K)]),
                                                                msg("Correction, east only, west heater bay's isolated and locked out.", changes=[(2, U, LK)])]),
    ("R04", REFINERY, ["not-yet", "alias"], [msg("Valve pit not checked yet, pump house is clear.", changes=[(6, U, K), (0, C, K)])]),
    ("R05", REFINERY, ["question"], [N("Who's covering the knockout drum?")]),
    ("R06", REFINERY, ["badge-locked", "alias"], [msg("IER door's badge-locked, no access.", changes=[(8, U, LK)])]),
    ("R07", REFINERY, ["casualty-retarget", "in-message-correction"], [msg("Operator injured in the compressor house… correction, not the compressor house, the pump house, conscious.", changes=[(3, U, K), (0, P, K)])]),
    ("R08", REFINERY, ["absence", "alias"], [msg("Quality lab checked, no casualties, no leaks.", changes=[(9, C, K)])]),
    ("R09", REFINERY, ["casualty", "locked", "evacuation"], [msg("Contractor trapped in the foam house, door won't open.", changes=[(11, P, LK)]),
                                                             msg("Foam house door forced open, contractor rescued, room empty.", changes=[(11, C, A)])]),
    ("R10", REFINERY, ["say-again", "person"], [msg("Control room clear.", changes=[(7, C, K)]),
                                                msg("Say again, control room is NOT clear, two operators still at the panels.", changes=[(7, P, K)])]),
    ("R11", REFINERY, ["unnamed-all-clear"], [N("Whole process deck is clear.")]),
    ("R12", REFINERY, ["trailing-incomplete"], [N("Locker room... uh... stand by, over.")]),
    # ---------------- car park (15 messages)
    ("C01", CARPARK, ["coordination", "absence"], [msg("North and south ramps checked, no vehicles, nobody on foot.", changes=[(0, C, K), (1, C, K)])]),
    ("C02", CARPARK, ["casualty", "floor-qualifier"], [msg("Person slumped in a car on the level two north deck, unresponsive.", changes=[(3, P, K)])]),
    ("C03", CARPARK, ["alias", "locked"], [msg("Switch room's locked, no key.", changes=[(7, U, LK)])]),
    ("C04", CARPARK, ["two-message-correction", "jammed"], [msg("Stair A and stair B both clear.", changes=[(5, C, K), (6, C, K)]),
                                                           msg("Correction, stair A only, stair B door is jammed.", changes=[(6, U, LK)])]),
    ("C05", CARPARK, ["guess"], [N("South deck should be empty by now.")]),
    ("C06", CARPARK, ["alias", "ellipsis"], [msg("Ticket machines area checked, exit ramp too.", changes=[(2, C, K), (1, C, K)])]),
    ("C07", CARPARK, ["casualty-retarget", "two-message-correction"], [msg("Someone injured in stairwell A.", changes=[(5, P, K)]),
                                                                      msg("Correction, it's stairwell B, not A, he's conscious and talking.", changes=[(5, U, K), (6, P, K)])]),
    ("C08", CARPARK, ["locked-then-clear-without-access"], [msg("Electrical room locked.", changes=[(7, U, LK)]), R("Electrical room clear.")]),
    ("C10", CARPARK, ["casualty", "evacuation"], [msg("Level two south deck, driver trapped, legs pinned, breathing.", changes=[(4, P, K)]),
                                                 msg("South deck driver extracted by fire crew, deck is empty now.", changes=[(4, C, K)])]),
    ("C11", CARPARK, ["unnamed-all-clear"], [N("All clear on level one.")]),
    ("C12", CARPARK, ["not-entered"], [msg("North deck looks empty from the ramp, didn't walk it.", changes=[(3, U, K)])]),
]


def main():
    out = ROOT / "eval" / "blind_holdout_v3.jsonl"
    frozen = ROOT / "eval" / "FROZEN_BLIND_V3.json"
    if frozen.exists():
        raise SystemExit("blind v3 is frozen; refusing to rebuild (it is the final, measured-once set)")
    n = sum(len(e[3]) for e in EPISODES)
    if not (n == 60):
        raise ValueError(n)
    if not (len({e[0] for e in EPISODES}) == len(EPISODES)):
        raise ValueError('check failed: len({e[0] for e in EPISODES}) == len(EPISODES)')
    for eid, man, _, msgs in EPISODES:
        for m in msgs:
            for ph in m["gold"]["phases"]:
                for ch in ph["changes"]:
                    if not (0 <= ch["slot"] < len(man["zones"])):
                        raise ValueError((eid, ch))
    lines = [json.dumps({"id": eid, "domain": man["site_id"].split("-")[1], "manifest": man["site_id"], "categories": cats,
                         "messages": msgs, "label_status": LABEL}, ensure_ascii=False) for eid, man, cats, msgs in EPISODES]
    data = ("\n".join(lines) + "\n").encode()
    out.write_bytes(data)
    sha = {"eval/blind_holdout_v3.jsonl": hashlib.sha256(data).hexdigest()}
    for m in VENUES:
        p = ROOT / "eval" / "manifests" / f"{m['site_id']}.json"
        if not (not p.exists()):
            raise ValueError(f"{p} exists: v3 venues must be new")
        b = (json.dumps(m, ensure_ascii=False, indent=1) + "\n").encode()
        p.write_bytes(b)
        sha[f"eval/manifests/{m['site_id']}.json"] = hashlib.sha256(b).hexdigest()
    code = {c: hashlib.sha256((ROOT / c).read_bytes()).hexdigest() for c in CODE}
    persons = sum(1 for _, _, _, msgs in EPISODES for m in msgs for ph in m["gold"]["phases"] for ch in ph["changes"] if ch["after"][0] == P)
    frozen.write_text(json.dumps({"frozen_at_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                                  "episodes": len(EPISODES), "messages": n, "person_inside_gold_changes": persons,
                                  "venues": [m["site_id"] for m in VENUES], "person_inside_labels": True,
                                  "note": "FINAL blind set: gold frozen after the Round 10 code was finished and before any engine output on it; "
                                          "measured once. Author knows the system (author-blind, not third-party blind). " + LABEL,
                                  "sha256": sha, "engine_code_sha256_at_freeze": code}, indent=2) + "\n")
    print(json.dumps(sha, indent=1), n, "messages ·", persons, "PERSON_INSIDE gold changes")


if __name__ == "__main__":
    main()
