"""Read-only, bounded offline operator assistant (EN + RU).

* Strictly read-only: one committed v10 snapshot is copied under the service lock, the lock is released before any
  inference, and the answer is marked stale (never a crash) when another report commits meanwhile.
* Four core questions (what is happening · where should people move · what next · how does it work offline) are answered
  by deterministic templates grounded in the verified state (< 20 ms).
* Free-form questions: the local Qwen3.5-4B (llama-server on 127.0.0.1, thinking off, 8 s timeout) phrases a short answer
  over the same JSON facts; room badges and the next-action CTA always come from backend truth. Any failure, timeout,
  SWEEP_NO_ML or an answer that calls an unchecked room safe falls back to the deterministic answer.
* Hard rule: NO_REPORT rooms are always "not checked yet / unknown", never safe, empty or clear.
"""
from __future__ import annotations

from . import safehttp

import copy
import json
import os
import re
import time
import urllib.error
import urllib.error  # noqa: F401  (HTTPError raised by safehttp)
import urllib.parse  # noqa: F401

QWEN_URL = os.environ.get("SWEEP_QWEN_URL", "http://127.0.0.1:8092")
MODE_LABEL = {"en": {"none": "NORMAL SWEEP", "fire": "FIRE & SMOKE", "earthquake": "EARTHQUAKE", "shelter": "AIR ALERT / SHELTER", "blackout": "BLACKOUT"},
              "ru": {"none": "ОБЫЧНЫЙ ОБХОД", "fire": "ПОЖАР И ДЫМ", "earthquake": "ЗЕМЛЕТРЯСЕНИЕ", "shelter": "ВОЗДУШНАЯ ТРЕВОГА / УКРЫТИЕ", "blackout": "БЛЭКАУТ"}}
INTENTS = [
    ("help", re.compile(r"who needs help|needs? help|anyone (inside|trapped)|кому (нужна )?помощь|кто нуждается|нужна помощь", re.I)),
    ("changed", re.compile(r"what changed|changes? since|since (rev|revision|op)|что изменилось|изменени[яй] с", re.I)),
    ("why", re.compile(r"\bwhy\b.*\b(mark\w*|recheck|re-check|locked|clear|person|smoke|status|unknown|unchecked)\b|почему.*(перепровер|заперт|чист|человек|дым|статус|отмечен)", re.I)),
    ("offline", re.compile(r"offline|internet|without (the )?net|how does (sweep|it|this) work|how do i use|how to use|без интернета|офлайн|оффлайн|как (пользоваться|работает)", re.I)),
    ("next", re.compile(r"\bnext\b|what should i (do|check|click)|what to (do|check|click)|click|что (проверить|делать|нажать)|дальше|следующ|нажать", re.I)),
    ("where", re.compile(r"\bwhere\b|\bmove\b|route|evacuat|\bexit|shelter|\bgo\b|куда|маршрут|вести|эваку|укрыт|выход", re.I)),
    ("status", re.compile(r"what('?s| is) (happening|going on)|status|situation|overview|summary|что (сейчас )?происходит|ситуац|обстановк|сводк", re.I)),
]
SAFE_WORDS = re.compile(r"\b(safe|empty|clear|cleared|secure|nobody|no one)\b|безопас|пуст|чист|никого", re.I)


STATE_EN = {"NO_REPORT": "No report", "REPORTED_CLEAR": "Reported clear", "UNCONFIRMED": "Recheck required", "PERSON_INSIDE": "Person reported"}
STATE_RU = {"NO_REPORT": "Нет доклада", "REPORTED_CLEAR": "Доложено чисто", "UNCONFIRMED": "Нужна перепроверка", "PERSON_INSIDE": "Есть человек"}


def find_room(f: dict, q: str) -> int | None:
    ql = " " + re.sub(r"[^\w.]+", " ", (q or "").lower()) + " "
    best, blen = None, 0
    for i, keys in enumerate(f["aliases"]):
        for k in keys:
            if len(k) >= 3 and re.search(r"(?<![\w.])" + re.escape(k) + r"(?![\w])", ql) and len(k) > blen:
                best, blen = i, len(k)
    return best


def _quotes(f: dict, i: int, k: int = 3) -> list[dict]:
    """Current-state evidence: only active spans of the newest accepted report for this room. A span its own speaker retracted
    ("Babylon is clear. Correction…") and older reports are never cited as support for the present state."""
    ev = [e for e in f["zones"][i]["evidence"] if e.get("quote") and e.get("role", "current") != "superseded"]
    if ev:
        newest = ev[0].get("report_id")
        ev = [e for e in ev if e.get("report_id") == newest]
    return [{"quote": e.get("quote"), "at": e.get("at"), "callsign": e.get("callsign"), "report_id": e.get("report_id"), "role": "current"} for e in ev[:k]]


def _retracted(f: dict, i: int) -> list[dict]:
    """Spans the speaker superseded, for "what changed" only — always labelled and linked to their replacement."""
    return [{"quote": e.get("quote"), "superseded_by": e.get("superseded_by"), "report_id": e.get("report_id")}
            for e in f["zones"][i]["evidence"] if e.get("role") == "superseded" and e.get("quote")]


def _room_line(f, i, lang):
    z = f["zones"][i]; st = (STATE_RU if lang == "ru" else STATE_EN)[z["inspection"]]
    flags = ([("дверь заперта" if lang == "ru" else "door locked")] if z["door"] == "LOCKED" else []) + ([("дым" if lang == "ru" else "smoke reported")] if z["smoke"] else [])
    return f"{f['names'][i]}: {st}" + (f" + {', '.join(flags)}" if flags else "")


def _help(svc, f, lang):
    ru = lang == "ru"
    rooms = f["person"]
    p1 = []
    try:
        ib = svc.inbox.coordinator_view(f["_uuid"], "all")["items"]
        p1 = [x for x in ib if x.get("priority") == "P1" and x.get("status") not in ("APPLIED", "DISMISSED", "KEPT_UNVERIFIED")]
    except Exception:  # noqa: BLE001
        p1 = []
    parts = []
    if rooms:
        parts.append(("Доложено о людях: " if ru else "Person reported in: ") + "; ".join(
            _room_line(f, i, lang) + (f" — «{q[0]['quote']}»" if (q := _quotes(f, i, 1)) else "") for i in rooms))
    if p1:
        parts.append((f"Срочные непросмотренные доклады P1: {len(p1)}" if ru else f"Urgent unreviewed P1 reports: {len(p1)}") + " — " +
                     "; ".join(f"{x.get('callsign') or '?'}: “{(x.get('transcript') or ('аудио без расшифровки' if ru else 'audio, no transcript'))[:90]}”" for x in p1[:3]))
    if not parts:
        parts.append("Ни о ком не доложено, и срочных докладов нет. Это не значит, что непроверенные комнаты пусты." if ru else
                     "Nobody is reported, and there is no urgent report waiting. That does not mean unchecked rooms are empty.")
    parts.append(("Не проверено: " if ru else "Still unchecked: ") + str(len(f["unchecked"])) + (" комнат." if ru else " rooms."))
    return " ".join(parts), rooms


def _why(f, q, lang):
    ru = lang == "ru"
    i = find_room(f, q)
    if i is None:
        return ("Назовите комнату, например: «Почему Babylon на перепроверке?»" if ru else "Name the room, e.g. “Why is Babylon marked for recheck?”"), []
    z = f["zones"][i]; qs = _quotes(f, i)
    if z["inspection"] == "NO_REPORT" and not qs:
        return ((f"{f['names'][i]}: доклада ещё нет — состояние неизвестно, а не безопасно." if ru else f"{f['names'][i]}: no report yet — the state is unknown, not safe.")), [i]
    reason = {"UNCONFIRMED": ("принятый доклад не подтверждает, что комнату осмотрели: нужна повторная проверка" if ru else "the accepted report does not confirm the room was searched, so it needs another check"),
              "PERSON_INSIDE": ("в принятом докладе есть человек в комнате" if ru else "an accepted report places a person in the room"),
              "REPORTED_CLEAR": ("принятый доклад называет комнату и говорит, что она чиста" if ru else "an accepted report names the room and says it is clear"),
              "NO_REPORT": ("доклада нет" if ru else "there is no accepted report")}[z["inspection"]]
    if z["door"] == "LOCKED":
        reason += ("; дверь отмечена как запертая" if ru else "; the door is recorded as locked")
    ev = " ".join(f"«{e['quote']}» ({e.get('callsign') or '?'}, {str(e.get('at') or '')[11:19]})" for e in qs[:2])
    head = _room_line(f, i, lang)
    return (f"{head}. {'Причина' if ru else 'Why'}: {reason}. {'Доказательство' if ru else 'Evidence'}: {ev or '—'} · {'ревизия' if ru else 'revision'} op {f['op_rev']}."), [i]


def _changed(svc, f, q, lang):
    ru = lang == "ru"
    m = re.search(r"(?:rev(?:ision)?|op|ревизи[ия]|ревизии)\s*#?\s*(\d{1,6})", q, re.I) or re.search(r"(\d{1,6})", q)
    n = int(m.group(1)) if m else max(0, f["op_rev"] - 1)
    try:
        old = svc.view(f["_uuid"], n)
    except Exception:  # noqa: BLE001
        return (f"Ревизии op {n} нет в журнале." if ru else f"There is no revision op {n} in the log."), []
    ch, rooms = [], []
    for a, b in zip(old["zones"], f["zones"]):
        if (a["inspection"], a["door"], a["smoke"]) != (b["inspection"], b["door"], b["smoke"]):
            i = b["slot"]; rooms.append(i)
            before = (STATE_RU if ru else STATE_EN)[a["inspection"]]
            q1 = _quotes(f, i, 1)
            rt = _retracted(f, i)
            ch.append(f"{f['names'][i]}: {before} → {_room_line(f, i, lang).split(': ', 1)[1]}" + (f" («{q1[0]['quote']}»)" if q1 else "")
                      + "".join(f" · {'отозвано говорящим' if ru else 'retracted by the speaker'}: «{r['quote']}» → «{r['superseded_by']}»" for r in rt[:1]))
    if not ch:
        return (f"С op {old['op_rev']} до op {f['op_rev']} состояние комнат не менялось." if ru else f"No room facts changed between op {old['op_rev']} and op {f['op_rev']}."), []
    return ((f"Изменения с op {old['op_rev']} до op {f['op_rev']}: " if ru else f"Changes from op {old['op_rev']} to op {f['op_rev']}: ") + "; ".join(ch[:8]) + (f" +{len(ch) - 8}" if len(ch) > 8 else "")), rooms


def backend_state(use_model: bool) -> dict:
    """What actually answers: probed, not assumed."""
    q = {"engine": "rules/template", "state": "fallback", "detail": "deterministic templates over the committed state"}
    if use_model:
        try:
            with safehttp.fetch("GET", QWEN_URL + "/health", timeout=1.5) as r:
                ok = r.status == 200
        except (urllib.error.URLError, TimeoutError, OSError):
            ok = False
        q = {"engine": "Qwen3.5-4B (local llama-server)", "state": "ready" if ok else "unavailable",
             "detail": "free-form questions; core questions use grounded templates" if ok else "model server not answering — templates only"}
    from . import distil_status as DS
    label = None
    if use_model and q["state"] == "ready":
        try:
            with safehttp.fetch("GET", QWEN_URL + "/v1/models", timeout=1.5) as r:
                label = (r.json().get("data") or [{}])[0].get("id")
        except (urllib.error.URLError, TimeoutError, OSError, ValueError):
            label = None
    ds = DS.status(label)
    if label:
        q["engine"] = f"{label} (local llama-server)"
    return {"qwen": q, "distil": {"state": ds["state"], "detail": ds["detail"], "artifact": "sweep-distil-4b-lora-f16.gguf" if ds["state"] == "ready" else None},
            "voice": "local readback only where its engine is available (EN)"}


def classify(q: str) -> str:
    for name, rx in INTENTS:
        if rx.search(q or ""):
            return name
    return "free"


def facts(svc, session_uuid: str, at: int | None = None) -> dict:
    """Copy of ONE committed operational snapshot (v10 projection) — the same one the map, counters and handoff read."""
    s = svc._existing(session_uuid)
    v = svc.view(s.uuid, at)                                   # copied under the lock inside view(); `at` = explicit replay revision
    with svc.lock:
        names = [z["name"] for z in s.manifest["zones"]]
        legacy_view = svc.protocols.view(s)
        unverified = svc.protocols.unverified(s)
    zs = v["zones"]
    ins = lambda i: zs[i]["inspection"]                                                   # noqa: E731
    pol = v["policy"]
    ev = {z["slot"]: [e["report_id"] for e in z["evidence"] if e.get("report_id")][:3] for z in zs}
    return {"venue": s.manifest["name"], "names": names, "n": len(names), "mode": v["mode"], "phase": v["phase"], "view": legacy_view, "policy": pol,
            "clear": [i for i in range(len(zs)) if ins(i) == "REPORTED_CLEAR"], "person": [i for i in range(len(zs)) if ins(i) == "PERSON_INSIDE"],
            "locked": [i for i in range(len(zs)) if ins(i) == "UNCONFIRMED"],
            "unchecked": [i for i in range(len(zs)) if ins(i) == "NO_REPORT"], "smoke": [z["slot"] for z in zs if z["smoke"]],
            "door_locked": [z["slot"] for z in zs if z["door"] == "LOCKED"], "evidence": ev,
            "pending": v["pending"], "unverified": unverified, "op_rev": v["op_rev"], "revision": v["revision"], "_uuid": s.uuid,
            "routes": {"goal": pol["goal"], "targets": pol.get("targets") or []},
            "zones": zs, "ids": [z["id"] for z in s.manifest["zones"]], "aliases": [[z["name"].lower(), *[a.lower() for a in z["aliases"]]] for z in s.manifest["zones"]],
            "replay": v.get("replay", False), "at": v.get("at")}


def _names(f, xs, k=4):
    xs = list(xs); out = ", ".join(f["names"][i] for i in xs[:k])
    return out + (f" +{len(xs) - k}" if len(xs) > k else "")


def _counts(f, lang):
    c, b, p, u = len(f["clear"]), len(f["locked"]), len(f["person"]), len(f["unchecked"])
    if lang == "ru":
        return f"Человек: {p} · Перепроверить: {b} · Доложено чисто: {c} · Нет доклада: {u} (из {f['n']})"
    return f"Person reported {p} · Recheck required {b} · Reported clear {c} · No report {u} (of {f['n']})"


def _next(f, lang):
    """Deterministic next action from backend truth."""
    ru = lang == "ru"
    if f["pending"]:
        r = f["pending"][0]
        return ({"action": "review_responder", "slot": r["slot"], "id": r["id"]},
                f"Рассмотрите неподписанный возврат спасателя «{r['transcript']}»: подтвердить (→ перепроверка) или отклонить." if ru
                else f"Review the unsigned responder return “{r['transcript']}”: confirm (→ recheck required) or dismiss.")
    if f["person"]:
        i = f["person"][0]
        return ({"action": "open_room", "slot": i},
                f"Человек в {f['names'][i]}: назначьте спасателя, передайте подписанный снимок, затем рассмотрите его возврат." if ru
                else f"Person reported in {f['names'][i]}: assign a responder, share the signed snapshot, then review their return.")
    if f["unverified"]:
        t = f["unverified"][0]["name"]
        return ({"action": "checklist", "id": f["unverified"][0]["id"]},
                f"Отметьте обязательную задачу: {t}." if ru else f"Tick the mandatory task: {t}.")
    order = [i for i in (f["policy"].get("priority") or []) if i in f["unchecked"]] + f["unchecked"]
    if order:
        i = order[0]
        return ({"action": "open_room", "slot": i},
                f"Следующая проверка: {f['names'][i]} (нет доклада). Запишите доклад или используйте действия комнаты." if ru
                else f"Check {f['names'][i]} next (no report yet): record a report or use the room actions.")
    return ({"action": "finish"}, "У всех зон есть доклад. Откройте «Проверить и завершить»." if ru else "Every zone has a report. Open Review & finish.")


def _where(f, lang):
    """Movement guidance rendered only from the validated policy result (backend templates + room IDs), never invented."""
    ru = lang == "ru"; pol = f["policy"]; g = pol["goal"]; nm = f["names"]
    sim = " Пути и цели — учебная (смоделированная) топология, не проверенная площадкой." if ru else " Paths and targets come from a simulated demo topology, not venue-reviewed."
    if pol.get("provenance") == "NO_TOPOLOGY":
        return "Для этого плана нет операционной топологии: пути и цели недоступны." if ru else "This plan has no operational topology: paths and targets are unavailable."
    if g == "hold":
        return ("Активные толчки: указания на перемещение подавлены (лечь, закрыться, держаться)." if ru
                else "Active shaking: movement guidance is suppressed (drop, cover, hold on).")
    if g == "inspect":
        pri = pol.get("priority") or []
        tail = (f" Сначала: {_names(f, pri)}." if ru else f" First: {_names(f, pri)}.") if pri else ""
        return ("В этом режиме нет путей эвакуации: задаются приоритеты проверки." if ru else "This mode sets inspection priorities, not movement paths.") + tail
    src = f["person"][0] if f["person"] else None
    if g == "shelter" and not pol.get("targets"):
        r = pol["by_source"].get("0", {})
        return (("Нет доступной цели укрытия: " if ru else "No eligible shelter target: ") + r.get("reason", "")) + sim
    if src is None:
        if g == "shelter":
            return (f"Назначенные (смоделированные) цели укрытия: {_names(f, pol['targets'])}." if ru
                    else f"Simulated designated shelter targets: {_names(f, pol['targets'])}.") + sim
        ex = ", ".join(x["label"] for x in pol.get("exits", []))
        return (f"Выходы в учебном профиле: {ex}. Выберите комнату, чтобы увидеть путь." if ru else f"Exits in the demo profile: {ex}. Select a room to see its path.") + sim
    r = pol["by_source"].get(str(src), {})
    if r.get("status") in ("SIMULATED_PATH", "CONDITIONAL_PATH", "STALE_CONTEXT"):
        route = " → ".join(nm[z] for z in r["zones"])
        end = next((x["label"] for x in pol.get("exits", []) if x["id"] == r.get("end")), None) if isinstance(r.get("end"), str) else None
        base = (f"Путь для {nm[src]} ({r['status']}): {route}" + (f" → {end}" if end else "") + "." if ru
                else f"Path for {nm[src]} ({r['status']}): {route}" + (f" → {end}" if end else "") + ".")
        if r.get("unchecked"):
            base += (f" Проходит через комнаты без доклада «чисто»: {_names(f, r['unchecked'])}." if ru else f" It crosses rooms without a clear report: {_names(f, r['unchecked'])}.")
        return base + sim
    return ((f"Для {nm[src]} нет пути: " if ru else f"No path for {nm[src]}: ") + r.get("reason", r.get("status", ""))) + sim


def _status(f, lang):
    ru = lang == "ru"; m = MODE_LABEL[lang][f["mode"]]
    out = [f"{m} · {_counts(f, lang)}."]
    if f["person"]:
        out.append((f"Человек внутри: {_names(f, f['person'])}." if ru else f"Person reported inside: {_names(f, f['person'])}."))
    if f["smoke"]:
        out.append((f"Дым: {_names(f, f['smoke'])}." if ru else f"Smoke: {_names(f, f['smoke'])}."))
    if f["unchecked"]:
        out.append((f"Не проверено ({len(f['unchecked'])}): {_names(f, f['unchecked'])} — статус неизвестен, это не «безопасно»." if ru
                    else f"Not checked yet ({len(f['unchecked'])}): {_names(f, f['unchecked'])} — unknown, not safe."))
    return " ".join(out)


def _offline(lang):
    if lang == "ru":
        return ("SWEEP работает без интернета: речь распознаёт локальный Whisper, доклад разбирает локальная Qwen3.5-4B и правила, журнал пишется в chDB на этом компьютере. "
                "Карта уходит на телефон звуком или QR-кодом (подписанный кадр 0x05, 15 минут), без сети. Комната зеленеет только по точным словам доклада.")
    return ("SWEEP runs with no internet: local Whisper transcribes, local Qwen3.5-4B plus rules parse the report, and chDB journals it on this machine. "
            "The map reaches phones by sound or QR (signed 0x05 frame, valid 15 min) — no network. A room turns green only from the exact spoken words.")


def _qwen(question: str, f: dict, lang: str, timeout: float = 8.0) -> str | None:
    compact = {"venue": f["venue"], "mode": f["mode"], "phase": f["phase"], "reported_clear": [f["names"][i] for i in f["clear"]],
               "person_inside": [f["names"][i] for i in f["person"]], "blocked_or_recheck": [f["names"][i] for i in f["locked"]],
               "not_checked_unknown": [f["names"][i] for i in f["unchecked"]], "smoke": [f["names"][i] for i in f["smoke"]],
               "route_goal": f["policy"]["goal"], "route_targets": [f["names"][i] for i in f["policy"].get("targets") or []],
               "door_locked": [f["names"][i] for i in f["door_locked"]], "topology": "simulated demo profile (not venue-reviewed)",
               "pending_responder_reports": [r["transcript"] for r in f["pending"]]}
    sysmsg = ("You are the offline assistant of an emergency room-sweep console. Answer in " + ("Russian" if lang == "ru" else "English") +
              " in 2-4 short sentences using ONLY the JSON facts. Rooms in not_checked_unknown are unknown: never call them safe, empty or clear. "
              "Do not invent rooms, people or routes.")
    body = {"messages": [{"role": "system", "content": sysmsg}, {"role": "user", "content": "FACTS: " + json.dumps(compact, ensure_ascii=False) + "\nQUESTION: " + question}],
            "temperature": 0.15, "max_tokens": 160, "stream": False, "chat_template_kwargs": {"enable_thinking": False}}
    try:
        with safehttp.fetch("POST", QWEN_URL + "/v1/chat/completions", data=json.dumps(body).encode(),
                            headers={"Content-Type": "application/json"}, timeout=timeout) as r:
            txt = json.loads(r.read().decode())["choices"][0]["message"]["content"].strip()
    except (urllib.error.URLError, TimeoutError, OSError, KeyError, ValueError):
        return None
    txt = re.sub(r"<think>.*?</think>", "", txt, flags=re.S).strip()
    if not txt:
        return None
    for sent in re.split(r"(?<=[.!?])\s+", txt):           # hard rule: an unchecked room is never described as safe
        if SAFE_WORDS.search(sent) and any(f["names"][i].lower() in sent.lower() for i in f["unchecked"]):
            return None
    return txt


def answer(svc, session_uuid: str, question: str, lang: str = "en", use_model: bool = True, at: int | None = None) -> dict:
    if lang not in ("en", "ru"):
        lang = "en"
    if not isinstance(question, str) or not question.strip() or len(question) > 600:
        from .service import ApiError
        raise ApiError(422, "question must be 1..600 chars")
    t0 = time.time()
    f = facts(svc, session_uuid, at)                          # copy under the lock; the lock is released here
    kind = classify(question)
    cta, nxt = _next(f, lang)
    focus = sorted(set(f["person"] + f["smoke"] + ([cta["slot"]] if isinstance(cta.get("slot"), int) else [])))
    linked = None
    if kind == "help":
        text, linked = _help(svc, f, lang); src = "template"
    elif kind == "why":
        text, linked = _why(f, question, lang); src = "template"
    elif kind == "changed":
        text, linked = _changed(svc, f, question, lang); src = "template"
    elif kind == "status":
        text, src = _status(f, lang), "template"
    elif kind == "where":
        text, src = _where(f, lang), "template"
        r = f["policy"]["by_source"].get(str(f["person"][0])) if f["person"] else None
        focus = sorted(set(focus + ((r or {}).get("zones") or []) + (f["policy"].get("targets") or [])))
    elif kind == "next":
        text, src = nxt, "template"
    elif kind == "offline":
        text, src = _offline(lang), "template"
    else:
        text = _qwen(question, f, lang) if use_model else None
        src = "qwen" if text else "fallback"
        if not text:
            text = _status(f, lang) + " " + nxt
    live = svc._existing(session_uuid).op_rev                  # no lock-step assertion: a concurrent report only marks this answer stale
    voice_note = None if lang == "en" else "Локальная озвучка (Phonon) проверена только для EN — ответ показан текстом"
    return {"answer": text, "lang": lang, "kind": kind, "source": src, "model": "Qwen3.5-4B (local llama-server)" if src == "qwen" else "deterministic template",
            "focus_slots": focus if linked is None else linked, "cta": {**cta, "text": nxt}, "evidence": {str(i): f["evidence"].get(i, []) for i in focus},
            "linked_rooms": [{"slot": i, "id": f["ids"][i], "name": f["names"][i], "state": f["zones"][i]["inspection"], "door": f["zones"][i]["door"],
                              "smoke": f["zones"][i]["smoke"], "quotes": _quotes(f, i)} for i in (linked if linked is not None else focus)],
            "replay": f["replay"], "as_of": f["at"], "read_only": True, "backend": backend_state(use_model),
            "op_rev": f["op_rev"], "snapshot_op_rev": f["op_rev"], "live_op_rev": live, "stale": live != f["op_rev"],
            "voice": "local-en" if lang == "en" else None, "voice_note": voice_note, "ms": round((time.time() - t0) * 1000, 1)}
