"""The page-aware copilot is read-only: fixed intents per page, platform notes without an incident, no map changes."""
import io
import json

import pytest

from app import assistant as A
from test_v10_rebuild import new


def test_platform_notes_answer_without_an_incident():
    r = A.page_answer(None, None, "start", None, "how does the airplane handoff work?")
    assert "Ed25519" in r["answer"] and r["source"].startswith("platform notes")
    assert A.page_answer(None, None, "start", "now", None)["answer"].startswith("No incident is open")
    assert A._know("zzz") == A.OVERVIEW


def test_every_page_intent_answers_from_the_snapshot_and_never_changes_it(svc):
    u = new(svc, "kalle-code-1og-full"); s = svc.sessions[u]
    before = (s.op_rev, json.dumps(s.state, sort_keys=True))
    for page, intents in A.PAGE_INTENTS.items():
        for intent in intents:
            r = A.page_answer(svc, u, page, intent, None, {"incident_cloud_calls": 0, "egress_policy": "LOCAL_ONLY"})
            assert r["answer"] and isinstance(r["actions"], list) and r["page"] == page
    assert "39 of 39 rooms are still unchecked" in A.page_answer(svc, u, "console", "now", None)["answer"]
    assert "LOCAL_ONLY confirmed" in A.page_answer(svc, u, "evidence", "ready", None, {"incident_cloud_calls": 0, "egress_policy": "LOCAL_ONLY"})["answer"]
    assert (s.op_rev, json.dumps(s.state, sort_keys=True)) == before
    with pytest.raises(Exception):
        A.page_answer(svc, u, "evidence", "now", None)


@pytest.mark.parametrize("lang,question", [("en", "What should I click next?"), ("de", "Was sollte ich als Nächstes öffnen?")])
def test_evidence_next_uses_record_and_human_check_actions(svc, lang, question):
    u = new(svc, "kalle-code-1og-full")
    before = json.dumps(svc.state(u), sort_keys=True)
    for intent, q in [("next", None), (None, question)]:
        result = A.page_answer(svc, u, "evidence", intent, q, lang=lang)
        assert [a["href"] for a in result["actions"]] == ["#prep", "#obligations"]
        assert all("slot" not in a for a in result["actions"])
        assert ("unsigned" if lang == "en" else "unsignierten") in result["answer"]
        assert "Oxygen" not in result["answer"]
    console = A.page_answer(svc, u, "console", "next", None, lang=lang)
    assert isinstance(console["actions"][0]["slot"], int)
    missing = A.page_answer(None, None, "evidence", "next", None, lang=lang)
    assert missing["actions"][0]["href"] == "/"
    assert ("No incident" if lang == "en" else "Kein Vorfall") in missing["answer"]
    assert json.dumps(svc.state(u), sort_keys=True) == before


def test_http_evidence_question_with_session_keeps_page_context(svc, monkeypatch):
    """Run the production HTTP methods without importing server's model/worker startup."""
    import ast
    import http.client
    import re
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from pathlib import Path
    from urllib.parse import urlparse
    from app.service import ApiError

    source = Path(__file__).resolve().parents[1] / "app/server.py"
    handler = next(n for n in ast.parse(source.read_text()).body if isinstance(n, ast.ClassDef) and n.name == "Handler")
    methods = [n for n in handler.body if isinstance(n, ast.FunctionDef) and n.name in {"do_POST", "_send", "_json", "_err", "_body", "_json_body"}]
    ns = {"json": json, "re": re, "urlparse": urlparse, "ApiError": ApiError,
          "SERVICE": svc, "QWEN": None, "SEC_HEADERS": {}, "health": lambda: {}}
    exec(compile(ast.Module(body=methods, type_ignores=[]), str(source), "exec"), ns)
    cls = type("CopilotHTTP", (BaseHTTPRequestHandler,), {**{n.name: ns[n.name] for n in methods}, "log_message": lambda *_args: None})
    monkeypatch.setattr(A, "answer", lambda *_a, **_kw: pytest.fail("Evidence question entered the room assistant"))
    u = new(svc, "kalle-code-1og-full")
    before = json.dumps(svc.state(u), sort_keys=True)
    with ThreadingHTTPServer(("127.0.0.1", 0), cls) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
        try:
            for lang, q in [("en", "What should I click next?"), ("de", "Was sollte ich als Nächstes öffnen?")]:
                for body in ({"intent": "next"}, {"question": q}):
                    client = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=4)
                    try:
                        client.request("POST", "/api/assistant", json.dumps({"page": "evidence", "session_uuid": u, "lang": lang, **body}), {"Content-Type": "application/json"})
                        response = client.getresponse(); result = json.loads(response.read())
                        assert response.status == 200
                        assert result["page"] == "evidence"
                        assert [a["href"] for a in result["actions"]] == ["#prep", "#obligations"]
                    finally:
                        client.close()
        finally:
            server.shutdown(); thread.join()
    assert json.dumps(svc.state(u), sort_keys=True) == before


def test_free_form_chat_uses_the_base_model_and_rejects_extraction_json(svc, monkeypatch):
    session = new(svc, "kalle-code-1og-full")
    question = "Which rooms still have no report?"
    prose = "Oxygen Terrace still has no report."
    replies = iter([prose, '  {"items": []}', "<think>checking</think> []", '```json\n{"items": []}\n```'])

    def completion(method, url, *, data, headers, timeout):
        assert method == "POST" and url == A.QWEN_URL + "/v1/chat/completions"
        body = json.loads(data)
        assert body["lora"] == [{"id": 0, "scale": 0.0}]
        assert question in body["messages"][-1]["content"]
        msg = {"choices": [{"message": {"content": next(replies)}}]}
        return io.BytesIO(json.dumps(msg).encode())

    monkeypatch.setattr(A.safehttp, "fetch", completion)
    monkeypatch.setattr(A, "backend_state", lambda use_model: {})
    for source in ("qwen", "fallback", "fallback", "fallback"):
        result = A.answer(svc, session, question)
        assert result["source"] == source
        if source == "qwen":
            assert result["answer"] == prose
        else:
            assert "39" in result["answer"] and "Oxygen Terrace" in result["answer"]
        assert result["read_only"]
