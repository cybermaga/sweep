"""Unsigned visitor observations carried physically to the coordinator's local console."""
import base64
import hashlib
import json
import re
import time
import uuid

from .inbox import InboxError


def _object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("duplicate field")
    return result


def intake(service, body, now_ms=None):
    if not isinstance(body, dict) or set(body) != {"session_uuid", "envelope", "record"} or type(body["record"]) is not bool:
        raise InboxError(422, "Choose an incident and preview or record a portable report")
    if not isinstance(body["session_uuid"], str):
        raise InboxError(422, "Choose the active incident")
    envelope = body["envelope"]
    if not isinstance(envelope, str) or len(envelope) > 720 or not re.fullmatch(r"SWFR1\.[A-Za-z0-9_-]+", envelope):
        raise InboxError(422, "Expected a portable field report (SWFR1)")
    raw = envelope[6:]
    try:
        payload = base64.b64decode(raw + "=" * (-len(raw) % 4), altchars=b"-_", validate=True)
        if base64.urlsafe_b64encode(payload).rstrip(b"=").decode() != raw:
            raise ValueError("non-canonical encoding")
        item = json.loads(payload.decode("utf-8"), object_pairs_hook=_object)
    except (ValueError, UnicodeError, RecursionError):
        raise InboxError(422, "Unreadable portable field report") from None
    required = {"v", "id", "incident", "manifest", "room_slot", "signal", "issued_ms"}
    if not isinstance(item, dict) or set(item) not in (required, required | {"note"}) or type(item["v"]) is not int or item["v"] != 1:
        raise InboxError(422, "Unknown portable report fields or version")
    session = service._existing(body["session_uuid"])
    if item["incident"] != session.uuid or item["manifest"] != session.sha:
        raise InboxError(409, "This report belongs to a different floor version or incident")
    try:
        report_id = uuid.UUID(item["id"]) if isinstance(item["id"], str) else None
        if report_id is None or report_id.version != 4 or str(report_id) != item["id"]:
            raise ValueError()
    except ValueError:
        raise InboxError(422, "Invalid portable report ID") from None
    slot, kind, issued = item["room_slot"], item["signal"], item["issued_ms"]
    note = item.get("note", "")
    if slot is not None and (type(slot) is not int or not 0 <= slot < session.n):
        raise InboxError(422, "Room does not belong to this floor")
    if kind not in ("help", "person", "smoke", "locked", "outside", "text") or (kind == "outside" and slot is not None):
        raise InboxError(422, "Invalid field observation")
    if not isinstance(note, str) or re.search(r"[\x00-\x1f\x7f\ud800-\udfff]", note) or len(note.encode("utf-8")) > 100 or (kind == "text" and not note.strip()):
        raise InboxError(422, "Enter a short plain-text note (up to 100 UTF-8 bytes)")
    if type(issued) is not int:
        raise InboxError(422, "Report date is missing")
    now = int(time.time() * 1000) if now_ms is None else now_ms
    if issued < now - 900_000 or issued > now + 60_000:
        raise InboxError(409, "Report expired or the phone clock differs; ask for a fresh observation")
    # All carriers share one anonymous source, so showing the same card to multiple readers cannot add witnesses.
    anonymous = {"session_uuid": session.uuid, "device_id": "optical-" + session.uuid,
                 "role": "unknown", "callsign": "Optical QR"}
    normalized = dict(item)
    if not note:
        normalized.pop("note", None)
    canonical = json.dumps(normalized, sort_keys=True, separators=(",", ":")).encode()
    info = {"kind": kind, "room_slot": slot, "note": note, "issued_ms": issued,
            "id": item["id"], "digest": hashlib.sha256(canonical).hexdigest()}
    preview = {"id": item["id"], "signal": kind, "room": session.manifest["zones"][slot]["name"] if slot is not None else None,
               "note": note, "issued_ms": issued, "incident": session.uuid, "venue": session.manifest["name"]}
    if not body["record"]:
        return {"status": "PREVIEW", "preview": preview}
    receipt = service.inbox.submit(anonymous, item["id"], None, note if kind == "text" else None,
                                  signal=None if kind == "text" else kind, slot=slot, optical=info, observed_ms=str(issued))
    return {"status": "RECEIVED", "preview": preview, "receipt": receipt}
