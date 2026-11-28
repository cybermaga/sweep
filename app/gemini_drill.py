"""After the drill, connected and explicitly confirmed: an anonymised summary of the applied revisions → Google Gemini →
a structured review of evacuation bottlenecks. Never during an incident (the server requires allow_egress under LOCAL_ONLY).

What leaves the Mac (allowlist): neutral room codes R01…, statuses, door states, relative timings and read-back outcomes.
What never leaves: site and room names, audio, transcripts, callsigns, device IDs, tokens, signer keys, incident UUID.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import urllib.error  # noqa: F401  (HTTPError raised by safehttp)
import urllib.parse  # noqa: F401

from . import floorplan as FP
from . import safehttp

SCHEMA = {"type": "OBJECT", "required": ["summary", "bottlenecks", "recommendations"], "properties": {
    "summary": {"type": "STRING"},
    "bottlenecks": {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["room", "issue", "evidence"], "properties": {
        "room": {"type": "STRING"}, "issue": {"type": "STRING"}, "evidence": {"type": "STRING"}}}},
    "recommendations": {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["action", "basis"], "properties": {
        "action": {"type": "STRING"}, "basis": {"type": "STRING"}}}},
    "spoken_briefing": {"type": "STRING"}}}

PROMPT = ("You review a workplace evacuation drill in Germany from an anonymised log. Identify bottlenecks: locked doors, rooms "
          "never reported, rooms needing recheck, persons inside, slow read-back confirmations, slow coordinator decisions. Use only "
          "the data given; never invent rooms, times or people. For each recommendation give its basis as one of: "
          "'ArbSchG §10 (emergency measures)', 'ASR A2.3 (escape routes, exercises)', 'ArbStättV §4(4)', or 'drill data only'. "
          "This is a draft for the responsible person, not legal advice. Add a two-sentence spoken_briefing in plain English.")


def _t(iso: str | None) -> float | None:
    try:
        return dt.datetime.fromisoformat(str(iso).replace("Z", "+00:00")).timestamp()
    except (TypeError, ValueError):
        return None


def build_summary(state: dict, items: list[dict]) -> tuple[dict, dict]:
    """Outbound payload built from an allowlist: neutral room codes (R01…), statuses, door states, relative timings and
    read-back outcomes. Returns (outbound, local_map); the code → room-name map never leaves the Mac. Pseudonymised, not
    proven anonymous: timings and floor structure could still be linked by someone who knows the drill."""
    zones = state["manifest"]["zones"]
    code = {z["slot"]: f"R{i + 1:02d}" for i, z in enumerate(zones)}
    local_map = {code[z["slot"]]: z["name"] for z in zones}
    if state["manifest"].get("name"):
        local_map["SITE"] = str(state["manifest"]["name"])
    ins_ok = {"NO_REPORT", "REPORTED_CLEAR", "UNCONFIRMED", "PERSON_INSIDE"}
    door_ok = {"UNKNOWN", "ACCESSIBLE", "LOCKED"}
    t0 = min((t for t in (_t(i.get("received_at")) for i in items) if t), default=None)
    reports = []
    for i in sorted(items, key=lambda x: x.get("received_at") or ""):
        sp, dec = i.get("speaker") or {}, i.get("decision") or {}
        rec, ans, dect = _t(i.get("received_at")), _t(sp.get("answered_at")), _t(dec.get("at") if isinstance(dec, dict) else None)
        prop = []
        for r in ((i.get("proposal") or {}).get("items") or []):
            after = r.get("after") or {}
            prop.append({"room": code.get(r.get("slot"), "R??"), "inspection": after.get("inspection") if after.get("inspection") in ins_ok else None,
                         "door": after.get("door") if after.get("door") in door_ok else None, "smoke": bool(after.get("smoke"))})
        reports.append({"t_s": round(rec - t0, 1) if rec and t0 else None, "status": str(i.get("status") or "")[:24], "priority": str(i.get("priority") or "")[:3],
                        "rooms": [code.get(s, "R??") for s in i.get("rooms_named") or []], "proposed": prop,
                        "readback": sp.get("state") if sp.get("state") in ("awaiting", "confirmed", "rejected") else None,
                        "readback_s": round(ans - rec, 1) if ans and rec else None,
                        "decision_s": round(dect - rec, 1) if dect and rec else None,
                        "applied_rev": i.get("applied_op_rev") if isinstance(i.get("applied_op_rev"), int) else None})
    outbound = {"site": "SITE", "rooms": len(zones), "op_rev": int(state["op_rev"]), "mode": str(state.get("mode") or "none")[:24],
                "final": [{"room": code[z["slot"]], "inspection": z.get("inspection_status") if z.get("inspection_status") in ins_ok else None,
                           "door": z.get("door_access") if z.get("door_access") in door_ok else None, "hazard": z.get("hazard") if z.get("hazard") in (None, "SMOKE") else None}
                          for z in state["zones_state"]],
                "reports": reports}
    return outbound, local_map


def _room_on_floor(raw_room: str, local_map: dict) -> bool:
    import re as _re
    s = str(raw_room or "").strip()
    if not s:
        return False
    if s in local_map:
        return True
    codes = _re.findall(r"\bR\d{2}\b", s)
    if not codes or not all(c in local_map for c in codes):
        return False
    rest = _re.sub(r"\bR\d{2}\b", "", s)
    return not _re.search(r"[A-Za-z0-9]", rest)


def localise(review: dict, local_map: dict) -> dict:
    """Map the neutral room codes in Gemini's answer back to this floor's names, on this Mac only."""
    import re as _re
    sub = lambda txt: _re.sub(r"\b(?:R\d{2}|SITE)\b", lambda m: local_map.get(m.group(0), m.group(0)), str(txt))
    out = {"summary": sub(review.get("summary", "")), "spoken_briefing": sub(review.get("spoken_briefing", "")),
           "bottlenecks": [{**b, "room": sub(b.get("room", "")), "issue": sub(b.get("issue", "")), "evidence": sub(b.get("evidence", "")),
                            "room_on_floor": _room_on_floor(b.get("room", ""), local_map)} for b in review.get("bottlenecks", [])],
           "recommendations": [{**r, "action": sub(r.get("action", ""))} for r in review.get("recommendations", [])]}
    return out


def analyze(summary: dict, env=None) -> dict:
    env = env if env is not None else os.environ
    key = env.get("GEMINI_API_KEY")
    if not key:
        raise FP.PlanError("GEMINI_API_KEY is not set")
    model = env.get("GEMINI_MODEL") or FP.GEMINI_MODEL
    body = {"contents": [{"parts": [{"text": PROMPT + "\n\nDRILL LOG (JSON):\n" + json.dumps(summary, ensure_ascii=False)}]}],
            "generationConfig": {"responseMimeType": "application/json", "responseSchema": SCHEMA, "temperature": 0}}
    with safehttp.fetch("POST", f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                        data=json.dumps(body).encode(), headers={"Content-Type": "application/json", "x-goog-api-key": key},
                        timeout=60, allowed_hosts=["generativelanguage.googleapis.com"]) as r:
        out = json.loads(r.read())
    text = out["candidates"][0]["content"]["parts"][0]["text"]
    review = json.loads(text)
    if not isinstance(review, dict) or not all(k in review for k in ("summary", "bottlenecks", "recommendations")):
        raise FP.PlanError("Gemini returned an incomplete review")
    return {"model": model, "review": review, "sent_fields": sorted(summary.keys()), "label": "AI draft for the responsible person · not legal advice"}
