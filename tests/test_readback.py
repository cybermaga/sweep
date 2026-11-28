"""Radio read-back: the Mac says back one template sentence (or asks one question), the speaker confirms or picks the room.
Only the same device can read or answer its own report; the map changes only by the coordinator's Apply."""
import pytest

from app.inbox import InboxError
from test_v10_rebuild import new
from test_variant_b import snap, token, wait_status

FULL = "kalle-code-1og-full"


def done(svc, rid):
    return wait_status(svc, rid, lambda i: i["status"] in ("PROPOSAL_READY", "NEEDS_REVIEW") and (i.get("speaker") or {}).get("readback"))


def test_clear_report_gets_a_template_sentence_and_confirmation_changes_nothing(svc):
    u = new(svc, FULL); a = token(svc, u, "warden", "Alpha")
    ack = svc.inbox.submit(a, "rb-idem-00001", None, "Babylon A.1 is clear. Correction, Babylon A.1 is locked, I could not enter.")
    done(svc, ack["report_id"])
    before = snap(svc, u)
    m = svc.inbox.mine(a, ack["report_id"])
    rb = m["speaker"]["readback"]
    assert m["ready"] and rb["kind"] == "confirm" and rb["text"].startswith("I understood: Babylon A.1:") and "locked" in rb["text"]
    with pytest.raises(InboxError) as e:                                   # the sentence must be the one that was shown
        svc.inbox.answer(a, ack["report_id"], {"confirm": True, "readback": "I understood: something else."})
    assert e.value.status == 409
    r = svc.inbox.answer(a, ack["report_id"], {"confirm": True, "readback": rb["text"]})
    assert r["speaker"]["state"] == "confirmed"
    with pytest.raises(InboxError):                                        # once
        svc.inbox.answer(a, ack["report_id"], {"confirm": False, "readback": rb["text"]})
    view = next(i for i in svc.inbox.coordinator_view(u)["items"] if i["id"] == ack["report_id"])
    assert view["speaker"]["state"] == "confirmed" and view["status"] == "PROPOSAL_READY"
    assert snap(svc, u) == before                                          # the speaker's yes never changes the map


def test_unclear_room_asks_and_the_picked_room_is_analysed(svc):
    u = new(svc, FULL); a = token(svc, u, "warden", "Alpha")
    ack = svc.inbox.submit(a, "rb-idem-00002", None, "There is smoke in room ten.")
    done(svc, ack["report_id"])
    m = svc.inbox.mine(a, ack["report_id"])
    rb = m["speaker"]["readback"]
    assert rb["kind"] == "clarify" and rb["text"].startswith("Fire or smoke")
    slot = rb["options"][0]["slot"] if rb["options"] else 23
    r = svc.inbox.answer(a, ack["report_id"], {"slot": slot})
    it = svc.inbox.items[ack["report_id"]]
    assert it["room_hint"]["slot"] == slot and "picked by the speaker" in it["room_hint"]["via"]
    assert r["ready"] and r["speaker"]["readback"]["kind"] in ("confirm", "clarify")


def test_another_device_cannot_read_or_answer(svc):
    u = new(svc, FULL); a = token(svc, u, "warden", "Alpha"); b = token(svc, u, "warden", "Bravo")
    ack = svc.inbox.submit(a, "rb-idem-00003", None, "Babylon A.1 is locked.")
    done(svc, ack["report_id"])
    for call in (lambda: svc.inbox.mine(b, ack["report_id"]), lambda: svc.inbox.answer(b, ack["report_id"], {"confirm": False, "readback": "x"})):
        with pytest.raises(InboxError) as e:
            call()
        assert e.value.status == 404


def test_signals_get_no_readback(svc):
    u = new(svc, FULL); a = token(svc, u, "warden", "Alpha")
    ack = svc.inbox.submit(a, "rb-idem-00004", None, None, signal="smoke", slot=23)
    it = wait_status(svc, ack["report_id"], lambda i: i["status"] != "RECEIVED")
    assert not (it.get("speaker") or {}).get("readback")


# ---------------------------------------------------------------- release gates: disagreement blocks Apply, lineage, idempotency
def _applyable(svc, u, a, idem, text):
    ack = svc.inbox.submit(a, idem, None, text)
    done(svc, ack["report_id"])
    return ack["report_id"]


def test_no_blocks_apply_everywhere_and_yes_is_bound_to_the_version(svc):
    from app.service import ApiError
    u = new(svc, FULL); a = token(svc, u, "warden", "Alpha")
    rid = _applyable(svc, u, a, "rb-idem-00010", "Babylon A.1 is clear. Correction, Babylon A.1 is locked, I could not enter.")
    it = svc.inbox.items[rid]; pid = it["proposal"]["proposal_id"]; rb = it["speaker"]["readback"]
    assert it["speaker"]["proposal_id"] == pid
    before = snap(svc, u)
    svc.inbox.answer(a, rid, {"confirm": False, "readback": rb["text"]})
    with pytest.raises(InboxError) as e:                                   # coordinator card / inbox path
        svc.inbox.apply(rid, svc.sessions[u].op_rev, "ap-no-0001")
    assert e.value.status == 409 and "No" in e.value.message
    with pytest.raises(ApiError) as e2:                                    # direct commit path with the same proposal id
        svc.commit_report({"session_uuid": u, "proposal_id": pid, "expected_op_rev": svc.sessions[u].op_rev, "request_id": "ap-no-0002"})
    assert e2.value.status == 409
    view = next(i for i in svc.inbox.coordinator_view(u)["items"] if i["id"] == rid)
    assert view["apply_blocked"] == "speaker_disputed" and snap(svc, u) == before
    with pytest.raises(InboxError):                                        # out-of-order Yes after No
        svc.inbox.answer(a, rid, {"confirm": True, "readback": rb["text"]})


def test_yes_then_apply_twice_is_idempotent_and_counts_total_39(svc):
    u = new(svc, FULL); a = token(svc, u, "warden", "Alpha")
    rid = _applyable(svc, u, a, "rb-idem-00011", "Babylon A.1 is locked, I could not enter.")
    rb = svc.inbox.items[rid]["speaker"]["readback"]
    svc.inbox.answer(a, rid, {"confirm": True, "readback": rb["text"]})
    op = svc.sessions[u].op_rev
    r1 = svc.inbox.apply(rid, op, "ap-yes-0001")
    r2 = svc.inbox.apply(rid, op, "ap-yes-0001")
    assert r2["outcome"] == "ALREADY_APPLIED" and r2["applied_op_rev"] == r1["applied_op_rev"]
    c = svc.view(u)["counts"]
    assert sum(c.values()) == 39


def test_assistant_never_cites_the_retracted_span_as_current_evidence(svc):
    from app import assistant as AS
    u = new(svc, FULL); a = token(svc, u, "warden", "Alpha")
    rid = _applyable(svc, u, a, "rb-idem-00012", "Babylon A.1 is clear. Correction, Babylon A.1 is locked, I could not enter.")
    svc.inbox.apply(rid, svc.sessions[u].op_rev, "ap-ln-0001")
    before = snap(svc, u)
    r = AS.answer(svc, u, "Why is Babylon A.1 marked?", "en", use_model=False)
    txt = r.get("answer") or r.get("text") or str(r)
    assert "locked" in txt.lower() and "Babylon A.1 is clear" not in txt
    slot = next(z["slot"] for z in svc.sessions[u].manifest["zones"] if z["name"] == "Babylon A.1")
    ev = svc.view(u)["zones"][slot]["evidence"]
    assert any(e.get("role") == "superseded" and "clear" in e["quote"] and "locked" in (e.get("superseded_by") or "") for e in ev)
    assert snap(svc, u) == before                                          # read-only questions never change room state
