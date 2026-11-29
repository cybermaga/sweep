"""Read-only, bounded offline operator assistant (EN + DE; legacy RU input support).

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
STATE_DE = {"NO_REPORT": "Keine Meldung", "REPORTED_CLEAR": "Als frei gemeldet", "UNCONFIRMED": "Erneute Prüfung nötig", "PERSON_INSIDE": "Person gemeldet"}
MODE_LABEL["de"] = {"none": "KONTROLLGANG", "fire": "FEUER & RAUCH", "earthquake": "ERDBEBEN", "shelter": "LUFTALARM / SCHUTZRAUM", "blackout": "STROMAUSFALL"}
INTENTS_DE = [(name, re.compile(pattern, re.I)) for name, pattern in [
    ("help", r"wer.*hilfe|braucht.*hilfe|jemand.*(eingeschlossen|gefangen)"),
    ("changed", r"was.*geändert|änderungen.*seit|seit.*version"),
    ("why", r"warum|weshalb"),
    ("offline", r"ohne.*internet|wie.*funktioniert|wie.*benutz"),
    ("next", r"nächst|was.*(tun|prüfen|klicken)"),
    ("where", r"wohin|wo.*(gehen|bewegen)|flucht|ausgang|schutzraum"),
    ("status", r"was.*(passiert|geschieht)|überblick|zusammenfassung|lage")]]
SAFE_WORDS = re.compile(SAFE_WORDS.pattern + r"|\b(sicher|leer|frei|geräumt|niemand)\b", re.I)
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
    z = f["zones"][i]; st = ((STATE_DE if lang == 'de' else (STATE_RU if lang == "ru" else STATE_EN)))[z["inspection"]]
    flags = ([(("Tür verschlossen" if lang == 'de' else ("дверь заперта" if lang == "ru" else "door locked")))] if z["door"] == "LOCKED" else []) + ([(("Rauch gemeldet" if lang == 'de' else ("дым" if lang == "ru" else "smoke reported")))] if z["smoke"] else [])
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
        parts.append((("Person gemeldet in: " if lang == 'de' else ("Доложено о людях: " if ru else "Person reported in: "))) + "; ".join(
            _room_line(f, i, lang) + (f" — «{q[0]['quote']}»" if (q := _quotes(f, i, 1)) else "") for i in rooms))
    if p1:
        parts.append(((f"Dringende ungeprüfte P1-Meldungen: {len(p1)}" if lang == 'de' else (f"Срочные непросмотренные доклады P1: {len(p1)}" if ru else f"Urgent unreviewed P1 reports: {len(p1)}"))) + " — " +
                     "; ".join(f"{x.get('callsign') or '?'}: “{(x.get('transcript') or (('Audio ohne Transkript' if lang == 'de' else ('аудио без расшифровки' if ru else 'audio, no transcript'))))[:90]}”" for x in p1[:3]))
    if not parts:
        parts.append(("Keine Person gemeldet und keine dringende Meldung offen. Das bedeutet nicht, dass ungeprüfte Räume leer sind." if lang == 'de' else ("Ни о ком не доложено, и срочных докладов нет. Это не значит, что непроверенные комнаты пусты." if ru else
                     "Nobody is reported, and there is no urgent report waiting. That does not mean unchecked rooms are empty.")))
    parts.append((("Noch ungeprüft: " if lang == 'de' else ("Не проверено: " if ru else "Still unchecked: "))) + str(len(f["unchecked"])) + ((" Räume." if lang == 'de' else (" комнат." if ru else " rooms."))))
    return " ".join(parts), rooms


def _why(f, q, lang):
    ru = lang == "ru"
    i = find_room(f, q)
    if i is None:
        return (("Nennen Sie den Raum, zum Beispiel: „Warum muss Babylon erneut geprüft werden?“" if lang == 'de' else ("Назовите комнату, например: «Почему Babylon на перепроверке?»" if ru else "Name the room, e.g. “Why is Babylon marked for recheck?”"))), []
    z = f["zones"][i]; qs = _quotes(f, i)
    if z["inspection"] == "NO_REPORT" and not qs:
        return (((f"{f['names'][i]}: noch keine Meldung — der Zustand ist unbekannt, nicht als sicher bestätigt." if lang == 'de' else (f"{f['names'][i]}: доклада ещё нет — состояние неизвестно, а не безопасно." if ru else f"{f['names'][i]}: no report yet — the state is unknown, not safe.")))), [i]
    reason = {"UNCONFIRMED": (("die übernommene Meldung bestätigt keine Raumkontrolle; eine erneute Prüfung ist erforderlich" if lang == 'de' else ("принятый доклад не подтверждает, что комнату осмотрели: нужна повторная проверка" if ru else "the accepted report does not confirm the room was searched, so it needs another check"))),
              "PERSON_INSIDE": (("eine übernommene Meldung nennt eine Person im Raum" if lang == 'de' else ("в принятом докладе есть человек в комнате" if ru else "an accepted report places a person in the room"))),
              "REPORTED_CLEAR": (("eine übernommene Meldung nennt den Raum und meldet ihn als frei" if lang == 'de' else ("принятый доклад называет комнату и говорит, что она чиста" if ru else "an accepted report names the room and says it is clear"))),
              "NO_REPORT": (("es liegt keine übernommene Meldung vor" if lang == 'de' else ("доклада нет" if ru else "there is no accepted report")))}[z["inspection"]]
    if z["door"] == "LOCKED":
        reason += (("; die Tür ist als verschlossen erfasst" if lang == 'de' else ("; дверь отмечена как запертая" if ru else "; the door is recorded as locked")))
    ev = " ".join(f"«{e['quote']}» ({e.get('callsign') or '?'}, {str(e.get('at') or '')[11:19]})" for e in qs[:2])
    head = _room_line(f, i, lang)
    return (f"{head}. {('Grund' if lang == 'de' else ('Причина' if ru else 'Why'))}: {reason}. {('Nachweis' if lang == 'de' else ('Доказательство' if ru else 'Evidence'))}: {ev or '—'} · {('Version' if lang == 'de' else ('ревизия' if ru else 'revision'))} op {f['op_rev']}."), [i]


def _changed(svc, f, q, lang):
    ru = lang == "ru"
    m = re.search(r"(?:rev(?:ision)?|op|ревизи[ия]|ревизии)\s*#?\s*(\d{1,6})", q, re.I) or re.search(r"(\d{1,6})", q)
    n = int(m.group(1)) if m else max(0, f["op_rev"] - 1)
    try:
        old = svc.view(f["_uuid"], n)
    except Exception:  # noqa: BLE001
        return ((f"Version op {n} ist nicht im Journal vorhanden." if lang == 'de' else (f"Ревизии op {n} нет в журнале." if ru else f"There is no revision op {n} in the log."))), []
    ch, rooms = [], []
    for a, b in zip(old["zones"], f["zones"]):
        if (a["inspection"], a["door"], a["smoke"]) != (b["inspection"], b["door"], b["smoke"]):
            i = b["slot"]; rooms.append(i)
            before = ((STATE_DE if lang == 'de' else (STATE_RU if ru else STATE_EN)))[a["inspection"]]
            q1 = _quotes(f, i, 1)
            rt = _retracted(f, i)
            ch.append(f"{f['names'][i]}: {before} → {_room_line(f, i, lang).split(': ', 1)[1]}" + (f" («{q1[0]['quote']}»)" if q1 else "")
                      + "".join(f" · {('von der meldenden Person zurückgenommen' if lang == 'de' else ('отозвано говорящим' if ru else 'retracted by the speaker'))}: «{r['quote']}» → «{r['superseded_by']}»" for r in rt[:1]))
    if not ch:
        return ((f"Zwischen op {old['op_rev']} und op {f['op_rev']} haben sich keine Raumangaben geändert." if lang == 'de' else (f"С op {old['op_rev']} до op {f['op_rev']} состояние комнат не менялось." if ru else f"No room facts changed between op {old['op_rev']} and op {f['op_rev']}."))), []
    return (((f"Änderungen von op {old['op_rev']} zu op {f['op_rev']}: " if lang == 'de' else (f"Изменения с op {old['op_rev']} до op {f['op_rev']}: " if ru else f"Changes from op {old['op_rev']} to op {f['op_rev']}: "))) + "; ".join(ch[:8]) + (f" +{len(ch) - 8}" if len(ch) > 8 else "")), rooms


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
    return {"qwen": q, "distil": {"state": ds["state"], "detail": ds["detail"], "artifact": "sweep-distil-4b-v3-lora-f16.gguf" if ds["state"] == "ready" else None},
            "voice": "local readback only where its engine is available (EN)"}


def classify(q: str) -> str:
    for name, rx in INTENTS_DE:
        if rx.search(q or ""):
            return name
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
    if lang == 'de':
        return f"Person gemeldet {len(f['person'])} · Erneut prüfen {len(f['locked'])} · Als frei gemeldet {len(f['clear'])} · Keine Meldung {len(f['unchecked'])} (von {f['n']})"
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
                (f"Unsignierte Rückmeldung der Einsatzkräfte „{r['transcript']}“ prüfen: bestätigen (→ erneute Prüfung) oder verwerfen." if lang == 'de' else (f"Рассмотрите неподписанный возврат спасателя «{r['transcript']}»: подтвердить (→ перепроверка) или отклонить." if ru
                else f"Review the unsigned responder return “{r['transcript']}”: confirm (→ recheck required) or dismiss.")))
    if f["person"]:
        i = f["person"][0]
        return ({"action": "open_room", "slot": i},
                (f"Person in {f['names'][i]} gemeldet: Einsatzkraft beauftragen, signierten Snapshot übergeben und anschließend die Rückmeldung prüfen." if lang == 'de' else (f"Человек в {f['names'][i]}: назначьте спасателя, передайте подписанный снимок, затем рассмотрите его возврат." if ru
                else f"Person reported in {f['names'][i]}: assign a responder, share the signed snapshot, then review their return.")))
    if f["unverified"]:
        t = f["unverified"][0]["name"]
        return ({"action": "checklist", "id": f["unverified"][0]["id"]},
                (f"Pflichtaufgabe abhaken: {t}." if lang == 'de' else (f"Отметьте обязательную задачу: {t}." if ru else f"Tick the mandatory task: {t}.")))
    order = [i for i in (f["policy"].get("priority") or []) if i in f["unchecked"]] + f["unchecked"]
    if order:
        i = order[0]
        return ({"action": "open_room", "slot": i},
                (f"Als Nächstes {f['names'][i]} prüfen (noch keine Meldung): Meldung erfassen oder Raumaktionen verwenden." if lang == 'de' else (f"Следующая проверка: {f['names'][i]} (нет доклада). Запишите доклад или используйте действия комнаты." if ru
                else f"Check {f['names'][i]} next (no report yet): record a report or use the room actions.")))
    return ({"action": "finish"}, ("Für jede Zone liegt eine Meldung vor. „Prüfen & abschließen“ öffnen." if lang == 'de' else ("У всех зон есть доклад. Откройте «Проверить и завершить»." if ru else "Every zone has a report. Open Review & finish.")))


def _where(f, lang):
    """Movement guidance rendered only from the validated policy result (backend templates + room IDs), never invented."""
    ru = lang == "ru"; pol = f["policy"]; g = pol["goal"]; nm = f["names"]
    sim = (" Wege und Ziele stammen aus einer simulierten Demo-Topologie, die nicht vor Ort geprüft wurde." if lang == 'de' else (" Пути и цели — учебная (смоделированная) топология, не проверенная площадкой." if ru else " Paths and targets come from a simulated demo topology, not venue-reviewed."))
    if pol.get("provenance") == "NO_TOPOLOGY":
        return ("Für diesen Plan fehlt die betriebliche Topologie: Wege und Ziele sind nicht verfügbar." if lang == 'de' else ("Для этого плана нет операционной топологии: пути и цели недоступны." if ru else "This plan has no operational topology: paths and targets are unavailable."))
    if g == "hold":
        return (("Aktive Erschütterungen: Keine Bewegungsanweisung (hinunter, Deckung suchen, festhalten)." if lang == 'de' else ("Активные толчки: указания на перемещение подавлены (лечь, закрыться, держаться)." if ru
                else "Active shaking: movement guidance is suppressed (drop, cover, hold on).")))
    if g == "inspect":
        pri = pol.get("priority") or []
        tail = ((f" Zuerst: {_names(f, pri)}." if lang == 'de' else (f" Сначала: {_names(f, pri)}." if ru else f" First: {_names(f, pri)}."))) if pri else ""
        return (("Dieser Modus legt Prüfprioritäten fest, keine Bewegungswege." if lang == 'de' else ("В этом режиме нет путей эвакуации: задаются приоритеты проверки." if ru else "This mode sets inspection priorities, not movement paths."))) + tail
    src = f["person"][0] if f["person"] else None
    if g == "shelter" and not pol.get("targets"):
        r = pol["by_source"].get("0", {})
        return ((("Kein geeignetes Schutzziel: " if lang == 'de' else ("Нет доступной цели укрытия: " if ru else "No eligible shelter target: "))) + r.get("reason", "")) + sim
    if src is None:
        if g == "shelter":
            return ((f"Simulierte ausgewiesene Schutzziele: {_names(f, pol['targets'])}." if lang == 'de' else (f"Назначенные (смоделированные) цели укрытия: {_names(f, pol['targets'])}." if ru
                    else f"Simulated designated shelter targets: {_names(f, pol['targets'])}."))) + sim
        ex = ", ".join(x["label"] for x in pol.get("exits", []))
        return ((f"Ausgänge im Demo-Profil: {ex}. Raum auswählen, um den Weg zu sehen." if lang == 'de' else (f"Выходы в учебном профиле: {ex}. Выберите комнату, чтобы увидеть путь." if ru else f"Exits in the demo profile: {ex}. Select a room to see its path."))) + sim
    r = pol["by_source"].get(str(src), {})
    if r.get("status") in ("SIMULATED_PATH", "CONDITIONAL_PATH", "STALE_CONTEXT"):
        route = " → ".join(nm[z] for z in r["zones"])
        end = next((x["label"] for x in pol.get("exits", []) if x["id"] == r.get("end")), None) if isinstance(r.get("end"), str) else None
        base = ((f"Weg für {nm[src]} ({r['status']}): {route}" + (f" → {end}" if end else "") + "." if lang == 'de' else (f"Путь для {nm[src]} ({r['status']}): {route}" + (f" → {end}" if end else "") + "." if ru
                else f"Path for {nm[src]} ({r['status']}): {route}" + (f" → {end}" if end else "") + ".")))
        if r.get("unchecked"):
            base += ((f" Der Weg führt durch Räume ohne Freimeldung: {_names(f, r['unchecked'])}." if lang == 'de' else (f" Проходит через комнаты без доклада «чисто»: {_names(f, r['unchecked'])}." if ru else f" It crosses rooms without a clear report: {_names(f, r['unchecked'])}.")))
        return base + sim
    return (((f"Kein Weg für {nm[src]}: " if lang == 'de' else (f"Для {nm[src]} нет пути: " if ru else f"No path for {nm[src]}: "))) + r.get("reason", r.get("status", ""))) + sim


def _status(f, lang):
    ru = lang == "ru"; m = MODE_LABEL[lang][f["mode"]]
    out = [f"{m} · {_counts(f, lang)}."]
    if f["person"]:
        out.append(((f"Person innen gemeldet: {_names(f, f['person'])}." if lang == 'de' else (f"Человек внутри: {_names(f, f['person'])}." if ru else f"Person reported inside: {_names(f, f['person'])}."))))
    if f["smoke"]:
        out.append(((f"Rauch: {_names(f, f['smoke'])}." if lang == 'de' else (f"Дым: {_names(f, f['smoke'])}." if ru else f"Smoke: {_names(f, f['smoke'])}."))))
    if f["unchecked"]:
        out.append(((f"Noch ungeprüft ({len(f['unchecked'])}): {_names(f, f['unchecked'])} — Zustand unbekannt, nicht als sicher bestätigt." if lang == 'de' else (f"Не проверено ({len(f['unchecked'])}): {_names(f, f['unchecked'])} — статус неизвестен, это не «безопасно»." if ru
                    else f"Not checked yet ({len(f['unchecked'])}): {_names(f, f['unchecked'])} — unknown, not safe."))))
    return " ".join(out)


def _offline(lang):
    if lang == 'de':
        return ("Whisper, Qwen, die Prüfregeln und das chDB-Journal laufen auf diesem Mac. Telefone benötigen eine Verbindung zum Mac; lokales WLAN benötigt kein Internet. "
                "Die öffentliche HTTPS-Brücke ist ein optionaler Internet-Tunnel. Ein vorbereitetes Telefon prüft signierte Snapshots auch im Flugmodus. Nur die Koordination übernimmt vorgeschlagene Raumänderungen.")
    if lang == "ru":
        return ("SWEEP работает без интернета: речь распознаёт локальный Whisper, доклад разбирает локальная Qwen3.5-4B и правила, журнал пишется в chDB на этом компьютере. "
                "Карта уходит на телефон звуком или QR-кодом (подписанный кадр 0x05, 15 минут), без сети. Комната зеленеет только по точным словам доклада.")
    return ("Phones report over local Wi-Fi. Whisper transcribes on this Mac. Qwen and the verifier keep the source quote. "
            "The speaker checks the read-back and the coordinator approves the change. chDB records it. "
            "In airplane mode a prepared phone verifies the signed floor QR. Sound carries compact sector statuses.")


def _qwen(question: str, f: dict, lang: str, timeout: float = 8.0) -> str | None:
    compact = {"venue": f["venue"], "mode": f["mode"], "phase": f["phase"], "reported_clear": [f["names"][i] for i in f["clear"]],
               "person_inside": [f["names"][i] for i in f["person"]], "blocked_or_recheck": [f["names"][i] for i in f["locked"]],
               "not_checked_count": len(f["unchecked"]),
               "not_checked_unknown": [f["names"][i] for i in f["unchecked"]], "smoke": [f["names"][i] for i in f["smoke"]],
               "route_goal": f["policy"]["goal"], "route_targets": [f["names"][i] for i in f["policy"].get("targets") or []],
               "door_locked": [f["names"][i] for i in f["door_locked"]], "topology": "simulated demo profile (not venue-reviewed)",
               "pending_responder_reports": [r["transcript"] for r in f["pending"]]}
    sysmsg = ("You are the offline assistant of an emergency room-sweep console. Answer in " + (("German" if lang == 'de' else ("Russian" if lang == "ru" else "English"))) +
              " in 2-4 short sentences using ONLY the JSON facts. Rooms in not_checked_unknown are unknown: never call them safe, empty or clear. "
              "Write plain prose. For a long room list, give the supplied count and up to three examples. "
              "Do not invent rooms, people or routes.")
    body = {"messages": [{"role": "system", "content": sysmsg}, {"role": "user", "content": "FACTS: " + json.dumps(compact, ensure_ascii=False) + "\nQUESTION: " + question}],
            "temperature": 0.15, "max_tokens": 160, "stream": False, "lora": [{"id": 0, "scale": 0.0}], "chat_template_kwargs": {"enable_thinking": False}}
    try:
        with safehttp.fetch("POST", QWEN_URL + "/v1/chat/completions", data=json.dumps(body).encode(),
                            headers={"Content-Type": "application/json"}, timeout=timeout) as r:
            txt = json.loads(r.read().decode())["choices"][0]["message"]["content"].strip()
    except (urllib.error.URLError, TimeoutError, OSError, KeyError, ValueError):
        return None
    txt = re.sub(r"<think>.*?</think>", "", txt, flags=re.S).strip()
    if not txt or txt.startswith(("{", "[", "```")):
        return None
    for sent in re.split(r"(?<=[.!?])\s+", txt):           # hard rule: an unchecked room is never described as safe
        if SAFE_WORDS.search(sent) and any(f["names"][i].lower() in sent.lower() for i in f["unchecked"]):
            return None
    return txt


def answer(svc, session_uuid: str, question: str, lang: str = "en", use_model: bool = True, at: int | None = None) -> dict:
    if lang not in ("en", "de", "ru"):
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
    voice_note = None if lang == "en" else ("Lokale Sprachausgabe (Phonon) ist nur für Englisch geprüft — Antwort als Text." if lang == 'de' else "Локальная озвучка (Phonon) проверена только для EN — ответ показан текстом")
    return {"answer": text, "lang": lang, "kind": kind, "source": src, "model": "Qwen3.5-4B (local llama-server)" if src == "qwen" else "deterministic template",
            "focus_slots": focus if linked is None else linked, "cta": {**cta, "text": nxt}, "evidence": {str(i): f["evidence"].get(i, []) for i in focus},
            "linked_rooms": [{"slot": i, "id": f["ids"][i], "name": f["names"][i], "state": f["zones"][i]["inspection"], "door": f["zones"][i]["door"],
                              "smoke": f["zones"][i]["smoke"], "quotes": _quotes(f, i)} for i in (linked if linked is not None else focus)],
            "replay": f["replay"], "as_of": f["at"], "read_only": True, "backend": backend_state(use_model),
            "op_rev": f["op_rev"], "snapshot_op_rev": f["op_rev"], "live_op_rev": live, "stale": live != f["op_rev"],
            "voice": "local-en" if lang == "en" else None, "voice_note": voice_note, "ms": round((time.time() - t0) * 1000, 1)}


# ====================================================================== page-aware copilot (read-only; fixed templates; no map writes)
PAGES = ("start", "console", "prepare", "evidence")
PAGE_INTENTS = {"evidence": ("explain", "ready", "next"), "start": ("now", "next", "handoff"), "console": ("now", "next", "handoff"), "prepare": ("now", "next", "handoff")}
KNOWLEDGE = [   # how the platform works, A to Z — fixed text checked against the implementation; matched by plain keywords
    (r"qr|scan|join|phone|iphone|radio", "A phone joins by scanning the QR in “iPhone radio · scan QR”. No app, no account. The page it opens is the field radio: hold to talk, release to send."),
    (r"offline|internet|wi-?fi|cloud|bridge", "Speech-to-text, the fine-tuned model, the read-back voice and the journal all run on this Mac. During an incident SWEEP makes no cloud AI calls. A phone reaches the Mac over the building Wi-Fi; the public HTTPS bridge is an optional internet tunnel for phones on other networks."),
    (r"read.?back|ask back|confirm|yes|no\b", "After every voice report the phone reads back what SWEEP understood and asks “Is that right?”. A “No” disputes that reading: the coordinator cannot apply it (the server answers 409)."),
    (r"apply|map change|who decides|coordinator", "Only the coordinator changes the map, by pressing Apply on a report. The model proposes; a person decides. Every Apply is one journal revision."),
    (r"airplane|handoff|rescuer|responder|signed|signature|ed25519|share", "Share the map: the rescuer opens the receiver once, then scans a freshly signed code. The phone checks the Ed25519 signature itself, even in airplane mode. A signed snapshot is valid for 15 minutes."),
    (r"lost|don.?t know|which room|photo|landmark|describe", "If someone does not know their room, the phone tells them to stay put and read the nearest door sign, offers a door-sign photo and a room photo for the coordinator, and matches described landmarks to rooms as choices. The coordinator confirms the room; the phone is told."),
    (r"first aid|112|bleed|burn|chok|breath", "When a report mentions bleeding, burns, choking, smoke or someone not breathing, the phone shows a fixed “112 & Workplace Emergency Reminder” card. It is a reminder, not a medical diagnosis."),
    (r"move|route|guidance|where can i", "“Where can I move right now?” answers from coordinator-approved facts only: it avoids smoke and locked doors, says plainly which rooms are unchecked, warns about unconfirmed smoke reports nearby and never invents a route."),
    (r"model|distil|fine.?tun|train|qwen|whisper|ai\b", "Whisper turns speech into text. A small Qwen model fine-tuned with Distil Labs turns the text into room facts (87.0% binding F1 vs 66.7% for the untuned model on a blind test). A fixed verifier checks every quote before anything is proposed."),
    (r"partner|sponsor|gemini|clickhouse|gradium|aikido", "Distil Labs: the fine-tuned report model. Gradium: the Phonon voice. ClickHouse: the embedded chDB journal and replay. Gemini: optional plan import and post-drill review, never during an incident. Aikido: the repository security scan. Signature verification and vector floor sheets are built into SWEEP."),
    (r"compliance|audit|law|arbschg|ai act|gdpr|nis2|evidence|record", "The Evidence page prepares an unsigned drill-record draft and maps technical evidence to German/EU rules (ArbSchG, ArbStättV/ASR A2.3, EU AI Act, NIS2, GDPR). Signed floor snapshots are separate. It is technical evidence for the employer and auditor, not a legal certificate."),
    (r"prepare|plan|building|floor plan|editor", "Prepare a building: photograph or choose a floor plan, SWEEP drafts the rooms on this Mac, you correct and approve them. Only an approved plan can be used for an incident."),
]
OVERVIEW = ("SWEEP shows which rooms nobody has checked. Phones send voice reports to this Mac; SWEEP asks back, the coordinator applies, "
            "and a signed map goes to rescuers — with no cloud during the incident. Ask me about the QR, the read-back, the handoff, the model or compliance.")


def _know(question: str) -> str:
    q = (question or "").lower()
    hits = [text for rx, text in KNOWLEDGE if re.search(rx, q)]
    return " ".join(hits[:2]) if hits else OVERVIEW


def _page_answer_en(svc, session_uuid, page: str, intent: str | None, question: str | None, health: dict | None = None, *, _snapshot=None, _snapshot_ready=False) -> dict:
    """A read-only answer for one page of the platform. Fixed sentences filled with the committed snapshot of the given incident (if any).
    Returns {answer, source, actions[]}; actions are links or UI targets the page may offer — the assistant itself never acts."""
    if page not in PAGES:
        page = "console"
    f = _snapshot
    if not _snapshot_ready and isinstance(session_uuid, str) and session_uuid:
        try:
            f = facts(svc, session_uuid)
        except Exception:  # noqa: BLE001 — an unknown or closed incident: answer about the platform only
            f = None
    h = health or {}
    calls, local = h.get("incident_cloud_calls"), h.get("egress_policy") == "LOCAL_ONLY"
    acts = []
    if intent is None:
        return {"answer": _know(question or ""), "source": "platform notes (fixed text)", "actions": acts, "page": page}
    if intent not in PAGE_INTENTS[page]:
        from .service import ApiError
        raise ApiError(422, "unknown intent for this page")
    if f is None:
        if page == "evidence" and intent == "next":
            return {"answer": "No incident was passed to this page. Open an incident in the console, then open its evidence report before preparing a drill record.",
                    "source": "platform notes (fixed text)", "actions": [{"label": "Open SWEEP", "href": "/"}], "page": page}
        base = {"now": "No incident is open on this screen. Open a drill to see the map with one pending voice report, or start a live incident on an approved building.",
                "next": "Press “Watch the 60-second demo” for the story, or “Open a drill” to try it: then “iPhone radio · scan QR” puts your phone on the radio.",
                "handoff": _know("offline handoff airplane"), "explain": _know("compliance"),
                "ready": "No incident was passed to this page, so there is nothing to check yet. Open the page from an incident (Compliance button in the console).",
                "next_ev": ""}
        text = base.get(intent) or OVERVIEW
        return {"answer": text, "source": "platform notes (fixed text)", "actions": acts, "page": page}
    n, checked = f["n"], f["n"] - len(f["unchecked"])
    pend = f.get("pending") or {}
    waiting = pend.get("count") if isinstance(pend, dict) else None
    if intent == "now":
        text = (f"{f['venue']}: {len(f['unchecked'])} of {n} rooms are still unchecked, {len(f['clear'])} reported clear, {len(f['locked'])} need a recheck, "
                f"{len(f['person'])} with a person reported. Revision {f['op_rev']}." + (f" {waiting} report(s) wait for the coordinator." if waiting else ""))
    elif page == "evidence" and intent == "next":
        text = ("Next: open “Prepare drill record” and create the unsigned draft. Review its preview and the remaining observer checks before printing. "
                "Legal applicability and missing human checks are listed under Obligations; the report does not certify compliance.")
        acts = [{"label": "Go to Prepare drill record", "href": "#prep"},
                {"label": "Review remaining human checks", "href": "#obligations"}]
    elif intent == "next":
        cta, nxt = _next(f, "en"); text = nxt
        if isinstance(cta.get("slot"), int):
            acts.append({"label": f"Open {f['names'][cta['slot']]}", "slot": cta["slot"]})
    elif intent == "handoff":
        text = _know("offline") + " " + _know("airplane handoff")
    elif intent == "explain":
        text = ("This page is the finished record of the exercise for the employer and the auditor. The table lists each German/EU rule, what SWEEP actually recorded for this incident, "
                "what was technically verified, and what a person still has to do. It is technical evidence, not a legal certificate.")
        acts.append({"label": "Go to the compliance table", "href": "#compliance"})
    elif intent == "ready":
        ok_cloud = local and calls == 0
        text = (f"Recorded for this incident: {checked} of {n} rooms have a report; revision {f['op_rev']}; cloud AI calls during incidents: {calls if calls is not None else 'not recorded'}"
                f"{' (LOCAL_ONLY confirmed)' if ok_cloud else ''}. Still missing: {len(f['unchecked'])} rooms without any report"
                + (f", {len(f['person'])} room(s) with a person reported" if f["person"] else "") + ". Legal applicability and an observer's judgement stay with the employer.")
        acts.append({"label": "See the drill record", "href": "#record"})
    return {"answer": text, "source": "this incident's committed snapshot + fixed templates", "actions": acts, "page": page, "op_rev": f["op_rev"]}


# German page explanations are fixed text, never model-generated operational facts.
KNOWLEDGE_DE = [
    (r"qr|scan|beitret|telefon|iphone|funk", "Ein Telefon tritt über den QR-Code unter „iPhone-Funk · QR scannen“ bei. Keine App, kein Konto. Zum Sprechen gedrückt halten und zum Senden loslassen."),
    (r"offline|internet|wlan|cloud|brücke", "Spracherkennung, Modell, Rückbestätigung und Journal laufen auf diesem Mac. Während eines Vorfalls gibt es keine Cloud-KI-Aufrufe. Telefone erreichen den Mac über das lokale WLAN; die öffentliche HTTPS-Brücke ist ein optionaler Internet-Tunnel."),
    (r"rückbestät|vorles|bestätig|ja|nein", "Das Telefon liest vor, was SWEEP verstanden hat, und fragt nach Bestätigung. Ein „Nein“ widerspricht der Lesart; die Koordination kann sie dann nicht übernehmen (HTTP 409)."),
    (r"übernehm|karte|entscheid|koordina", "Nur die Koordination ändert die Karte durch „Übernehmen“. Das Modell macht Vorschläge; ein Mensch entscheidet. Jede Übernahme erzeugt eine Journalversion."),
    (r"flugmodus|übergabe|einsatz|rett|signatur|ed25519", "Das Telefon der Einsatzkräfte wird einmal vorbereitet und scannt anschließend einen frisch signierten Code. Es prüft die Ed25519-Signatur selbst, auch im Flugmodus. Ein signierter Snapshot ist 15 Minuten gültig."),
    (r"verirrt|welcher raum|foto|merkmal|beschreib", "Bei unbekanntem Raum kann die Person das nächste Türschild lesen oder ein Türschild- beziehungsweise Raumfoto senden. Beschriebene Merkmale liefern Raumvorschläge. Die Koordination bestätigt den Raum; das Telefon erhält die Zuordnung."),
    (r"erste hilfe|112|blut|verbrenn|erstick|atm", "Bei entsprechenden Meldungen zeigt das Telefon eine feste Erinnerung an 112 und betriebliche Notfallmaßnahmen. Sie ist eine Erinnerung, keine medizinische Diagnose."),
    (r"bewegen|weg|route|wohin", "„Wohin kann ich mich bewegen?“ verwendet nur von der Koordination übernommene Angaben. Rauch und verschlossene Türen werden berücksichtigt, ungeprüfte Räume bleiben ausdrücklich ungeprüft. Unbestätigte Rauchmeldungen in der Nähe werden als solche angezeigt; fehlende Wege werden nicht erfunden."),
    (r"modell|distil|train|qwen|whisper|ki", "Whisper macht Sprache zu Text. Das mit Distil Labs nachtrainierte Qwen-Modell schlägt Raumangaben vor (87,0 % Binding-F1 gegenüber 66,7 % ohne Nachtraining im Blindtest). Ein fester Prüfer kontrolliert die Belegzitate."),
    (r"partner|sponsor|gemini|clickhouse|gradium|aikido", "Distil Labs: Meldungsmodell. Gradium: Phonon-Stimme. ClickHouse: lokales chDB-Journal und Replay. Gemini: optionaler Planimport und Auswertung nach der Übung. Aikido: Repository-Sicherheitsprüfung. Signaturprüfung und Vektorplan sind integrierte SWEEP-Funktionen."),
    (r"compliance|audit|gesetz|arbschg|ai act|dsgvo|gdpr|nis2|nachweis|protokoll", "Die Nachweisseite erstellt einen unsignierten Protokollentwurf und ordnet technische Nachweise deutschen und europäischen Anforderungen zu. Signierte Snapshots sind eine separate Funktion. Die Seite ist keine rechtliche Zertifizierung; Anwendbarkeit und fachliche Bewertung bleiben beim Verantwortlichen."),
    (r"vorbereit|plan|gebäude|editor", "Gebäude vorbereiten: Etagenplan fotografieren oder auswählen, vorgeschlagene Räume auf diesem Mac korrigieren und freigeben. Nur ein freigegebener Plan kann in einem Vorfall verwendet werden."),
]
OVERVIEW_DE = ("SWEEP zeigt, für welche Räume noch keine Meldung vorliegt. Telefone senden an diesen Mac; die Koordination prüft Vorschläge und übernimmt Änderungen. "
               "Ein vorbereiteter Empfänger kann einen signierten Snapshot offline prüfen. Fragen Sie nach Funk, Rückbestätigung, Übergabe, Modell oder Nachweisen.")


def _know_de(question: str) -> str:
    q = (question or "").lower()
    hits = [text for index, (pattern, text) in enumerate(KNOWLEDGE_DE)
            if re.search(pattern, q) or re.search(KNOWLEDGE[index][0], q)]
    return " ".join(hits[:2]) if hits else OVERVIEW_DE


def page_answer(svc, session_uuid, page: str, intent: str | None, question: str | None, health: dict | None = None, lang: str = "en") -> dict:
    """Same read-only page actions and snapshot semantics, with EN/DE presentation."""
    if page == "evidence" and intent is None and isinstance(question, str):
        if any(pattern.search(question) for name, pattern in INTENTS + INTENTS_DE if name == "next"):
            intent = "next"
    if lang != "de":
        return _page_answer_en(svc, session_uuid, page, intent, question, health)
    f = None
    if isinstance(session_uuid, str) and session_uuid:
        try:
            f = facts(svc, session_uuid)
        except Exception:  # noqa: BLE001 — same unavailable-incident behavior as the English page
            pass
    result = _page_answer_en(svc, session_uuid, page, intent, question, health, _snapshot=f, _snapshot_ready=True)
    result["lang"] = "de"
    if intent is None:
        result.update(answer=_know_de(question or ""), source="Plattformhinweise (fester Text)")
        return result
    if f is None:
        if page == "evidence" and intent == "next":
            result.update(answer="Kein Vorfall übergeben. Öffnen Sie einen Vorfall in der Konsole und anschließend dessen Nachweisbericht, bevor Sie das Übungsprotokoll erstellen.",
                          source="Plattformhinweise (fester Text)", actions=[{"label": "SWEEP öffnen", "href": "/"}])
            return result
        result["answer"] = {
            "now": "Auf dieser Seite ist kein Vorfall geöffnet. Öffnen Sie eine Übung oder starten Sie einen Vorfall auf einem freigegebenen Gebäude.",
            "next": "Öffnen Sie die kurze Demo oder eine Übung. Mit „iPhone-Funk · QR scannen“ verbinden Sie Ihr Telefon.",
            "handoff": _know_de("offline flugmodus übergabe"),
            "explain": _know_de("compliance"),
            "ready": "Kein Vorfall übergeben. Öffnen Sie die Nachweisseite über die Konsole eines Vorfalls, um dessen Angaben zu prüfen.",
        }.get(intent, OVERVIEW_DE)
        result["source"] = "Plattformhinweise (fester Text)"
        return result
    h = health or {}
    if intent == "now":
        result["answer"] = _status(f, "de") + f" Version {f['op_rev']}."
    elif page == "evidence" and intent == "next":
        result["answer"] = ("Öffnen Sie „Übungsprotokoll erstellen“ und erstellen Sie den unsignierten Entwurf. Prüfen Sie vor dem Drucken die Vorschau und die offenen Beobachterprüfungen. "
                            "Unter Pflichten stehen rechtliche Anwendbarkeit und verbleibende menschliche Prüfungen. Der Bericht ist keine Konformitätsbescheinigung.")
    elif intent == "next":
        _, result["answer"] = _next(f, "de")
    elif intent == "handoff":
        result["answer"] = _know_de("offline") + " " + _know_de("flugmodus übergabe")
    elif intent == "explain":
        result["answer"] = _know_de("compliance")
    elif intent == "ready":
        calls = h.get("incident_cloud_calls")
        local = h.get("egress_policy") == "LOCAL_ONLY" and calls == 0
        result["answer"] = (f"Erfasst: {f['n'] - len(f['unchecked'])} von {f['n']} Räumen mit Meldung; Version {f['op_rev']}; "
                            f"Cloud-KI-Aufrufe im Vorfall: {calls if calls is not None else 'nicht erfasst'}"
                            + (" (LOCAL_ONLY bestätigt)" if local else "")
                            + f". Noch ohne Meldung: {len(f['unchecked'])} Räume. Personen gemeldet: {len(f['person'])} Räume. "
                            "Rechtliche Anwendbarkeit und Bewertung durch Beobachtende bleiben beim Arbeitgeber.")
    for action in result["actions"]:
        if isinstance(action.get("slot"), int):
            action["label"] = f"{f['names'][action['slot']]} öffnen"
        else:
            action["label"] = {"#record": "Übungsprotokoll öffnen", "#compliance": "Compliance-Tabelle öffnen", "#prep": "Protokollerstellung öffnen", "#obligations": "Offene menschliche Prüfungen ansehen"}.get(action.get("href"), "Zurück zur Etage")
    result["source"] = "Übernommener Stand dieses Vorfalls + feste Vorlagen"
    return result
