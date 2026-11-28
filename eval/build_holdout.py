"""Author the holdout set (gold written BEFORE any model output is seen).

Status: author-labelled synthetic · human review pending.
Each episode runs in a fresh session; messages are separate transmissions.
Gold per phase lists only state-changing operations: slot -> [inspection_status, door_access] after the phase.
"""
import json
from pathlib import Path

RC = ["REPORTED_CLEAR", "UNKNOWN"]
RCA = ["REPORTED_CLEAR", "ACCESSIBLE"]
UN = ["UNCONFIRMED", "UNKNOWN"]
UL = ["UNCONFIRMED", "LOCKED"]


def ph(**changes):
    return {"changes": [{"slot": int(k[1:]), "after": v} for k, v in changes.items()]}


def msg(text, outcome, *phases):
    return {"text": text, "gold": {"outcome": outcome, "phases": list(phases)}}


A, B, S, D = "eval-arena-12", "eval-b777f-12", "eval-substation-12", "eval-depot-8"
EP = [
    ("H01", "building", A, ["floor-qualifier", "coordination"], [msg("Concourse east and west washrooms swept, nobody inside.", "ACCEPTED", ph(s3=RC, s4=RC))]),
    ("H02", "building", A, ["ambiguity", "same-name-two-floors"], [msg("East washrooms checked.", "NEEDS_REVIEW")]),
    ("H03", "building", A, ["two-message-correction", "floor-qualifier"], [
        msg("Upper ring east and west washrooms inspected, empty.", "ACCEPTED", ph(s6=RC, s7=RC)),
        msg("Correction, west only. East door was locked.", "ACCEPTED", ph(s6=UL))]),
    ("H04", "building", A, ["not-yet"], [msg("Press box is clear. Hospitality suite not checked yet.", "ACCEPTED", ph(s8=RC, s9=UN))]),
    ("H05", "building", A, ["alias", "locked", "landmark"], [msg("Media box clear, the vip lounge next to it was locked.", "ACCEPTED", ph(s8=RC, s9=UL))]),
    ("H06", "building", A, ["unnamed-all-clear"], [msg("All clear on the upper ring.", "NO_CHANGE")]),
    ("H07", "building", A, ["question"], [msg("Can someone check the roof plant?", "NO_CHANGE")]),
    ("H08", "building", A, ["ellipsis", "noise-words"], [msg("Kit shop checked and empty, uh, the north gate hall too.", "ACCEPTED", ph(s5=RC, s0=RC))]),
    ("H09", "building", A, ["guess"], [msg("TV gantry, I think it's clear.", "NO_CHANGE")]),
    ("H10", "building", A, ["two-message", "revoke-locked"], [
        msg("Ops booth checked, empty.", "ACCEPTED", ph(s2=RC)),
        msg("Ops booth door now locked.", "ACCEPTED", ph(s2=UL))]),
    ("H11", "aviation", B, ["coordination", "alias"], [msg("Port and starboard wing roots inspected, both clear.", "ACCEPTED", ph(s4=RC, s5=RC))]),
    ("H12", "aviation", B, ["coordination-paraphrase", "scratch-that", "two-message"], [
        msg("Forward and aft holds checked. Both empty.", "ACCEPTED", ph(s6=RC, s7=RC)),
        msg("Scratch that, aft hold wasn't opened yet.", "ACCEPTED", ph(s7=UN))]),
    ("H13", "aviation", B, ["alias", "locked"], [msg("Cockpit secure. Courier area locked, no access.", "ACCEPTED", ph(s0=RC, s1=UL))]),
    ("H14", "aviation", B, ["in-message-correction", "retarget"], [msg(
        "Nose well clear… correction, nose well not checked, it was the bulk bay that's clear.", "ACCEPTED",
        ph(s11=RC), ph(s11=UN, s8=RC))]),
    ("H15", "aviation", B, ["coordination-full-names"], [msg("Main deck forward and main deck aft checked, empty.", "ACCEPTED", ph(s2=RC, s3=RC))]),
    ("H16", "aviation", B, ["paraphrased-name"], [msg("Left gear well checked.", "ACCEPTED", ph(s9=RC))]),
    ("H17", "aviation", B, ["locked-then-unlocked", "two-message"], [
        msg("Starboard gear well locked.", "ACCEPTED", ph(s10=UL)),
        msg("Starboard gear well now unlocked, checked, empty.", "ACCEPTED", ph(s10=RCA))]),
    ("H18", "aviation", B, ["question", "intent"], [msg("Aft hold? Not sure, need to check.", "NO_CHANGE")]),
    ("H19", "energy", S, ["short-aliases", "coordination"], [msg("T1 and T2 inspected, clear.", "ACCEPTED", ph(s0=RC, s1=RC))]),
    ("H20", "energy", S, ["list", "locked"], [msg("Cap bank clear, relay house locked, dc shed clear.", "ACCEPTED", ph(s2=RC, s3=UL, s4=RC))]),
    ("H21", "energy", S, ["two-message-correction", "hatch"], [
        msg("East and west galleries swept, both clear.", "ACCEPTED", ph(s6=RC, s7=RC)),
        msg("Correction: west only. The east gallery hatch was locked.", "ACCEPTED", ph(s6=UL))]),
    ("H22", "energy", S, ["intent"], [msg("Genset checked, all good. I'll check the pump room next.", "ACCEPTED", ph(s5=RC))]),
    ("H23", "energy", S, ["negation"], [msg("Drain pit is not clear, water in it.", "ACCEPTED", ph(s8=UN))]),
    ("H24", "energy", S, ["trailing-incomplete"], [msg("Spreader room clear, marshalling box... stand by.", "ACCEPTED", ph(s9=RC))]),
    ("H25", "energy", S, ["implicit-correction", "two-message"], [
        msg("North transformer checked, empty.", "ACCEPTED", ph(s0=RC)),
        msg("Sorry, south transformer, not north.", "ACCEPTED", ph(s0=UN, s1=RC))]),
    ("H26", "energy", S, ["both-names"], [msg("Fire pump room and sump pit checked, both empty.", "ACCEPTED", ph(s10=RC, s8=RC))]),
    ("H27", "building", D, ["aliases", "coordination"], [msg("Dock one and dock two checked, clear.", "ACCEPTED", ph(s0=RC, s1=RC))]),
    ("H28", "building", D, ["two-message-narrowing", "direction-reference"], [
        msg("Left and right loading bays clear.", "ACCEPTED", ph(s0=RC, s1=RC)),
        msg("Right only. Left bay shutter was locked.", "ACCEPTED", ph(s0=UL))]),
    ("H29", "building", D, ["door-open", "pair-word-trap"], [msg("Freezer checked, nobody inside, door left open.", "ACCEPTED", ph(s2=RCA))]),
    ("H30", "building", D, ["not-yet"], [msg("Canteen clear. Mezz not yet.", "ACCEPTED", ph(s6=RC, s3=UN))]),
    ("H31", "building", D, ["unnamed-all-clear"], [msg("Everything's clear down here.", "NO_CHANGE")]),
    ("H32", "building", D, ["locked-then-clear-without-access", "two-message"], [
        msg("Charge bay locked.", "ACCEPTED", ph(s4=UL)),
        msg("Charge bay clear.", "NEEDS_REVIEW")]),
    ("H33", "building", D, ["noise-words", "coordination"], [msg("Stores cage and gate house checked and empty, uh, um, over.", "ACCEPTED", ph(s5=RC, s7=RC))]),
    ("H34", "building", A, ["same-name-two-floors", "floor-qualifier"], [msg("Upper ring west washrooms clear. Concourse west washrooms locked.", "ACCEPTED", ph(s7=RC, s4=UL))]),
    ("H35", "aviation", B, ["silence-keeps-green", "two-message"], [
        msg("Cockpit secure.", "ACCEPTED", ph(s0=RC)),
        msg("Courier area checked, empty.", "ACCEPTED", ph(s1=RC))]),
    ("H36", "energy", S, ["in-message-narrowing"], [msg(
        "Capacitor bank and battery shed, checked... correction, only the battery shed.", "ACCEPTED",
        ph(s2=RC, s4=RC), ph(s2=UN))]),
    ("H37", "building", A, ["in-message-correction", "locked"], [msg(
        "Hospitality suite clear… scratch that, vip lounge still locked.", "ACCEPTED", ph(s9=RC), ph(s9=UL))]),
]

DEV = [
    ("D01", "building", "campus-12", ["coordination"], [msg("Archive and laundry checked, empty.", "ACCEPTED", ph(s9=RC, s10=RC))]),
    ("D02", "building", "campus-12", ["locked"], [msg("Plant room locked.", "ACCEPTED", ph(s8=UL))]),
    ("D03", "aviation", "a320-mro-12", ["alias"], [msg("Nose wheel bay checked, clear.", "ACCEPTED", ph(s8=RC))]),
    ("D04", "energy", "power-block-26", ["question"], [msg("Has anyone looked at the relay cage?", "NO_CHANGE")]),
    ("D05", "energy", "power-block-26", ["not-yet"], [msg("Unit one clear. Unit two not checked yet.", "ACCEPTED", ph(s0=RC, s1=UN))]),
    ("D06", "building", "training-8", ["narrowing", "two-message"], [
        msg("East and west restrooms checked, both clear.", "ACCEPTED", ph(s0=RC, s1=RC)),
        msg("Correction: west only. East was locked.", "ACCEPTED", ph(s0=UL))]),
]


def write(path: Path, rows):
    with path.open("w", encoding="utf-8") as f:
        for eid, dom, man, cats, msgs in rows:
            f.write(json.dumps({"id": eid, "domain": dom, "manifest": man, "categories": cats, "messages": msgs,
                                "label_status": "author-labelled synthetic · human review pending"},
                               ensure_ascii=False) + "\n")


if __name__ == "__main__":
    here = Path(__file__).resolve().parent
    write(here / "holdout.jsonl", EP)
    write(here / "dev.jsonl", DEV)
    n_ph = sum(len(m["gold"]["phases"]) or 1 for _, _, _, _, ms in EP for m in ms)
    print(f"holdout: {len(EP)} episodes, {sum(len(ms) for *_, ms in EP)} messages, {n_ph} labelled phases")
