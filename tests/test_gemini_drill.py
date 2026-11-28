"""Gemini drill review: the summary carries no audio, transcripts, callsigns, device IDs or incident UUID; the server endpoint
refuses without explicit egress under LOCAL_ONLY; a response is schema-checked and rooms not on the floor are flagged."""
import json

import pytest

from app import gemini_drill as G
from test_v10_rebuild import new
from test_variant_b import token, wait_status


def test_outbound_summary_is_an_allowlist_with_neutral_room_codes(svc):
    u = new(svc, "kalle-code-1og-full"); a = token(svc, u, "warden", "Alpha Maria Schmidt")
    ack = svc.inbox.submit(a, "gd-idem-000001", None, "Babylon A.1 is locked. Maria Schmidt is with me, call +49 170 1234567.")
    wait_status(svc, ack["report_id"], lambda i: i["status"] in ("PROPOSAL_READY", "NEEDS_REVIEW"))
    st = svc.state(u)
    st["manifest"] = {**st["manifest"], "name": "Office of Dr. Maria Schmidt", "zones": [{**z, "name": ("Maria Schmidt's office" if z["name"] == "Babylon A.1" else z["name"])} for z in st["manifest"]["zones"]]}
    out, local_map = G.build_summary(st, svc.inbox.coordinator_view(u)["items"])
    blob = json.dumps(out)
    for leaked in (u, "Alpha", "Maria", "Schmidt", "+49", "1234567", "Babylon", "Cantina", "Office of", a["device_id"], "transcript", "callsign", "device"):
        assert leaked not in blob, leaked
    assert out["site"] == "SITE" and out["rooms"] == 39 and out["reports"][0]["rooms"] == ["R24"]
    assert local_map["R24"] == "Maria Schmidt's office"                     # the map stays on this Mac
    back = G.localise({"summary": "Drill at SITE: R24 was locked", "bottlenecks": [
        {"room": "R24", "issue": "locked", "evidence": "R24 door"},
        {"room": "R01, R24", "issue": "never reported", "evidence": "R01 and R24"},
        {"room": "R01, Room 999", "issue": "mixed", "evidence": "x"},
    ], "recommendations": []}, local_map)
    assert back["summary"] == "Drill at Office of Dr. Maria Schmidt: Maria Schmidt's office was locked"
    assert [b["room_on_floor"] for b in back["bottlenecks"]] == [True, True, False]


def test_analyze_validates_and_flags_unknown_rooms(monkeypatch):
    summary = {"site": "SITE", "rooms": 1, "op_rev": 1, "final": [{"room": "R01", "inspection": "UNCONFIRMED", "door": "LOCKED"}], "reports": []}
    review = {"summary": "s", "bottlenecks": [{"room": "R01", "issue": "locked", "evidence": "door LOCKED"},
                                              {"room": "Room 999", "issue": "x", "evidence": "y"}], "recommendations": [{"action": "a", "basis": "ASR A2.3 (escape routes, exercises)"}]}
    sent = {}
    def fake(method, url, *, data=None, headers=None, timeout=None, allowed_hosts=None, **kw):
        sent["url"], sent["body"], sent["hosts"] = url, json.loads(data), allowed_hosts
        return G.safehttp.Response(200, {}, json.dumps({"candidates": [{"content": {"parts": [{"text": json.dumps(review)}]}}]}).encode())
    monkeypatch.setattr(G.safehttp, "fetch", fake)
    out = G.analyze(summary, {"GEMINI_API_KEY": "k", "GEMINI_MODEL": "gemini-3-flash-preview"})
    assert "gemini-3-flash-preview:generateContent" in sent["url"] and sent["body"]["generationConfig"]["responseSchema"] == G.SCHEMA
    assert sent["hosts"] == ["generativelanguage.googleapis.com"]
    loc = G.localise(out["review"], {"R01": "Babylon A.1"})
    assert [b["room_on_floor"] for b in loc["bottlenecks"]] == [True, False] and loc["bottlenecks"][0]["room"] == "Babylon A.1"
    with pytest.raises(G.FP.PlanError):
        G.analyze(summary, {})
