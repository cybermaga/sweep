"""After the drill, connected and explicitly confirmed: an anonymised summary of the applied revisions → Google Gemini →
a structured review of evacuation bottlenecks. Never during an incident (the server requires allow_egress under LOCAL_ONLY).

What leaves the Mac: room names, statuses, door states, report timings and read-back outcomes. What never leaves:
audio, transcripts, callsigns, device IDs, tokens, signer keys, incident UUID.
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


def build_summary(state: dict, items: list[dict]) -> dict:
    names = {z["slot"]: z["name"] for z in state["manifest"]["zones"]}
    zs = state["zones_state"]
    t0 = min((t for t in (_t(i.get("received_at")) for i in items) if t), default=None)
    reports = []
    for i in sorted(items, key=lambda x: x.get("received_at") or ""):
        sp, dec = i.get("speaker") or {}, i.get("decision") or {}
        rec, ans, dect = _t(i.get("received_at")), _t(sp.get("answered_at")), _t(dec.get("at") if isinstance(dec, dict) else None)
        reports.append({"t_s": round(rec - t0, 1) if rec and t0 else None, "status": i.get("status"), "priority": i.get("priority"),
                        "rooms": [names.get(s, "?") for s in i.get("rooms_named") or []],
                        "proposed": [{"room": r.get("name"), "to": r.get("after")} for r in ((i.get("proposal") or {}).get("items") or [])],
                        "readback": sp.get("state"), "readback_s": round(ans - rec, 1) if ans and rec else None,
                        "decision_s": round(dect - rec, 1) if dect and rec else None, "applied_rev": i.get("applied_op_rev")})
    return {"site": state["manifest"]["name"], "rooms": len(zs), "op_rev": state["op_rev"], "mode": state.get("mode"),
            "final": [{"room": names[z["slot"]], "inspection": z.get("inspection_status"), "door": z.get("door_access"),
                       "hazard": z.get("hazard")} for z in zs],
            "reports": reports}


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
    known = {f["room"] for f in summary["final"]}
    for b in review["bottlenecks"]:                                  # never show a room that is not on this floor as fact
        b["room_on_floor"] = b.get("room") in known
    return {"model": model, "review": review, "sent_fields": sorted(summary.keys()), "label": "AI draft for the responsible person · not legal advice"}
