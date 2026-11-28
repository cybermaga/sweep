"""Anonymous portable observations can be recorded only after coordinator preview/confirmation."""
import base64
import json
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest

from app.inbox import InboxError
from app.optical import intake
from test_variant_b import FULL, new, snap


def encode(item):
    raw = json.dumps(item, ensure_ascii=False, separators=(",", ":")).encode()
    return "SWFR1." + base64.urlsafe_b64encode(raw).decode().rstrip("=")


def payload(session, **changes):
    return {"v": 1, "id": str(uuid.uuid4()), "incident": session.uuid, "manifest": session.sha, "room_slot": 23,
            "signal": "help", "issued_ms": int(time.time() * 1000), "note": "By the door"} | changes


def deliver(svc, u, item, record=True):
    return intake(svc, {"session_uuid": u, "record": record, "envelope": encode(item)})


def test_preview_confirm_pending_only_source_and_restart_dedup(svc):
    u = new(svc,FULL)
    s = svc._existing(u)
    before = snap(svc,u)
    item = payload(s)
    assert deliver(svc,u,item,False)["preview"]["room"] == "Babylon A.1"
    assert not svc.inbox.coordinator_view(u)["items"]
    with ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(lambda _: deliver(svc,u,item)["receipt"], range(5)))
    assert len({r["report_id"] for r in results}) == 1 and sum(not r["duplicate"] for r in results) == 1
    [report] = svc.inbox.coordinator_view(u)["items"]
    assert report["priority"] == "P1" and report["requires_help_resolution"]
    assert report["optical"]["note"] == "By the door" and report["callsign"] == "Optical QR"
    assert report["identity"] == "anonymous portable report, no device identity"
    assert not report["audio"] and report["applied_op_rev"] is None
    assert snap(svc,u) == before
    svc.inbox.items.clear()
    svc.inbox.idem.clear()
    svc.inbox._recover()
    assert deliver(svc,u,item)["receipt"]["duplicate"]
    with pytest.raises(InboxError):
        deliver(svc,u,item | {"note":"changed after first scan"})


@pytest.mark.parametrize("change",[{"room_slot":39},{"room_slot":True},{"token":"not accepted"},{"audio":"not accepted"},
                                  {"callsign":"chief"},{"note":"Ж"*51},{"issued_ms":0},{"issued_ms":9_999_999_999_999},
                                  {"signal":"text","note":""},{"signal":"outside","room_slot":3},{"v":True},
                                  {"manifest":"x"*64},{"incident":str(uuid.uuid4())},{"note":"tab\tcontrol"}])
def test_reject_foreign_stale_or_unsupported_without_side_effects(svc,change):
    u = new(svc,FULL)
    with pytest.raises(InboxError): deliver(svc,u,payload(svc._existing(u),**change))
    assert not svc.inbox.coordinator_view(u)["items"]
    assert svc._existing(u).op_rev == 0


@pytest.mark.parametrize("kind,slot",[("person",None),("smoke",23),("locked",23),("outside",None),("text",None)])
def test_distinct_observations_remain_unapplied(svc,kind,slot):
    u = new(svc,FULL)
    s = svc._existing(u)
    res = deliver(svc,u,payload(s,signal=kind,room_slot=slot,note="please review"))
    [r] = svc.inbox.coordinator_view(u)["items"]
    assert r["id"] == res["receipt"]["report_id"] and s.op_rev == 0
    assert r["optical"]["kind"] == kind
    if kind == "person": assert r["priority"] == "P1"
