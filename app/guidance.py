"""'Where can I move right now?' — deterministic guidance for one room from the coordinator-approved state.

No language model: the answer is built from the applied revision (s.state, s.facts, s.hazards, op_rev) and the existing
route evaluation (topology.evaluate_routes over the protocol view). Honesty rules:
  * a room in NO_REPORT / UNCONFIRMED is never called safe; it is listed as not yet checked;
  * earthquake while shaking → hold (drop, cover, hold on), no route;
  * photo-traced venues without surveyed exits (NAME_HEURISTICS_DISABLED) or 'inspect' goals → the confirmed situation
    around the room only, no invented route;
  * callers that are not wardens never learn about PERSON_INSIDE (shown as 'not confirmed').
The response carries no transcripts, audio, device ids, callsigns, proposals or report items.
"""
from __future__ import annotations

import datetime as dt

from . import topology as T
from .protocols import NAME_HEURISTICS_DISABLED

UNCHECKED = ("NO_REPORT", "UNCONFIRMED")


def _iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _t(lang: str, en: str, ru: str) -> str:
    return ru if lang == "ru" else en


def build(svc, s, slot: int, lang: str = "en", role: str = "occupant") -> dict:
    if type(slot) is not int or not 0 <= slot < s.n:
        raise ValueError("slot must be a room on this floor")
    lang = "ru" if lang == "ru" else "en"
    warden = role == "warden"
    with svc.lock:
        names = {z["slot"]: z["name"] for z in s.manifest["zones"]}
        state = {i: dict(s.state[i]) for i in range(s.n)}
        facts = {i: dict(s.facts.get(i) or {}) for i in range(s.n)}
        hazards = dict(s.hazards)
        op_rev = s.op_rev
        mode, phase = svc.protocols.mode(s)
        site = s.manifest.get("site_id")
        adj = T.adjacency(s.manifest)
    routes = svc.routes(s)
    goal = routes.get("goal", "inspect")

    def insp(i: int) -> str:
        v = state[i]["inspection_status"]
        return "UNCONFIRMED" if (v == "PERSON_INSIDE" and not warden) else v

    smoke = sorted({i for i, h in hazards.items() if h == "SMOKE"} | {i for i, f in facts.items() if f.get("smoke")})
    locked = sorted(i for i in range(s.n) if state[i]["door_access"] == "LOCKED")
    around = [{"room": names[n], "state": insp(n), "smoke": n in smoke, "door_locked": n in locked} for n in sorted(adj.get(slot, ()))]
    here = names[slot]
    out = {"as_of": _iso(), "op_rev": op_rev, "mode": mode, "phase": phase, "goal": goal, "from_room": here,
           "smoke_rooms": [names[i] for i in smoke], "locked_rooms": [names[i] for i in locked],
           "status": "inspect", "path_rooms": [], "unchecked_on_path": [], "around": around,
           "basis": _t(lang, f"Coordinator-approved state, revision {op_rev}. Not a surveyed escape plan.",
                       f"Подтверждённая координатором обстановка, ревизия {op_rev}. Не утверждённый план эвакуации.")}
    danger_here = slot in smoke
    if goal == "hold":
        out["status"] = "hold"
        out["headline"] = _t(lang, "Do not move through the building. Drop, cover and hold on.", "Не перемещайтесь по зданию. Пригнитесь, укройтесь, держитесь.")
        out["advice"] = _t(lang, "Get down next to a solid interior wall or under a sturdy table, away from glass, and stay until the shaking stops and the coordinator calls.",
                           "Пригнитесь у капитальной внутренней стены или под прочным столом, подальше от стёкол, и оставайтесь там, пока не прекратятся толчки и координатор не даст указание.")
        return out
    plain = site in NAME_HEURISTICS_DISABLED
    route = next((r for r in routes.get("routes", []) if r.get("from_slot") == slot), None)
    at_target = slot in set(routes.get("targets") or [])
    if goal == "inspect" or plain or (route is None and not at_target):
        out["status"] = "inspect"
        bad = [a["room"] for a in around if a["smoke"] or a["door_locked"]]
        unchecked = [a["room"] for a in around if a["state"] in UNCHECKED]
        clear = [a["room"] for a in around if a["state"] == "REPORTED_CLEAR" and not a["smoke"] and not a["door_locked"]]
        out["headline"] = _t(lang, f"No confirmed route from {here} in this mode — here is what is confirmed around you.",
                             f"Подтверждённого маршрута из «{here}» в этом режиме нет — вот что подтверждено рядом с вами.")
        parts = []
        if danger_here:
            parts.append(_t(lang, "Smoke is reported in this room: keep low and leave it.", "В этой комнате сообщён дым: пригнитесь и покиньте её."))
        if bad:
            parts.append(_t(lang, f"Avoid: {', '.join(bad)} (smoke or locked door).", f"Избегайте: {', '.join(bad)} (дым или заперто)."))
        if clear:
            parts.append(_t(lang, f"Reported clear next to you: {', '.join(clear)}.", f"Рядом отмечено «чисто»: {', '.join(clear)}."))
        if unchecked:
            parts.append(_t(lang, f"Not yet checked by wardens: {', '.join(unchecked)} — move with caution.", f"Ещё не проверены дежурными: {', '.join(unchecked)} — двигайтесь с осторожностью."))
        parts.append(_t(lang, "If you are unsure, stay where you are and tell the coordinator.", "Если не уверены — оставайтесь на месте и сообщите координатору."))
        out["advice"] = " ".join(parts)
        return out
    if at_target:
        out["status"] = "available"
        out["path_rooms"] = [here]
        out["headline"] = _t(lang, f"{here} is a designated {'shelter room' if goal == 'shelter' else 'exit'} in this mode.",
                             f"«{here}» — {'укрытие' if goal == 'shelter' else 'выход'} в этом режиме.")
        out["advice"] = _t(lang, "Follow the coordinator's instructions there.", "Действуйте по указаниям координатора.")
        return out
    path = route.get("slots") or []
    out["path_rooms"] = [names[x] for x in path]
    out["unchecked_on_path"] = [names[x] for x in path[1:] if insp(x) in UNCHECKED]
    out["status"] = route.get("status", "unavailable")
    if out["status"] == "unavailable" or not path:
        out["status"] = "unavailable"
        out["headline"] = _t(lang, f"No passable route from {here} right now.", f"Сейчас нет проходимого маршрута из «{here}».")
        out["advice"] = _t(lang, "Stay where you are if it is safe, close the door against smoke, and tell the coordinator you are waiting for instructions.",
                           "Оставайтесь на месте, если это безопасно, закройте дверь от дыма и сообщите координатору, что ждёте указаний.")
        return out
    steps = " → ".join(out["path_rooms"])
    out["headline"] = _t(lang, f"Passage not blocked by the latest reports: {steps}.", f"Проход не заблокирован по последним данным: {steps}.")
    adv = []
    if danger_here:
        adv.append(_t(lang, "Smoke is reported in this room: keep low.", "В этой комнате сообщён дым: пригнитесь."))
    if out["unchecked_on_path"]:
        if out["status"] == "available":
            out["status"] = "caution"
        adv.append(_t(lang, f"Rooms {', '.join(out['unchecked_on_path'])} are not yet checked by wardens — move with caution.",
                      f"Комнаты {', '.join(out['unchecked_on_path'])} ещё не проверены дежурными — двигайтесь с осторожностью."))
    adv.append(_t(lang, "Avoid rooms with smoke or locked doors; if anything looks wrong, stop and tell the coordinator.",
                  "Избегайте комнат с дымом и запертыми дверями; если что-то не так — остановитесь и сообщите координатору."))
    out["advice"] = " ".join(adv)
    return out
