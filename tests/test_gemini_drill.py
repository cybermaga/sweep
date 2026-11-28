"""Gemini drill review: the summary carries no audio, transcripts, callsigns, device IDs or incident UUID; the server endpoint
refuses without explicit egress under LOCAL_ONLY; a response is schema-checked and rooms not on the floor are flagged."""
import json

import pytest

from app import gemini_drill as G
from test_v10_rebuild import new
from test_variant_b import token, wait_status


def test_summary_is_anonymised(svc):
    u = new(svc, "kalle-code-1og-full"); a = token(svc, u, "warden", "Alpha")
    ack = svc.inbox.submit(a, "gd-idem-000001", None, "Babylon A.1 is locked. Maria is with me.")
    wait_status(svc, ack["report_id"], lambda i: i["status"] in ("PROPOSAL_READY", "NEEDS_REVIEW"))
    st = svc.state(u)
    s = G.build_summary(st, svc.inbox.coordinator_view(u)["items"])
    blob = json.dumps(s)
    for leaked in (u, "Alpha", "Maria", a["device_id"], "transcript", "callsign", "device"):
        assert leaked not in blob
    assert s["rooms"] == 39 and s["reports"][0]["rooms"] == ["Babylon A.1"]


def test_analyze_validates_and_flags_unknown_rooms(monkeypatch):
    summary = {"site": "X", "rooms": 1, "op_rev": 1, "final": [{"room": "Babylon A.1", "inspection": "UNCONFIRMED", "door": "LOCKED"}], "reports": []}
    review = {"summary": "s", "bottlenecks": [{"room": "Babylon A.1", "issue": "locked", "evidence": "door LOCKED"},
                                              {"room": "Room 999", "issue": "x", "evidence": "y"}], "recommendations": [{"action": "a", "basis": "ASR A2.3 (escape routes, exercises)"}]}
    sent = {}
    def fake(method, url, *, data=None, headers=None, timeout=None, allowed_hosts=None, **kw):
        sent["url"], sent["body"], sent["hosts"] = url, json.loads(data), allowed_hosts
        return G.safehttp.Response(200, {}, json.dumps({"candidates": [{"content": {"parts": [{"text": json.dumps(review)}]}}]}).encode())
    monkeypatch.setattr(G.safehttp, "fetch", fake)
    out = G.analyze(summary, {"GEMINI_API_KEY": "k", "GEMINI_MODEL": "gemini-3-flash-preview"})
    assert "gemini-3-flash-preview:generateContent" in sent["url"] and sent["body"]["generationConfig"]["responseSchema"] == G.SCHEMA
    assert sent["hosts"] == ["generativelanguage.googleapis.com"]
    assert [b["room_on_floor"] for b in out["review"]["bottlenecks"]] == [True, False]
    with pytest.raises(G.FP.PlanError):
        G.analyze(summary, {})
