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


def _t(lang: str, en: str, ru: str, de: str) -> str:
    return de if lang == "de" else ru if lang == "ru" else en


def _pending_smoke(svc, s) -> set:
    """Rooms with a smoke report that is still waiting for the coordinator (not yet applied, not dismissed)."""
    out, items = set(), getattr(getattr(svc, "inbox", None), "items", None) or {}
    for it in list(items.values()):
        if it.get("session_uuid") != getattr(s, "uuid", None) or it.get("status") in ("APPLIED", "DISMISSED"):
            continue
        for p in ((it.get("proposal") or {}).get("items") or []):
            if (p.get("after") or {}).get("smoke") and isinstance(p.get("slot"), int):
                out.add(p["slot"])
        sg = it.get("signal") or {}
        if sg.get("kind") in ("smoke", "fire") and isinstance(sg.get("room_slot"), int):
            out.add(sg["room_slot"])
    return out


def build(svc, s, slot: int, lang: str = "en", role: str = "occupant") -> dict:
    """Guidance from the approved state, plus a yellow warning when an UNCONFIRMED smoke report is waiting for the coordinator in this
    room, a neighbouring room or a room on the suggested path. The warning names rooms only; it never repeats a report's words."""
    out = _build(svc, s, slot, lang, role)
    names = {z["slot"]: z["name"] for z in s.manifest["zones"]}
    by_name = {v: k for k, v in names.items()}
    near = {slot} | {by_name[a["room"]] for a in out.get("around", []) if a["room"] in by_name} | {by_name[n] for n in out.get("path_rooms", []) if n in by_name}
    confirmed = {by_name[n] for n in out.get("smoke_rooms", []) if n in by_name}
    hot = sorted((_pending_smoke(svc, s) - confirmed) & near)
    out["pending_smoke_rooms"] = [names[i] for i in hot]
    if hot:
        rooms = ", ".join(names[i] for i in hot)
        out["warning"] = _t(lang, f"Unconfirmed smoke report near you: {rooms}. The coordinator has not reviewed it yet — treat it as possible smoke.",
                            f"Неподтверждённый доклад о дыме рядом: {rooms}. Координатор его ещё не проверил — считайте, что дым возможен.", f"Unbestätigte Rauchmeldung in Ihrer Nähe: {rooms}. Die Koordination hat sie noch nicht geprüft — Rauch ist möglich.")
        if out.get("status") == "available":
            out["status"] = "caution"
    return out


def _build(svc, s, slot: int, lang: str = "en", role: str = "occupant") -> dict:
    if type(slot) is not int or not 0 <= slot < s.n:
        raise ValueError("slot must be a room on this floor")
    lang = lang if lang in ("en", "de", "ru") else "en"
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
                       f"Подтверждённая координатором обстановка, ревизия {op_rev}. Не утверждённый план эвакуации.", f"Von der Koordination bestätigter Stand, Version {op_rev}. Kein vermessener Flucht- und Rettungsplan.")}
    danger_here = slot in smoke
    if goal == "hold":
        out["status"] = "hold"
        out["headline"] = _t(lang, "Do not move through the building. Drop, cover and hold on.", "Не перемещайтесь по зданию. Пригнитесь, укройтесь, держитесь.", "Nicht durch das Gebäude bewegen. Hinunter, Deckung suchen und festhalten.")
        out["advice"] = _t(lang, "Get down next to a solid interior wall or under a sturdy table, away from glass, and stay until the shaking stops and the coordinator calls.",
                           "Пригнитесь у капитальной внутренней стены или под прочным столом, подальше от стёкол, и оставайтесь там, пока не прекратятся толчки и координатор не даст указание.", "Gehen Sie neben einer stabilen Innenwand oder unter einem stabilen Tisch in Deckung, fern von Glas. Bleiben Sie dort, bis die Erschütterungen aufhören und die Koordination Anweisungen gibt.")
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
                             f"Подтверждённого маршрута из «{here}» в этом режиме нет — вот что подтверждено рядом с вами.", f"In diesem Modus gibt es keinen bestätigten Weg von {here} — hier ist der bestätigte Stand in Ihrer Nähe.")
        parts = []
        if danger_here:
            parts.append(_t(lang, "Smoke is reported in this room: keep low and leave it.", "В этой комнате сообщён дым: пригнитесь и покиньте её.", "In diesem Raum wurde Rauch gemeldet: tief halten und den Raum verlassen."))
        if bad:
            parts.append(_t(lang, f"Avoid: {', '.join(bad)} (smoke or locked door).", f"Избегайте: {', '.join(bad)} (дым или заперто).", f"Meiden: {', '.join(bad)} (Rauch oder verschlossene Tür)."))
        if clear:
            parts.append(_t(lang, f"Reported clear next to you: {', '.join(clear)}.", f"Рядом отмечено «чисто»: {', '.join(clear)}.", f"In Ihrer Nähe als frei gemeldet: {', '.join(clear)}."))
        if unchecked:
            parts.append(_t(lang, f"Not yet checked by wardens: {', '.join(unchecked)} — move with caution.", f"Ещё не проверены дежурными: {', '.join(unchecked)} — двигайтесь с осторожностью.", f"Noch nicht von Räumungshelfern geprüft: {', '.join(unchecked)} — vorsichtig bewegen."))
        parts.append(_t(lang, "If you are unsure, stay where you are and tell the coordinator.", "Если не уверены — оставайтесь на месте и сообщите координатору.", "Wenn Sie unsicher sind, bleiben Sie vor Ort und informieren Sie die Koordination."))
        out["advice"] = " ".join(parts)
        return out
    if at_target:
        out["status"] = "available"
        out["path_rooms"] = [here]
        out["headline"] = _t(lang, f"{here} is a designated {'shelter room' if goal == 'shelter' else 'exit'} in this mode.",
                             f"«{here}» — {'укрытие' if goal == 'shelter' else 'выход'} в этом режиме.", f"{here} ist in diesem Modus als {'Schutzraum' if goal == 'shelter' else 'Ausgang'} vorgesehen.")
        out["advice"] = _t(lang, "Follow the coordinator's instructions there.", "Действуйте по указаниям координатора.", "Folgen Sie dort den Anweisungen der Koordination.")
        return out
    path = route.get("slots") or []
    out["path_rooms"] = [names[x] for x in path]
    out["unchecked_on_path"] = [names[x] for x in path[1:] if insp(x) in UNCHECKED]
    out["status"] = route.get("status", "unavailable")
    if out["status"] == "unavailable" or not path:
        out["status"] = "unavailable"
        out["headline"] = _t(lang, f"No passable route from {here} right now.", f"Сейчас нет проходимого маршрута из «{here}».", f"Derzeit kein passierbarer Weg von {here}.")
        out["advice"] = _t(lang, "Stay where you are if it is safe, close the door against smoke, and tell the coordinator you are waiting for instructions.",
                           "Оставайтесь на месте, если это безопасно, закройте дверь от дыма и сообщите координатору, что ждёте указаний.", "Bleiben Sie vor Ort, sofern dies gefahrlos möglich ist, schließen Sie die Tür gegen Rauch und melden Sie der Koordination, dass Sie auf Anweisungen warten.")
        return out
    steps = " → ".join(out["path_rooms"])
    out["headline"] = _t(lang, f"Passage not blocked by the latest reports: {steps}.", f"Проход не заблокирован по последним данным: {steps}.", f"Laut den neuesten Meldungen nicht blockierter Durchgang: {steps}.")
    adv = []
    if danger_here:
        adv.append(_t(lang, "Smoke is reported in this room: keep low.", "В этой комнате сообщён дым: пригнитесь.", "In diesem Raum wurde Rauch gemeldet: tief halten."))
    if out["unchecked_on_path"]:
        if out["status"] == "available":
            out["status"] = "caution"
        adv.append(_t(lang, f"Rooms {', '.join(out['unchecked_on_path'])} are not yet checked by wardens — move with caution.",
                      f"Комнаты {', '.join(out['unchecked_on_path'])} ещё не проверены дежурными — двигайтесь с осторожностью.", f"Die Räume {', '.join(out['unchecked_on_path'])} wurden noch nicht von Räumungshelfern geprüft — vorsichtig bewegen."))
    adv.append(_t(lang, "Avoid rooms with smoke or locked doors; if anything looks wrong, stop and tell the coordinator.",
                  "Избегайте комнат с дымом и запертыми дверями; если что-то не так — остановитесь и сообщите координатору.", "Meiden Sie Räume mit Rauch oder verschlossenen Türen. Bei Auffälligkeiten anhalten und die Koordination informieren."))
    out["advice"] = " ".join(adv)
    return out
