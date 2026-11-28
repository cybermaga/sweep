"""Field-radio location is explicit, scoped, ordered independently of approved reports."""
import json
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest

from app import transfer
from app.audit import Signer
from app.checkins import Checkins
from app.inbox import InboxError
from test_variant_b import FULL, apply, new, snap, token


def mark(slot, seq):
    return {"room_slot": slot, "seq": seq, "event_id": str(uuid.uuid4()), "observed_at": int(time.time() * 1000)}


def test_field_checkin_is_private_and_does_not_publish_or_clear_rooms(svc, qa_dir, monkeypatch):
    signer = Signer(qa_dir / "checkin-keys")
    u = new(svc, FULL, signer)
    session = svc._existing(u)
    alpha, bravo = token(svc,u,cs="Alpha"), token(svc,u,cs="Bravo")
    monkeypatch.setattr(time, "time", lambda: 1_800_000_000)
    other_before = svc.inbox.approved_state(bravo)
    state = snap(svc,u)
    before = transfer.build(svc,signer,u)
    report = mark(0,1)
    ack = svc.checkins.record(session,alpha,report)
    assert ack["event_id"] == report["event_id"]
    assert ack["room_name"] == session.manifest["zones"][0]["name"]
    assert svc.checkins.view(session)["latest"][0]["callsign"] == "Alpha"
    assert svc.inbox.approved_state(bravo) == other_before
    assert transfer.build(svc,signer,u) == before
    assert snap(svc,u) == state
    assert "Alpha" not in json.dumps(svc.inbox.approved_state(bravo))
    assert svc.inbox.approved_state(bravo)["you"]["checkin_scope"] != svc.inbox.approved_state(alpha)["you"]["checkin_scope"]


def test_named_room_in_applied_report_cannot_move_reporter(svc):
    u = new(svc, FULL)
    session = svc._existing(u)
    auth = token(svc,u,role="warden",cs="Alpha")
    slot = next(z["slot"] for z in session.manifest["zones"] if z["name"].startswith("Houston"))
    svc.checkins.record(session,auth,mark(slot,12))
    apply(svc,u,"Babylon A.1 is locked, I could not enter.")
    assert svc.view(u)["op_rev"] > 0
    [position] = svc.checkins.view(session)["latest"]
    assert position["room_slot"] == slot
    assert len(svc.checkins.view(session)["recent"]) == 1


def test_checkin_retries_concurrency_late_delivery_and_restart(svc):
    u = new(svc,FULL)
    session = svc._existing(u)
    alpha, same_label = token(svc,u,cs="Alpha"), token(svc,u,cs="Alpha")
    latest = mark(2,2)
    with ThreadPoolExecutor(max_workers=6) as pool:
        receipts = list(pool.map(lambda _:svc.checkins.record(session,alpha,latest), range(6)))
    assert sum(not ack["duplicate"] for ack in receipts) == 1
    assert len({ack["received_at"] for ack in receipts}) == 1
    svc.checkins.record(session,alpha,mark(0,1))
    svc.checkins.record(session,same_label,mark(1,1))
    db = Checkins(svc.inbox.base)
    view = db.view(session)
    assert sorted(p["room_slot"] for p in view["latest"]) == [1,2]
    assert len({p["device"] for p in view["latest"]}) == 2
    assert len(view["recent"]) == 3
    for conflict in [latest | {"room_slot": 3}, mark(2,2)]:
        with pytest.raises(InboxError) as error:
            db.record(session,alpha,conflict)
        assert error.value.status == 409


def test_scope_and_input_validation(svc):
    u, v = new(svc,FULL), new(svc,FULL)
    s, other = svc._existing(u), svc._existing(v)
    auth = token(svc,u)
    valid = mark(0,1)
    for bad in [valid | {"device_id":"other"}, valid | {"room_slot":39}, valid | {"room_slot":True}, valid | {"seq":0}]:
        with pytest.raises(InboxError):
            svc.checkins.record(s,auth,bad)
    with pytest.raises(InboxError):
        svc.checkins.record(other,auth,valid)
    svc.checkins.record(s,auth,valid)
    assert not svc.checkins.view(other)["latest"]
