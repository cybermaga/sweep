"""SWEEP v1 binary snapshot: 33 bytes -> 44 base64url chars, CRC-16/IBM-3740.

3-bit zone codes 0..6; code 6 = PERSON_INSIDE (Round 10); code 7 is reserved and rejected.
"""
from __future__ import annotations

import base64
import binascii
import re

VERSION = 0x01
PACKET_LEN = 33
B64_RE = re.compile(r"^[A-Za-z0-9_-]{44}$")
NONE_SLOT = 0xFF

# code -> (inspection_status, door_access)
CODES = {
    0: ("NO_REPORT", "UNKNOWN"),
    1: ("REPORTED_CLEAR", "UNKNOWN"),
    2: ("REPORTED_CLEAR", "ACCESSIBLE"),
    3: ("UNCONFIRMED", "UNKNOWN"),
    4: ("UNCONFIRMED", "LOCKED"),
    5: ("UNCONFIRMED", "ACCESSIBLE"),
    6: ("PERSON_INSIDE", "UNKNOWN"),   # Round 10: rescue status; the exact door axis stays in chDB/server frames
    # 7 (0b111) stays RESERVED: a decoder must reject it
}
AXES_TO_CODE = {v: k for k, v in CODES.items()}
PERSON_INSIDE_CODE = 6


class PacketError(ValueError):
    pass


def crc16(data: bytes) -> int:
    """CRC-16/IBM-3740: poly 0x1021, init 0xFFFF, no reflection, xorout 0."""
    return binascii.crc_hqx(data, 0xFFFF)


def axes_code(inspection: str, door: str) -> int:
    if inspection == "PERSON_INSIDE":      # any door value: one wire code, rescue wins
        if door not in ("UNKNOWN", "ACCESSIBLE", "LOCKED"):
            raise PacketError(f"no wire code for {inspection}/{door}")
        return PERSON_INSIDE_CODE
    try:
        return AXES_TO_CODE[(inspection, door)]
    except KeyError:
        raise PacketError(f"no wire code for {inspection}/{door}") from None


def encode(site_hash: int, session_id: int, revision_seq: int, codes: list[int],
           delta: tuple[int, int] = (NONE_SLOT, NONE_SLOT)) -> str:
    if not (0 <= site_hash <= 0xFFFF and 0 <= session_id <= 255 and 0 <= revision_seq <= 255):
        raise PacketError("header field out of range")
    if not (1 <= len(codes) <= 64):
        raise PacketError("1..64 zone codes required")
    _check_delta(delta, len(codes))
    buf = bytearray(PACKET_LEN)
    buf[0] = VERSION
    buf[1], buf[2] = site_hash >> 8, site_hash & 0xFF
    buf[3], buf[4] = session_id, revision_seq
    for i, code in enumerate(codes):
        if code not in CODES:
            raise PacketError(f"invalid code {code} at slot {i}")
        for k in range(3):
            b = 3 * i + k
            if (code >> k) & 1:
                buf[5 + b // 8] |= 1 << (b % 8)
    buf[29], buf[30] = delta
    crc = crc16(bytes(buf[:31]))
    buf[31], buf[32] = crc >> 8, crc & 0xFF
    s = base64.urlsafe_b64encode(bytes(buf)).decode("ascii")
    if not (len(s) == 44 and "=" not in s):
        raise ValueError('check failed: len(s) == 44 and "=" not in s')
    return s


def _check_delta(delta, n: int):
    a, b = delta
    if a == NONE_SLOT:
        if b != NONE_SLOT:
            raise PacketError("delta [FF, x] is invalid")
        return
    if not (0 <= a < n):
        raise PacketError("delta slot out of range")
    if b != NONE_SLOT and (not (0 <= b < n) or b == a):
        raise PacketError("second delta slot invalid")


def decode(payload: str, n_zones: int) -> dict:
    """Strictly decode a packet for a plan with n_zones slots."""
    if not isinstance(payload, str) or not B64_RE.match(payload):
        raise PacketError("payload must be exactly 44 base64url chars")
    raw = base64.urlsafe_b64decode(payload)  # 44 chars = 33 bytes, no padding needed
    if len(raw) != PACKET_LEN:
        raise PacketError("decoded length must be 33")
    if base64.urlsafe_b64encode(raw).decode("ascii") != payload:
        raise PacketError("non-canonical base64")
    if raw[0] != VERSION:
        raise PacketError(f"unsupported version {raw[0]}")
    if crc16(raw[:31]) != ((raw[31] << 8) | raw[32]):
        raise PacketError("CRC mismatch")
    if not (6 <= n_zones <= 64):
        raise PacketError("plan must have 6..64 zones")
    bits = int.from_bytes(raw[5:29], "little")
    codes = []
    for i in range(64):
        code = (bits >> (3 * i)) & 0b111
        if i >= n_zones:
            if code != 0:
                raise PacketError(f"non-zero tail at slot {i}")
            continue
        if code not in CODES:
            raise PacketError(f"reserved code {code} at slot {i}")
        codes.append(code)
    delta = (raw[29], raw[30])
    _check_delta(delta, n_zones)
    return {"version": raw[0], "site_hash": (raw[1] << 8) | raw[2], "session_id": raw[3],
            "revision_seq": raw[4], "codes": codes, "delta": list(delta)}


# ---------------------------------------------------------------- Round 11 · 0x03 Signed Warden Escape Broadcast
# 77 bytes = [0x03][site_hash:2][session_id][revision_seq][codes: 8 bytes = 21 zones x 3 bits][Ed25519 signature: 64]
# The signature covers bytes 0..12. 77 bytes -> 103 base64url chars (no padding).
SIGNED_VERSION = 0x03
SIGNED_LEN = 77
SIGNED_BODY = 13
SIGNED_MAX_ZONES = 21
SIGNED_RE = re.compile(r"^[A-Za-z0-9_-]{103}$")


def signed_body(site_hash: int, session_id: int, revision_seq: int, codes: list[int]) -> bytes:
    if not (0 <= site_hash <= 0xFFFF and 0 <= session_id <= 255 and 0 <= revision_seq <= 255):
        raise PacketError("header field out of range")
    if not (1 <= len(codes) <= SIGNED_MAX_ZONES):
        raise PacketError(f"signed frame carries 1..{SIGNED_MAX_ZONES} zones")
    buf = bytearray(SIGNED_BODY)
    buf[0], buf[1], buf[2], buf[3], buf[4] = SIGNED_VERSION, site_hash >> 8, site_hash & 0xFF, session_id, revision_seq
    for i, code in enumerate(codes):
        if code not in CODES:
            raise PacketError(f"invalid code {code} at slot {i}")
        for k in range(3):
            b = 3 * i + k
            if (code >> k) & 1:
                buf[5 + b // 8] |= 1 << (b % 8)
    return bytes(buf)


def b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def b64u_decode(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def encode_signed(site_hash: int, session_id: int, revision_seq: int, codes: list[int], private_key) -> str:
    body = signed_body(site_hash, session_id, revision_seq, codes)
    sig = private_key.sign(body)
    if not (len(sig) == 64):
        raise ValueError('check failed: len(sig) == 64')
    out = b64u(body + sig)
    if not (len(out) == 103):
        raise ValueError('check failed: len(out) == 103')
    return out


def decode_signed(payload: str, n_zones: int, public_key) -> dict:
    """Strict decode + Ed25519 verification. Raises PacketError on any defect, including a forged signature."""
    from cryptography.exceptions import InvalidSignature
    if not isinstance(payload, str) or not SIGNED_RE.match(payload):
        raise PacketError("signed payload must be exactly 103 base64url chars")
    raw = b64u_decode(payload)
    if len(raw) != SIGNED_LEN or b64u(raw) != payload:
        raise PacketError("non-canonical signed frame")
    if raw[0] != SIGNED_VERSION:
        raise PacketError(f"unsupported version {raw[0]}")
    if not (1 <= n_zones <= SIGNED_MAX_ZONES):
        raise PacketError(f"signed frame carries 1..{SIGNED_MAX_ZONES} zones")
    try:
        public_key.verify(raw[SIGNED_BODY:], raw[:SIGNED_BODY])
    except InvalidSignature:
        raise PacketError("Ed25519 signature invalid") from None
    bits = int.from_bytes(raw[5:SIGNED_BODY], "little")
    codes = []
    for i in range(SIGNED_MAX_ZONES):
        code = (bits >> (3 * i)) & 0b111
        if i >= n_zones:
            if code != 0:
                raise PacketError(f"non-zero tail at slot {i}")
            continue
        if code not in CODES:
            raise PacketError(f"reserved code {code} at slot {i}")
        codes.append(code)
    return {"version": raw[0], "site_hash": (raw[1] << 8) | raw[2], "session_id": raw[3], "revision_seq": raw[4], "codes": codes}


# ---------------------------------------------------------------- v4.2 · 0x04 Timestamped Signed Warden Frame (TTL anti-replay)
# 78 bytes = [0x04][site_hash:2][revision_seq][issued_ts: uint32 BE unix s][codes: 6 bytes = 16 zones x 3 bits][Ed25519: 64]
# The signature covers bytes 0..13. 78 bytes -> exactly 104 base64url chars (no padding). Receivers reject frames older than 15 min.
TS_VERSION = 0x04
TS_LEN = 78
TS_BODY = 14
TS_MAX_ZONES = 16
TS_TTL_S = 900
TS_RE = re.compile(r"^[A-Za-z0-9_-]{104}$")


def ts_body(site_hash: int, revision_seq: int, issued_ts: int, codes: list[int]) -> bytes:
    if not (0 <= site_hash <= 0xFFFF and 0 <= revision_seq <= 255 and 0 <= issued_ts <= 0xFFFFFFFF):
        raise PacketError("header field out of range")
    if not (1 <= len(codes) <= TS_MAX_ZONES):
        raise PacketError(f"timestamped frame carries 1..{TS_MAX_ZONES} zones")
    buf = bytearray(TS_BODY)
    buf[0], buf[1], buf[2], buf[3] = TS_VERSION, site_hash >> 8, site_hash & 0xFF, revision_seq
    buf[4:8] = issued_ts.to_bytes(4, "big")
    for i, code in enumerate(codes):
        if code not in CODES:
            raise PacketError(f"invalid code {code} at slot {i}")
        for k in range(3):
            b = 3 * i + k
            if (code >> k) & 1:
                buf[8 + b // 8] |= 1 << (b % 8)
    return bytes(buf)


def encode_ts(site_hash: int, revision_seq: int, issued_ts: int, codes: list[int], private_key) -> str:
    body = ts_body(site_hash, revision_seq, issued_ts, codes)
    out = b64u(body + private_key.sign(body))
    if not (len(out) == 104):
        raise ValueError('check failed: len(out) == 104')
    return out


def decode_ts(payload: str, n_zones: int, public_key, now: int | None = None, ttl: int = TS_TTL_S, skew: int = 120) -> dict:
    """Strict decode + Ed25519 + TTL. `skew` tolerates a phone clock up to 2 min behind the console clock."""
    import time as _t
    from cryptography.exceptions import InvalidSignature
    if not isinstance(payload, str) or not TS_RE.match(payload):
        raise PacketError("timestamped payload must be exactly 104 base64url chars")
    raw = b64u_decode(payload)
    if len(raw) != TS_LEN or b64u(raw) != payload or raw[0] != TS_VERSION:
        raise PacketError("not a canonical 0x04 frame")
    if not (1 <= n_zones <= TS_MAX_ZONES):
        raise PacketError(f"timestamped frame carries 1..{TS_MAX_ZONES} zones")
    try:
        public_key.verify(raw[TS_BODY:], raw[:TS_BODY])
    except InvalidSignature:
        raise PacketError("Ed25519 signature invalid") from None
    issued = int.from_bytes(raw[4:8], "big")
    age = (int(_t.time()) if now is None else now) - issued
    if age > ttl or age < -skew:
        raise PacketError(f"frame expired (age {age} s, TTL {ttl} s)")
    bits = int.from_bytes(raw[8:TS_BODY], "little")
    codes = []
    for i in range(TS_MAX_ZONES):
        code = (bits >> (3 * i)) & 0b111
        if i >= n_zones:
            if code != 0:
                raise PacketError(f"non-zero tail at slot {i}")
            continue
        if code not in CODES:
            raise PacketError(f"reserved code {code} at slot {i}")
        codes.append(code)
    return {"version": 4, "site_hash": (raw[1] << 8) | raw[2], "revision_seq": raw[3], "issued_ts": issued, "age_s": age, "codes": codes}


# ---------------------------------------------------------------- 0x05 · incident-bound signed snapshot (v5.1)
# body (20 bytes): [0x05][site_hash:2 BE][incident_id:4 BE][revision:2 BE][issued_ts:4 BE][obs_age_10s:1][codes:6]
# + Ed25519 signature (64 bytes) over the body = 84 bytes = 112 base64url characters (no padding).
INC_VERSION = 0x05
INC_LEN = 84
INC_BODY = 20
INC_MAX_ZONES = 16
INC_TTL_S = 900
INC_RE = re.compile(r"^[A-Za-z0-9_-]{112}$")


def incident_id_of(session_uuid: str) -> int:
    import hashlib as _h
    return int.from_bytes(_h.sha256(session_uuid.encode()).digest()[:4], "big") or 1


def inc_body(site_hash: int, incident_id: int, revision: int, issued_ts: int, obs_age_10s: int, codes: list[int]) -> bytes:
    if not (0 <= site_hash <= 0xFFFF and 1 <= incident_id <= 0xFFFFFFFF and 0 <= issued_ts <= 0xFFFFFFFF and 0 <= obs_age_10s <= 255):
        raise PacketError("header field out of range")
    if not (0 <= revision <= 0xFFFF):
        raise PacketError("revision out of range (0..65535)")
    if not (1 <= len(codes) <= INC_MAX_ZONES):
        raise PacketError(f"incident frame carries 1..{INC_MAX_ZONES} zones")
    buf = bytearray(INC_BODY)
    buf[0] = INC_VERSION
    buf[1:3] = site_hash.to_bytes(2, "big"); buf[3:7] = incident_id.to_bytes(4, "big")
    buf[7:9] = revision.to_bytes(2, "big"); buf[9:13] = issued_ts.to_bytes(4, "big"); buf[13] = obs_age_10s
    for i, code in enumerate(codes):
        if code not in CODES:
            raise PacketError(f"invalid code {code} at slot {i}")
        for k in range(3):
            b = 3 * i + k
            if (code >> k) & 1:
                buf[14 + b // 8] |= 1 << (b % 8)
    return bytes(buf)


def encode_inc(site_hash: int, incident_id: int, revision: int, issued_ts: int, obs_age_10s: int, codes: list[int], private_key) -> str:
    body = inc_body(site_hash, incident_id, revision, issued_ts, obs_age_10s, codes)
    out = b64u(body + private_key.sign(body))
    if not (len(out) == 112):
        raise ValueError('check failed: len(out) == 112')
    return out


def decode_inc(payload: str, n_zones: int, public_key, now: int | None = None, ttl: int = INC_TTL_S, skew: int = 120,
               site_hash: int | None = None) -> dict:
    """Strict decode + Ed25519 + TTL (+ optional pinned venue). `skew`: phone clock up to 2 min behind the console."""
    import time as _t
    from cryptography.exceptions import InvalidSignature
    if not isinstance(payload, str) or not INC_RE.match(payload):
        raise PacketError("incident payload must be exactly 112 base64url chars")
    raw = b64u_decode(payload)
    if len(raw) != INC_LEN or b64u(raw) != payload or raw[0] != INC_VERSION:
        raise PacketError("not a canonical 0x05 frame")
    if not (1 <= n_zones <= INC_MAX_ZONES):
        raise PacketError(f"incident frame carries 1..{INC_MAX_ZONES} zones")
    try:
        public_key.verify(raw[INC_BODY:], raw[:INC_BODY])
    except InvalidSignature:
        raise PacketError("Ed25519 signature invalid") from None
    sh = int.from_bytes(raw[1:3], "big")
    if site_hash is not None and sh != site_hash:
        raise PacketError("frame is for another venue")
    issued = int.from_bytes(raw[9:13], "big")
    age = (int(_t.time()) if now is None else now) - issued
    if age > ttl or age < -skew:
        raise PacketError(f"frame expired (age {age} s, TTL {ttl} s)")
    bits = int.from_bytes(raw[14:INC_BODY], "little")
    codes = []
    for i in range(INC_MAX_ZONES):
        code = (bits >> (3 * i)) & 0b111
        if i >= n_zones:
            if code != 0:
                raise PacketError(f"non-zero tail at slot {i}")
            continue
        if code not in CODES:
            raise PacketError(f"reserved code {code} at slot {i}")
        codes.append(code)
    return {"version": 5, "site_hash": sh, "incident_id": int.from_bytes(raw[3:7], "big"), "revision": int.from_bytes(raw[7:9], "big"),
            "issued_ts": issued, "obs_age_s": raw[13] * 10, "age_s": age, "codes": codes}
