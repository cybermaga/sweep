"""Read-back dispute contract (server state only, no UI).

A speaker's "No" on the read-back disputes exactly the proposal version that was shown. A later coordinator Apply of that
disputed proposal is refused with HTTP 409 and the approved map (zone states, counts, op_rev) stays unchanged.
"""
import pytest

from app.inbox import InboxError
from test_v10_rebuild import new
from test_variant_b import snap, token, wait_status

FULL = "kalle-code-1og-full"
TEXT = "Babylon A.1 is clear. Correction, Babylon A.1 is locked, I could not enter."


def _ready(svc, auth, idem, text=TEXT):
    """Submit a typed report and wait until it carries a READY_TO_APPLY proposal and a 'confirm' read-back."""
    ack = svc.inbox.submit(auth, idem, None, text)
    rid = ack["report_id"]
    it = wait_status(svc, rid, lambda i: i["status"] in ("PROPOSAL_READY", "NEEDS_REVIEW") and (i.get("speaker") or {}).get("readback"))
    assert it is not None, "the report never reached a read-back"
    assert it["status"] == "PROPOSAL_READY" and it["proposal"]["status"] == "READY_TO_APPLY"
    assert it["speaker"]["readback"]["kind"] == "confirm"
    return rid


def test_speaker_no_disputes_that_exact_proposal_version(svc):
    u = new(svc, FULL)
    a = token(svc, u, "warden", "Alpha")
    rid = _ready(svc, a, "rbd-idem-0001")
    it = svc.inbox.items[rid]
    pid = it["proposal"]["proposal_id"]
    rb = it["speaker"]["readback"]
    assert it["speaker"]["proposal_id"] == pid                      # the read-back is bound to this proposal version
    assert not svc.proposals[pid].get("disputed")

    r = svc.inbox.answer(a, rid, {"confirm": False, "readback": rb["text"]})

    assert r["speaker"]["state"] == "rejected"
    sp = svc.inbox.items[rid]["speaker"]
    assert sp["state"] == "rejected" and sp["proposal_id"] == pid and sp["confirmed_text"] == rb["text"]
    assert svc.proposals[pid].get("disputed")                       # the dispute is recorded on that proposal version itself
    assert svc.inbox.items[rid]["proposal"]["proposal_id"] == pid   # ... and the report still points at the same version


def test_coordinator_apply_of_a_disputed_proposal_is_409_and_changes_nothing(svc):
    u = new(svc, FULL)
    a = token(svc, u, "warden", "Alpha")
    rid = _ready(svc, a, "rbd-idem-0002")
    it = svc.inbox.items[rid]
    rb = it["speaker"]["readback"]
    svc.inbox.answer(a, rid, {"confirm": False, "readback": rb["text"]})

    s = svc.sessions[u]
    rev_before = s.op_rev
    map_before = snap(svc, u)
    events_before = len(svc.store.session_events_full(u))

    with pytest.raises(InboxError) as e:
        svc.inbox.apply(rid, rev_before, "rbd-apply-0001")
    assert e.value.status == 409

    with pytest.raises(InboxError) as again:                        # a retry with a new request id is refused the same way
        svc.inbox.apply(rid, s.op_rev, "rbd-apply-0002")
    assert again.value.status == 409

    assert s.op_rev == rev_before
    assert snap(svc, u) == map_before
    assert len(svc.store.session_events_full(u)) == events_before   # nothing was journalled as an accepted change
    after = svc.inbox.items[rid]
    assert after["status"] != "APPLIED" and after.get("applied_op_rev") is None
    assert after["speaker"]["state"] == "rejected"


def test_the_same_reading_without_a_dispute_applies(svc):
    """Control: the 409 above comes from the dispute, not from the report text or the venue."""
    u = new(svc, FULL)
    a = token(svc, u, "warden", "Alpha")
    rid = _ready(svc, a, "rbd-idem-0003")
    s = svc.sessions[u]
    rev_before = s.op_rev
    r = svc.inbox.apply(rid, rev_before, "rbd-apply-0003")
    assert r["outcome"] == "APPLIED" and r["applied_op_rev"] == s.op_rev
    assert s.op_rev > rev_before                                    # the undisputed reading does advance the map revision
    assert svc.inbox.items[rid]["status"] == "APPLIED"
