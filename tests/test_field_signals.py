import json
import time
import threading

import pytest

from app.inbox import InboxError, RATE_PER_MIN
from app.service import UnresolvedHelpError
from test_variant_b import FULL, new, snap, token, wav
from test_v10_rebuild import apply, rid


def room_slot(svc, u, room_id):
    return next(i for i, z in enumerate(svc.sessions[u].manifest["zones"]) if z["id"] == room_id)


def post(svc, auth, kind, slot=None, key=None):
    return svc.inbox.submit(auth, key or rid(), None, None, signal=kind, slot=slot)


def test_sos_receipt_precedes_inference_and_survives_retry(svc, qa_dir, monkeypatch):
    u = new(svc, FULL)
    auth = token(svc, u)
    before = snap(svc, u)

    def forbidden(*args, **kwargs):
        pytest.fail("structured SOS or personal status invoked inference")

    monkeypatch.setattr(svc, "analyze_report", forbidden)
    svc.inbox.rate[auth["device_id"]] = [time.time()] * RATE_PER_MIN
    first = post(svc, auth, "help", key="sos-idem-0001")
    path = qa_dir / "inbox" / u / (first["report_id"] + ".json")
    stored = json.loads(path.read_text())
    assert stored["priority"] == "P1"
    assert stored["rooms_named"] == [] and stored["proposal"] is None
    assert post(svc, auth, "help", key="sos-idem-0001")["duplicate"]
    with pytest.raises(InboxError, match="different signal"):
        post(svc, auth, "outside", key="sos-idem-0001")
    svc.inbox.rate[auth["device_id"]] = []
    outside = post(svc, auth, "outside")
    item = svc.inbox.items[outside["report_id"]]
    assert item["priority"] == "P3" and item["proposal"] is None and item["rooms_named"] == []
    assert snap(svc, u) == before


def test_voice_backlog_is_stored_and_sos_bypasses_busy_workers(svc):
    u = new(svc, FULL)
    auth = token(svc, u)
    release = threading.Event()
    started = threading.Event()
    lock = threading.Lock()
    current = 0
    peak = 0

    def transcribe(_data):
        nonlocal current, peak
        with lock:
            current += 1
            peak = max(peak, current)
            if current == 2:
                started.set()
        release.wait(5)
        with lock:
            current -= 1
        return {"transcript": "Nothing to add.", "silence": False}

    svc.transcribe_wav = transcribe
    try:
        audio = wav(.03)
        ids = [svc.inbox.submit(auth, rid(), audio, None)["report_id"] for _ in range(8)]
        assert started.wait(4)
        ack = post(svc, auth, "help")
        assert ack["received"] and svc.inbox.items[ack["report_id"]]["priority"] == "P1"
        assert all(svc.inbox.items[i]["transcription"]["status"] == "PENDING" for i in ids)
    finally:
        release.set()
        svc.inbox._voices.shutdown(wait=True)
    assert peak == 2
    assert all(svc.inbox.items[i]["transcription"]["status"] == "DONE" for i in ids)


@pytest.mark.parametrize("kind", ["smoke", "locked"])
def test_hazard_preview_is_bound_to_selected_room_and_requires_apply(svc, kind):
    u = new(svc, FULL)
    auth = token(svc, u)
    slot = room_slot(svc, u, "babylon_a1")
    before = snap(svc, u)
    unknown = svc.inbox.items[post(svc, auth, kind)["report_id"]]
    assert unknown["priority"] == "P2" and unknown["proposal"] is None and not unknown["rooms_named"]
    svc.qwen_extract = lambda *args: pytest.fail("structured hazard called the language model")
    item = svc.inbox.items[post(svc, auth, kind, slot)["report_id"]]
    assert item["priority"] == "P2" and item["rooms_named"] == [slot]
    assert item["proposal"]["engine"] == "rules" and item["status"] == "PROPOSAL_READY"
    assert {p["slot"] for p in item["proposal"]["items"]} == {slot}
    assert snap(svc, u) == before
    svc.inbox.apply(item["id"], svc.sessions[u].op_rev, rid())
    zone = svc.view(u)["zones"][slot]
    assert zone["smoke"] if kind == "smoke" else zone["door"] == "LOCKED"


def test_unlocated_help_does_not_guess_and_named_help_blocks_only_its_room(svc):
    u = new(svc, FULL)
    auth = token(svc, u)
    slot = room_slot(svc, u, "babylon_a1")
    post(svc, auth, "help")
    apply(svc, u, "Houston A.14 clear.")
    urgent = post(svc, auth, "help", slot)["report_id"]
    for action in ("keep", "clarify"):
        svc.inbox.decide(urgent, action)
        with pytest.raises(UnresolvedHelpError, match="Babylon"):
            apply(svc, u, "Babylon A.1 clear.")
    apply(svc, u, "Dark Matter B.14 clear.")
    with pytest.raises(InboxError, match="how this request"):
        svc.inbox.decide(urgent, "dismiss", "  ")
    row = next(x for x in svc.inbox.coordinator_view(u)["items"] if x["id"] == urgent)
    assert row["requires_help_resolution"]
    svc.inbox.decide(urgent, "dismiss", "Alpha contacted the caller in person.")
    row = next(x for x in svc.inbox.coordinator_view(u)["items"] if x["id"] == urgent)
    assert not row["requires_help_resolution"] and "contacted the caller" in row["resolution_note"]
    apply(svc, u, "Babylon A.1 clear.")


def test_named_person_blocks_another_phones_clear_and_preserves_its_proposal(svc):
    u = new(svc, FULL)
    a = token(svc, u)
    b = token(svc, u, cs="Blair")
    possible_clear = svc.inbox.submit(a, rid(), None, "Babylon A.1 clear.")["report_id"]
    person = svc.inbox.submit(b, rid(), None, "A person is in Babylon A.1.")["report_id"]
    with pytest.raises(InboxError, match="Open help request"):
        svc.inbox.apply(possible_clear, svc.sessions[u].op_rev, rid())
    assert svc.inbox.items[possible_clear]["status"] == "PROPOSAL_READY"
    assert svc.inbox.apply(person, svc.sessions[u].op_rev, rid())["outcome"] == "APPLIED"
    with pytest.raises(InboxError, match="stale"):
        svc.inbox.apply(possible_clear, svc.sessions[u].op_rev, rid())


@pytest.mark.parametrize(("kind", "slot"), [("outside", 0), ("smoke", -1), ("locked", True), ("help", 39), ("bogus", None)])
def test_quick_signal_refuses_invalid_payload(svc, kind, slot):
    u = new(svc, FULL)
    with pytest.raises(InboxError):
        post(svc, token(svc, u), kind, slot)


def test_secondhand_person_signal_uses_explicit_room_and_keeps_report_time(svc):
    u = new(svc, FULL)
    auth = token(svc, u)
    slot = room_slot(svc, u, "babylon_a1")
    ack = svc.inbox.submit(auth, rid(), None, None, signal="person", slot=slot, observed_ms="1732500000000")
    view = svc.inbox.coordinator_view(u)["items"][0]
    assert view["signal"] == {"kind":"person", "room_slot":slot}
    assert view["priority"] == "P1" and view["requires_help_resolution"]
    assert view["reported_on_phone_at"].startswith("2024-11-25") and view["received_at"] != view["reported_on_phone_at"]
    assert view["proposal"]["items"][0]["after"]["inspection"] == "PERSON_INSIDE"
    assert svc.sessions[u].op_rev == 0
    post(svc, auth, "person")
    assert svc.inbox.coordinator_view(u)["items"][0]["rooms_named"] == []
    assert svc.inbox.apply(ack["report_id"], 0, rid())["outcome"] == "APPLIED"


def test_entrance_is_explicit_scoped_and_revocable(svc, monkeypatch):
    u = new(svc, FULL)
    other = new(svc, FULL)
    staff = svc.inbox.issue_token(u, "warden", "Alpha", 3600)
    with pytest.raises(InboxError):
        svc.inbox.join_visitor("x" * 49, "1" * 32)
    entry = svc.inbox.issue_visitor_link(u)
    assert svc.inbox.issue_visitor_link(u)["entry_token"] == entry["entry_token"]
    monkeypatch.setattr("app.inbox.VISITOR_CAPACITY", 2)
    first = svc.inbox.join_visitor(entry["entry_token"], "1" * 32)
    second = svc.inbox.join_visitor(entry["entry_token"], "2" * 32)
    assert second["token"] != first["token"] and first["role"] == second["role"] == "occupant"
    assert svc.inbox.auth(first["token"])["session_uuid"] == u
    assert svc.inbox.join_visitor(entry["entry_token"], "1" * 32) == first
    with pytest.raises(InboxError, match="full"):
        svc.inbox.join_visitor(entry["entry_token"], "3" * 32)
    with pytest.raises(InboxError):
        svc.inbox.revoke_visitor_link(other, entry["entry_id"])
    svc.inbox.revoke_visitor_link(u, entry["entry_id"], svc.inbox.auth(first["token"])["device_id"])
    with pytest.raises(InboxError, match="revoked"):
        svc.inbox.join_visitor(entry["entry_token"], "1" * 32)
    assert svc.inbox.auth(second["token"])["role"] == "occupant"
    svc.inbox.revoke_visitor_link(u, entry["entry_id"])
    with pytest.raises(InboxError):
        svc.inbox.auth(second["token"])
    with pytest.raises(InboxError):
        svc.inbox.join_visitor(entry["entry_token"], "1" * 32)
    assert svc.inbox.auth(staff["token"])["role"] == "warden"


def test_visitor_entrance_and_children_expire_together(svc, monkeypatch):
    u = new(svc, FULL)
    monkeypatch.setattr("app.inbox._now", lambda: 500)
    entry = svc.inbox.issue_visitor_link(u, ttl_s=60)
    child = svc.inbox.join_visitor(entry["entry_token"], "c" * 32)
    assert child["expires_at"] == entry["expires_at"] == 560
    monkeypatch.setattr("app.inbox._now", lambda: 561)
    with pytest.raises(InboxError):
        svc.inbox.auth(child["token"])
    with pytest.raises(InboxError):
        svc.inbox.join_visitor(entry["entry_token"], "d" * 32)
    assert svc.inbox.issue_visitor_link(u)["entry_token"] != entry["entry_token"]
