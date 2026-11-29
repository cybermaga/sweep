"""German presentation preserves approved facts, read-only actions and conservative limits."""
import json
import re

import pytest

from app import assistant as A, guidance as G
from test_v10_rebuild import new


@pytest.mark.parametrize("mode,phase", [("none", None), ("fire", None), ("earthquake", "active_shaking"), ("shelter", None), ("blackout", None)])
def test_german_guidance_preserves_route_and_privacy(svc, mode, phase):
    u = new(svc, "delta-campus-12"); s = svc.sessions[u]
    svc.protocols.set(s, mode, phase)
    s.state[4]["inspection_status"] = "PERSON_INSIDE"
    s.state[3]["door_access"] = "LOCKED"
    s.hazards[2] = "SMOKE"
    before = (s.op_rev, json.dumps(s.state, sort_keys=True))
    for slot in range(s.n):
        en = G.build(svc, s, slot, "en", "occupant")
        de = G.build(svc, s, slot, "de", "occupant")
        facts = lambda r: {k: v for k, v in r.items() if k not in {"as_of", "basis", "headline", "advice", "warning"}}
        assert facts(de) == facts(en)
        assert "Koordination" in de["basis"] and de["headline"] != en["headline"]
        assert "PERSON_INSIDE" not in json.dumps(de)
        assert not re.search("[А-Яа-яЁё]", de["headline"] + de["advice"])
    assert (s.op_rev, json.dumps(s.state, sort_keys=True)) == before


def test_german_pending_smoke_warning_is_unconfirmed_and_redacted(svc):
    u = new(svc, "kalle-code-1og-full"); s = svc.sessions[u]
    svc.inbox.items["de-smoke"] = {"session_uuid": u, "status": "NEEDS_REVIEW", "transcript": "PRIVATE REPORT", "signal": {"kind": "smoke", "room_slot": 0}}
    try:
        answer = G.build(svc, s, 0, "de")
        assert "Unbestätigte Rauchmeldung" in answer["warning"]
        assert "PRIVATE REPORT" not in json.dumps(answer)
        assert answer["pending_smoke_rooms"] == [s.manifest["zones"][0]["name"]]
    finally:
        svc.inbox.items.pop("de-smoke", None)


@pytest.mark.parametrize("question,kind,phrase", [
    ("Wer braucht Hilfe?", "help", "Noch ungeprüft"),
    ("Was hat sich seit Version 0 geändert?", "changed", "op"),
    ("Warum ist Babylon ungeprüft?", "why", "unbekannt"),
    ("Wie funktioniert SWEEP ohne Internet?", "offline", "lokales WLAN"),
    ("Was soll ich als Nächstes tun?", "next", "prüfen"),
    ("Wohin kann ich mich bewegen?", "where", "Prüfprioritäten"),
    ("Was passiert gerade?", "status", "Keine Meldung"),
])
def test_german_core_questions_are_deterministic_and_read_only(svc, question, kind, phrase):
    u = new(svc, "kalle-code-1og-full"); s = svc.sessions[u]
    before = (s.op_rev, json.dumps(s.state, sort_keys=True))
    result = A.answer(svc, u, question, "de", use_model=False)
    assert result["kind"] == kind and result["lang"] == "de"
    assert result["source"] == "template" and result["read_only"]
    assert phrase in result["answer"]
    assert result["voice"] is None and "Englisch" in result["voice_note"]
    assert not re.search("[А-Яа-яЁё]", result["answer"])
    assert (s.op_rev, json.dumps(s.state, sort_keys=True)) == before


def test_german_page_actions_preserve_targets_and_single_snapshot(svc, monkeypatch):
    u = new(svc, "kalle-code-1og-full"); s = svc.sessions[u]
    before = s.op_rev
    real = A.facts; calls = []
    def snapshot(*args, **kwargs):
        calls.append(1)
        return real(*args, **kwargs)
    monkeypatch.setattr(A, "facts", snapshot)
    for page, intents in A.PAGE_INTENTS.items():
        for intent in intents:
            en = A.page_answer(svc, u, page, intent, None)
            calls.clear()
            de = A.page_answer(svc, u, page, intent, None, lang="de")
            assert len(calls) == 1
            target = lambda result: [{k: v for k, v in action.items() if k != "label"} for action in result["actions"]]
            assert target(de) == target(en) and de["op_rev"] == en["op_rev"]
            assert de["lang"] == "de" and not re.search("[А-Яа-яЁё]", de["answer"])
    assert s.op_rev == before
    assert "Kein Vorfall" in A.page_answer(None, None, "evidence", "ready", None, lang="de")["answer"]
    assert "unsignierten" in A.page_answer(None, None, "evidence", None, "Audit Protokoll", lang="de")["answer"]


def test_german_model_prompt_and_unsafe_unchecked_claim_are_guarded(svc, monkeypatch):
    u = new(svc, "kalle-code-1og-full"); facts = A.facts(svc, u)
    requests = []
    class Response:
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def read(self):
            return json.dumps({"choices": [{"message": {"content": f"{facts['names'][0]} ist sicher."}}]}).encode()
    def fetch(*args, **kwargs):
        requests.append(json.loads(kwargs["data"]))
        return Response()
    monkeypatch.setattr(A.safehttp, "fetch", fetch)
    assert A._qwen("Beschreibe diesen Raum", facts, "de") is None
    assert "Answer in German" in requests[0]["messages"][0]["content"]
