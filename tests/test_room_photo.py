"""Room photo for the coordinator, coordinator room confirmation, landmarks and the closed token-less proxy routes."""
import json
from pathlib import Path

import pytest

from app import landmarks as LM, readback as RB
from app.inbox import InboxError
from test_v10_rebuild import new
from test_variant_b import token

ROOT = Path(__file__).resolve().parent.parent
JPEG = (b"\xff\xd8" + b"\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"          # SOI + APP0/JFIF (20 bytes)
        + b"\xff\xdb\x00\x43" + b"\x01" * 65 + b"\xff\xda\x00\x08\x01\x01\x00\x00\x3f\x00" + b"\x11" * 4000 + b"\xff\xd9")


def _report(svc, u, auth, rid="t-photo"):
    svc.inbox.items[rid] = {"id": rid, "session_uuid": u, "device_id": auth["device_id"], "status": "NEEDS_REVIEW", "transcript": "I do not know where I am",
                            "transcription": {"status": "DONE"}, "proposal": {"items": []}, "speaker": {"readback": {"kind": "clarify", "text": "Which room?"}},
                            "received_t": 1.0, "received_at": "2026-11-28T22:00:00Z", "priority": "P1", "callsign": "Visitor 1", "role": "occupant", "kind": "text", "origin": "field"}
    return rid


def test_photo_is_owner_only_plain_jpeg_bounded_and_served_to_the_console_only(svc):
    u = new(svc, "kalle-code-1og-full")
    me, other = token(svc, u, "occupant", "Guest"), token(svc, u, "occupant", "Other")
    rid = _report(svc, u, me)
    with pytest.raises(InboxError):
        svc.inbox.attach_photo(other, rid, JPEG)                               # not their report
    for bad in (b"GIF89a" + b"\x00" * 4000, b"\xff\xd8" + b"\x00" * 4000, JPEG[:-2] + b"\x00\x00", JPEG[:2] + b"\x00" * 700_000 + JPEG[2:], b"\xff\xd8\xff\xd9"):
        with pytest.raises(InboxError):
            svc.inbox.attach_photo(me, rid, bad)
    # an iPhone-style JPEG: EXIF (with GPS text), XMP and a comment are stripped on the Mac; the picture data is kept byte for byte
    body = b"Exif\x00\x00GPS 52.4861N 13.4396E...."; exif = b"\xff\xe1" + (len(body) + 2).to_bytes(2, "big") + body
    dirty = JPEG[:20] + exif + b"\xff\xfe\x00\x08secret" + JPEG[20:] + b"trailing"
    assert svc.inbox.attach_photo(me, rid, dirty)["stored"]
    stored = svc.inbox.photo_bytes(rid)
    assert stored == JPEG and b"Exif" not in stored and b"GPS" not in stored and b"secret" not in stored
    ib = (ROOT / "app/inbox.py").read_text()
    assert 'v["has_photo"] = bool(it.get("photo"))' in ib                               # the coordinator list carries a flag only, never bytes or a file name
    src = (ROOT / "app/server.py").read_text(); i = src.index('mph = re.fullmatch(r"/api/inbox/'); block = src[i:i + 900]
    assert 'self.headers.get("X-Sweep-Proxy") or self.client_address[0] not in ("127.0.0.1", "::1")' in block and "nosniff" in block
    rx = (ROOT / "app/receiver_server.py").read_text()
    assert '"/api/field/photo"' in rx.split("FIELD_POST = {", 1)[1].split("}", 1)[0] and "/photo\"" not in rx.split("FIELD_GET = {", 1)[1].split("}", 1)[0]


def test_coordinator_confirms_the_room_and_the_speaker_is_told(svc):
    u = new(svc, "kalle-code-1og-full"); s = svc.sessions[u]
    me = token(svc, u, "occupant", "Guest"); rid = _report(svc, u, me, "t-loc")
    op0, state0 = s.op_rev, json.dumps(s.state, sort_keys=True)
    slot = next(z["slot"] for z in s.manifest["zones"] if z["name"] == "Jungle A.2")
    assert svc.inbox.locate(rid, slot)["room"]["name"] == "Jungle A.2"
    mine = svc.inbox.mine(me, rid)
    assert mine["coordinator"]["state"] == "located" and "Jungle A.2" in mine["coordinator"]["text"]
    assert (s.op_rev, json.dumps(s.state, sort_keys=True)) == (op0, state0)        # a location hint never changes the map
    with pytest.raises(InboxError):
        svc.inbox.locate(rid, 999)


def test_landmarks_are_a_sidecar_and_only_offer_choices(tmp_path):
    LM.configure(tmp_path, lambda sha: None)
    assert LM.save("kalle-code-1og-full", "babylon_a1", ["Red Sofa!!", "piano", "x", "a very long phrase " * 5, "fourth"]) == ["red sofa", "piano", "a very long phrase a very long phrase a"]
    m = {"site_id": "kalle-code-1og-full", "zones": [{"slot": 0, "id": "babylon_a1", "name": "Babylon A.1", "aliases": [], "rect": [0, 0, 4, 4]}, {"slot": 1, "id": "jungle_a2", "name": "Jungle A.2", "aliases": [], "rect": [10, 0, 4, 4]}]}
    class S: manifest = m; sha = "0" * 64
    lm = LM.for_session(S)
    assert lm == {0: ["red sofa", "piano", "a very long phrase a very long phrase a"]}
    rb = RB.build(m, {"transcript": "there is a red sofa in here", "proposal": {"status": "NEEDS_REVIEW", "items": []}}, lm)
    assert [o["name"] for o in rb["options"]] == ["Babylon A.1"] and rb["kind"] == "clarify"
    geo = {"features": [{"kind": "courtyard", "poly": [[4.5, 0], [8, 0], [8, 4], [4.5, 4]]}]}
    assert LM.auto(m, geo) == {0: ["courtyard", "trees", "garden view", "inner yard"]}                  # only the room drawn next to it


def test_tokenless_legacy_routes_are_closed_on_the_phone_proxy():
    from app import receiver_server as RS
    assert "/api/protocol" not in RS.PROXY_GET and "/api/occupant-report" not in RS.PROXY_POST


def test_coordinator_message_reaches_only_that_phone_and_is_bounded(svc):
    u = new(svc, "kalle-code-1og-full"); s = svc.sessions[u]
    me = token(svc, u, "occupant", "Guest"); rid = _report(svc, u, me, "t-msg"); op0 = s.op_rev
    for bad in ("", "   ", "x" * 201, 5, None):
        with pytest.raises(InboxError):
            svc.inbox.message(rid, bad)
    assert svc.inbox.message(rid, "Help is on the way.\x07")["n"] == 1
    c = svc.inbox.mine(me, rid)["coordinator"]
    assert c == {"state": "message-1", "text": "Message from the coordinator: Help is on the way."} and s.op_rev == op0
    svc.inbox.message(rid, "Which room?"); assert svc.inbox.mine(me, rid)["coordinator"]["state"] == "message-2"
