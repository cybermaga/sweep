"""v10 · responder transfer: one immutable snapshot -> unchanged 0x05 status frame + separately signed operation context.

0x05 (84 raw bytes = 112 base64url chars) is NOT changed here: codec.encode_inc is called exactly as before, once.
The SWEEP_OPERATION_CONTEXT v1 envelope is a separate, bounded binary object (never called 0x05):

  off      len  field
  0        2    magic "SC"
  2        1    version 0x01
  3        16   incident session UUID (raw bytes)
  19       4    wire incident id (u32 BE, same as in 0x05)
  23       2    operational revision (u16 BE, same as in 0x05)
  25       32   SHA-256 of the exact raw 84-byte 0x05 frame (base64url-decoded bytes, canonical round trip checked)
  57       32   full manifest SHA-256
  89       32   operational profile SHA-256 (exact bytes of operational_profiles/<site_id>.json)
  121      32   policy table SHA-256 (exact bytes served at /profiles/policy.json = canonical JSON)
  153      1    mode (0 none · 1 fire · 2 earthquake · 3 shelter · 4 blackout)
  154      1    phase (0 none · 1 active_shaking · 2 post_shaking)
  155      1    n zones (1..16)
  156      n    per-zone flags: 1 smoke · 2 door locked · 4 excluded from paths by policy · 8 exposed · 16 eligible target
                 · 32 blocked target · 64 person reported
  156+n    n    per-zone observation age in minutes: 0..252 exact · 253 = at least 253 min (saturated) · 254 = no observation
  156+2n   4    issued_at (u32 unix s)
  160+2n   4    expires_at (u32 unix s)
  164+2n   8    signer key id = SHA-256(raw 32-byte public key)[:8]
  172+2n   64   Ed25519 signature over DOMAIN || bytes[0:172+2n]

Total 236 + 2n bytes (n = 12 -> 260 bytes = 347 base64url chars; max n = 16 -> 358 chars). Signature domain separation
keeps a context signature from ever validating as a 0x0x frame (and vice versa).
"""
from __future__ import annotations

import hashlib
import json
import re
import time
import uuid

from . import codec
from . import operational_profiles as OP

DOMAIN = b"SWEEP_OPERATION_CONTEXT/v1\x00"
MAGIC = b"SC"
CTX_VERSION = 1
CTX_MAX_ZONES = 16
CTX_MAX_CHARS = 360
CTX_TTL_S = codec.INC_TTL_S
MODE_CODE = {"none": 0, "fire": 1, "earthquake": 2, "shelter": 3, "blackout": 4}
PHASE_CODE = {None: 0, "active_shaking": 1, "post_shaking": 2}
F_SMOKE, F_LOCKED, F_EXCLUDED, F_EXPOSED, F_TARGET, F_BLOCKED_TARGET, F_PERSON = 1, 2, 4, 8, 16, 32, 64
AGE_SAT, AGE_NONE = 253, 254
# ---- SWEEP_FLOOR_SNAPSHOT v1 (additive; NOT 0x05, NOT the operation context): one signed object for venues with MORE than 16 zones.
#   off      len  field
#   0        2    magic "SF"
#   2        1    version 0x01
#   3        16   incident session UUID (raw)
#   19       4    wire incident id (u32 BE, = codec.incident_id_of)
#   23       2    operational revision (u16 BE)
#   25       32   full manifest SHA-256
#   57       32   operational profile SHA-256 (exact file bytes)
#   89       32   policy table SHA-256
#   121      1    mode (0..4)     122  1  phase (0..2)     123  1  n zones (1..64)
#   124      n    per-zone state: bits0-1 inspection (0 NO_REPORT, 1 UNCONFIRMED, 2 REPORTED_CLEAR, 3 PERSON_INSIDE) · bit2 smoke
#                 · bit3 door locked · bit4 excluded by policy · bit5 exposed · bit6 eligible target · bit7 blocked target
#   124+n    n    per-zone observation age in minutes (0..252 exact · 253 saturated · 254 no observation)
#   124+2n   4    issued_at (u32)   128+2n  4  expires_at (u32)   132+2n  8  signer key id (SHA-256(pub)[:8])
#   140+2n   64   Ed25519 signature over FLOOR_DOMAIN || bytes[0:140+2n]
# Total 204 + 2n bytes (n = 39 -> 282 bytes = 376 base64url chars). It is a single bounded QR symbol (never audio). Signature domain
# separation keeps it from validating as 0x05 / context and vice versa. Verified on a phone only with the pinned coordinator key.
FLOOR_DOMAIN = b"SWEEP_FLOOR_SNAPSHOT/v1\x00"
FLOOR_MAGIC = b"SF"
FLOOR_VERSION = 1
FLOOR_MAX_ZONES = 64
FLOOR_MAX_CHARS = 460
INSP_CODE = {"NO_REPORT": 0, "UNCONFIRMED": 1, "REPORTED_CLEAR": 2, "PERSON_INSIDE": 3}
INSP_NAME = {v: k for k, v in INSP_CODE.items()}
FS_SMOKE, FS_LOCKED, FS_EXCLUDED, FS_EXPOSED, FS_TARGET, FS_BLOCKED = 4, 8, 16, 32, 64, 128
RETURN_PREFIX = "SRR1."
RETURN_MAX = 600
RETURN_ACTIONS = {"PERSON_EVACUATED"}
REQ_RE = re.compile(r"^[A-Za-z0-9_-]{8,40}$")
CALLSIGN_RE = re.compile(r"^[A-Za-z0-9 _-]{1,24}$")


class ContextError(ValueError):
    pass


def key_id(public_raw: bytes) -> bytes:
    return hashlib.sha256(public_raw).digest()[:8]


def age_byte(age_s: float | None) -> int:
    if age_s is None:
        return AGE_NONE
    m = int(max(0.0, age_s) // 60)
    return AGE_SAT if m >= AGE_SAT else m


def context_body(incident_uuid: str, wire_id: int, op_rev: int, frame_raw: bytes, manifest_sha: str, profile_sha: str,
                 policy_sha: str, mode: str, phase: str | None, flags: list[int], ages: list[int], issued: int, expires: int,
                 kid: bytes) -> bytes:
    n = len(flags)
    if not (1 <= n <= CTX_MAX_ZONES) or len(ages) != n:
        raise ContextError(f"context carries 1..{CTX_MAX_ZONES} zones")
    if len(frame_raw) != codec.INC_LEN:
        raise ContextError("frame must be the exact raw 84-byte 0x05 frame")
    if not (0 <= op_rev <= 0xFFFF and 1 <= wire_id <= 0xFFFFFFFF and 0 <= issued < expires <= 0xFFFFFFFF):
        raise ContextError("header field out of range")
    if mode not in MODE_CODE or phase not in PHASE_CODE or len(kid) != 8:
        raise ContextError("unknown mode / phase / key id")
    if any(not (0 <= f <= 127) for f in flags) or any(not (0 <= a <= AGE_NONE) for a in ages):
        raise ContextError("flag / age out of range")
    b = bytearray()
    b += MAGIC + bytes([CTX_VERSION]) + uuid.UUID(incident_uuid).bytes + wire_id.to_bytes(4, "big") + op_rev.to_bytes(2, "big")
    b += hashlib.sha256(frame_raw).digest() + bytes.fromhex(manifest_sha) + bytes.fromhex(profile_sha) + bytes.fromhex(policy_sha)
    b += bytes([MODE_CODE[mode], PHASE_CODE[phase], n]) + bytes(flags) + bytes(ages)
    b += issued.to_bytes(4, "big") + expires.to_bytes(4, "big") + kid
    if not (len(b) == 172 + 2 * n):
        raise ValueError('check failed: len(b) == 172 + 2 * n')
    return bytes(b)


def encode_context(body: bytes, private_key) -> str:
    out = codec.b64u(body + private_key.sign(DOMAIN + body))
    if len(out) > CTX_MAX_CHARS:
        raise ContextError(f"context is {len(out)} chars (limit {CTX_MAX_CHARS})")
    return out


def decode_context(payload: str, public_raw: bytes) -> dict:
    """Strict decode + key id + domain-separated Ed25519. Binding checks (frame / incident / profile / expiry) are separate."""
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
    if not isinstance(payload, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,%d}" % CTX_MAX_CHARS, payload):
        raise ContextError("context must be base64url, at most %d chars" % CTX_MAX_CHARS)
    raw = codec.b64u_decode(payload)
    if codec.b64u(raw) != payload:
        raise ContextError("non-canonical base64url")
    if len(raw) < 3 or raw[:2] != MAGIC:
        raise ContextError("not an operation context")
    if raw[2] != CTX_VERSION:
        raise ContextError(f"unknown context version {raw[2]}")
    if len(raw) < 156:
        raise ContextError("truncated context")
    n = raw[155]
    if not (1 <= n <= CTX_MAX_ZONES) or len(raw) != 236 + 2 * n:
        raise ContextError("context length does not match its zone count")
    body, sig = raw[:172 + 2 * n], raw[172 + 2 * n:]
    if body[164 + 2 * n:172 + 2 * n] != key_id(public_raw):
        raise ContextError("signed by an unknown key")
    try:
        Ed25519PublicKey.from_public_bytes(public_raw).verify(sig, DOMAIN + body)
    except InvalidSignature:
        raise ContextError("context signature invalid") from None
    inv_mode = {v: k for k, v in MODE_CODE.items()}
    inv_phase = {v: k for k, v in PHASE_CODE.items()}
    if body[153] not in inv_mode or body[154] not in inv_phase:
        raise ContextError("unknown mode / phase code")
    return {"version": raw[2], "incident_uuid": str(uuid.UUID(bytes=bytes(body[3:19]))), "wire_id": int.from_bytes(body[19:23], "big"),
            "op_rev": int.from_bytes(body[23:25], "big"), "frame_sha256": body[25:57].hex(), "manifest_sha256": body[57:89].hex(),
            "profile_sha256": body[89:121].hex(), "policy_sha256": body[121:153].hex(), "mode": inv_mode[body[153]], "phase": inv_phase[body[154]],
            "n": n, "flags": list(body[156:156 + n]), "ages": list(body[156 + n:156 + 2 * n]),
            "issued_at": int.from_bytes(body[156 + 2 * n:160 + 2 * n], "big"), "expires_at": int.from_bytes(body[160 + 2 * n:164 + 2 * n], "big")}


def check_binding(ctx: dict, frame_payload: str, manifest_sha: str, profile_sha: str, now: int | None = None, skew: int = 120) -> None:
    """Context must match the exact accepted status frame, venue, profile and policy, and be within its validity window."""
    raw = codec.b64u_decode(frame_payload)
    if len(raw) != codec.INC_LEN or codec.b64u(raw) != frame_payload:
        raise ContextError("status frame is not a canonical 84-byte 0x05 frame")
    if hashlib.sha256(raw).hexdigest() != ctx["frame_sha256"]:
        raise ContextError("context belongs to a different status frame")
    if int.from_bytes(raw[3:7], "big") != ctx["wire_id"]:
        raise ContextError("context belongs to a different incident")
    if int.from_bytes(raw[7:9], "big") != ctx["op_rev"]:
        raise ContextError("context revision does not match the status frame")
    if ctx["manifest_sha256"] != manifest_sha:
        raise ContextError("context is for another venue plan")
    if ctx["profile_sha256"] != profile_sha:
        raise ContextError("context is for another operational profile")
    if ctx["policy_sha256"] != OP.POLICY_SHA256:
        raise ContextError("context uses an unknown policy table")
    t = int(time.time()) if now is None else now
    if t > ctx["expires_at"]:
        raise ContextError("context expired")
    if ctx["issued_at"] > t + skew:
        raise ContextError("context issued in the future")


def floor_body(incident_uuid: str, wire_id: int, op_rev: int, manifest_sha: str, profile_sha: str, policy_sha: str, mode: str, phase: str | None,
               states: list[int], ages: list[int], issued: int, expires: int, kid: bytes) -> bytes:
    n = len(states)
    if not (1 <= n <= FLOOR_MAX_ZONES) or len(ages) != n:
        raise ContextError(f"floor snapshot carries 1..{FLOOR_MAX_ZONES} zones")
    if not (0 <= op_rev <= 0xFFFF and 1 <= wire_id <= 0xFFFFFFFF and 0 <= issued < expires <= 0xFFFFFFFF):
        raise ContextError("header field out of range")
    if mode not in MODE_CODE or phase not in PHASE_CODE or len(kid) != 8:
        raise ContextError("unknown mode / phase / key id")
    if any(not (0 <= f <= 255) for f in states) or any(not (0 <= a <= AGE_NONE) for a in ages):
        raise ContextError("state / age out of range")
    b = bytearray()
    b += FLOOR_MAGIC + bytes([FLOOR_VERSION]) + uuid.UUID(incident_uuid).bytes + wire_id.to_bytes(4, "big") + op_rev.to_bytes(2, "big")
    b += bytes.fromhex(manifest_sha) + bytes.fromhex(profile_sha) + bytes.fromhex(policy_sha)
    b += bytes([MODE_CODE[mode], PHASE_CODE[phase], n]) + bytes(states) + bytes(ages)
    b += issued.to_bytes(4, "big") + expires.to_bytes(4, "big") + kid
    if not (len(b) == 140 + 2 * n):
        raise ValueError('check failed: len(b) == 140 + 2 * n')
    return bytes(b)


def encode_floor(body: bytes, private_key) -> str:
    out = codec.b64u(body + private_key.sign(FLOOR_DOMAIN + body))
    if len(out) > FLOOR_MAX_CHARS:
        raise ContextError(f"floor snapshot is {len(out)} chars (limit {FLOOR_MAX_CHARS})")
    return out


def decode_floor(payload: str, public_raw: bytes) -> dict:
    """Strict decode + key id + domain-separated Ed25519. Binding / freshness checks are separate (check_floor_binding)."""
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
    if not isinstance(payload, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,%d}" % FLOOR_MAX_CHARS, payload):
        raise ContextError("floor snapshot must be base64url, at most %d chars" % FLOOR_MAX_CHARS)
    raw = codec.b64u_decode(payload)
    if codec.b64u(raw) != payload:
        raise ContextError("non-canonical base64url")
    if len(raw) < 3 or raw[:2] != FLOOR_MAGIC:
        raise ContextError("not a floor snapshot")
    if raw[2] != FLOOR_VERSION:
        raise ContextError(f"unknown floor snapshot version {raw[2]}")
    if len(raw) < 124:
        raise ContextError("truncated floor snapshot")
    n = raw[123]
    if not (1 <= n <= FLOOR_MAX_ZONES) or len(raw) != 204 + 2 * n:
        raise ContextError("floor snapshot length does not match its zone count")
    body, sig = raw[:140 + 2 * n], raw[140 + 2 * n:]
    if body[132 + 2 * n:140 + 2 * n] != key_id(public_raw):
        raise ContextError("signed by an unknown key")
    try:
        Ed25519PublicKey.from_public_bytes(public_raw).verify(sig, FLOOR_DOMAIN + body)
    except InvalidSignature:
        raise ContextError("floor snapshot signature invalid") from None
    inv_mode = {v: k for k, v in MODE_CODE.items()}
    inv_phase = {v: k for k, v in PHASE_CODE.items()}
    if body[121] not in inv_mode or body[122] not in inv_phase:
        raise ContextError("unknown mode / phase code")
    return {"version": raw[2], "incident_uuid": str(uuid.UUID(bytes=bytes(body[3:19]))), "wire_id": int.from_bytes(body[19:23], "big"),
            "op_rev": int.from_bytes(body[23:25], "big"), "manifest_sha256": body[25:57].hex(), "profile_sha256": body[57:89].hex(),
            "policy_sha256": body[89:121].hex(), "mode": inv_mode[body[121]], "phase": inv_phase[body[122]], "n": n,
            "states": list(body[124:124 + n]), "ages": list(body[124 + n:124 + 2 * n]),
            "issued_at": int.from_bytes(body[124 + 2 * n:128 + 2 * n], "big"), "expires_at": int.from_bytes(body[128 + 2 * n:132 + 2 * n], "big"),
            "digest": hashlib.sha256(raw).hexdigest()}


def check_floor_binding(f: dict, manifest_sha: str, profile_sha: str, n_zones: int, now: int | None = None, skew: int = 120) -> None:
    if f["manifest_sha256"] != manifest_sha:
        raise ContextError("floor snapshot is for another venue plan")
    if f["profile_sha256"] != profile_sha:
        raise ContextError("floor snapshot is for another operational profile")
    if f["policy_sha256"] != OP.POLICY_SHA256:
        raise ContextError("floor snapshot uses an unknown policy table")
    if f["n"] != n_zones:
        raise ContextError("floor snapshot is missing zones or carries extra zones for this plan")
    t = int(time.time()) if now is None else now
    if t > f["expires_at"]:
        raise ContextError("floor snapshot expired")
    if f["issued_at"] > t + skew:
        raise ContextError("floor snapshot issued in the future")


def _zone_arrays(svc, s, mode, phase, now):
    """Per-zone policy/fact flags (context format) and observation ages. Shared by the context and the floor snapshot."""
    pol = svc._policy(s)
    ages = {sl: now - t for sl, t in s.slot_observed_ts.items()}
    flags = []
    for i in range(s.n):
        f = s.facts.get(i) or {}
        v = (F_SMOKE if f.get("smoke") else 0) | (F_LOCKED if f.get("door") == "LOCKED" else 0)
        if any(r in OP.POLICY[OP.policy_key(mode, phase)]["exclude"] for r in pol.get("restricted", {}).get(str(i), [])):
            v |= F_EXCLUDED
        v |= F_EXPOSED if i in pol.get("exposed", []) else 0
        v |= F_TARGET if i in pol.get("targets", []) else 0
        v |= F_BLOCKED_TARGET if i in pol.get("blocked_targets", []) else 0
        v |= F_PERSON if s.state[i]["inspection_status"] == "PERSON_INSIDE" else 0
        flags.append(v)
    return flags, [age_byte(ages.get(i)) for i in range(s.n)]


def _build_floor(svc, signer, s, now) -> dict:
    """Called with svc.lock held: one committed snapshot -> one signed floor object. Never truncates; unsupported cases say why."""
    if s.op_rev > 0xFFFF:
        return {"unsupported": "operational revision exceeds 65535: start a new incident"}
    if s.n > FLOOR_MAX_ZONES:
        return {"unsupported": f"Full-floor transfer supports up to {FLOOR_MAX_ZONES} zones; this venue has {s.n}"}
    if s.profile is None:
        return {"unsupported": "No operational profile for this plan: no signed floor snapshot"}
    mode, phase = svc.protocols.mode(s)
    flags, ages = _zone_arrays(svc, s, mode, phase, now)
    states = []
    for i in range(s.n):
        fl = flags[i]
        v = INSP_CODE[s.state[i]["inspection_status"]]
        v |= FS_SMOKE if fl & F_SMOKE else 0
        v |= FS_LOCKED if fl & F_LOCKED else 0
        v |= FS_EXCLUDED if fl & F_EXCLUDED else 0
        v |= FS_EXPOSED if fl & F_EXPOSED else 0
        v |= FS_TARGET if fl & F_TARGET else 0
        v |= FS_BLOCKED if fl & F_BLOCKED_TARGET else 0
        states.append(v)
    issued = int(now)
    wire = codec.incident_id_of(s.uuid)
    pub_raw = bytes.fromhex(signer.public_hex)
    body = floor_body(s.uuid, wire, s.op_rev, s.sha, s.profile["_sha256"], OP.POLICY_SHA256, mode, phase if mode == "earthquake" else None,
                      states, ages, issued, issued + codec.INC_TTL_S, key_id(pub_raw))
    try:
        payload = encode_floor(body, signer.key)
    except ContextError as e:
        return {"unsupported": str(e)}
    digest = hashlib.sha256(codec.b64u_decode(payload)).hexdigest()
    svc.transfers.setdefault(s.uuid, {})[digest] = {"op_rev": s.op_rev, "issued": issued}      # a responder return may reference this digest
    return {"payload": payload, "chars": len(payload), "bytes": len(body) + 64, "protocol": "SWEEP_FLOOR_SNAPSHOT v1", "n": s.n, "op_rev": s.op_rev,
            "incident_id": f"0x{wire:08x}", "digest": digest, "mode": mode, "phase": phase, "issued_at": issued, "expires_at": issued + codec.INC_TTL_S,
            "provenance": s.profile["provenance"], "audio": "unavailable (QR only)"}


def _build_groups(svc, signer, s, now) -> dict:
    """Called with svc.lock held. 39 rooms -> 16 group codes (conservative projection) -> ONE unchanged-format 0x05 frame bound to the 16-group
    manifest. It is a different canonical venue: it never reinterprets an old 39-room snapshot and never claims exact room state."""
    from . import groups as G
    if s.manifest["site_id"] != G.SOURCE_SITE:
        return {"unsupported": "No 16-group mapping exists for this venue"}
    if s.op_rev > 0xFFFF:
        return {"unsupported": "operational revision exceeds 65535: start a new incident"}
    gm, gsha, gsite, gprof = G.group_manifest()
    if gprof.get("source_manifest_sha256") != s.sha:
        return {"unsupported": "the 16-group mapping is not bound to this incident's manifest"}
    ages = {sl: now - t for sl, t in s.slot_observed_ts.items()}
    proj = G.project(s.manifest, s.state, s.facts, ages, float((gprof.get("freshness") or {}).get("route_max_observation_age_s", 900)))
    codes = [p["code"] for p in proj]
    obs = [now - t for sl, t in s.slot_observed_ts.items() if s.state[sl]["inspection_status"] != "NO_REPORT" or s.state[sl]["door_access"] != "UNKNOWN"]
    obs_age = min(255, max(0, int(max(obs) if obs else 0)) // 10)
    wire, issued = codec.incident_id_of(s.uuid), int(now)
    payload = codec.encode_inc(gsite, wire, s.op_rev, issued, obs_age, codes, signer.key)
    raw = codec.b64u_decode(payload)
    cnt = {"clear": sum(1 for c in codes if c == 1), "recheck": sum(1 for c in codes if c == 3), "person": sum(1 for c in codes if c == 6), "unknown": sum(1 for c in codes if c == 0)}
    rooms = {k: sum(1 for i in range(s.n) if s.state[i]["inspection_status"] == k) for k in ("NO_REPORT", "UNCONFIRMED", "REPORTED_CLEAR", "PERSON_INSIDE")}
    return {"payload": payload, "chars": len(payload), "bytes": len(raw), "frame": 5, "op_rev": s.op_rev, "incident_id": f"0x{wire:08x}",
            "frame_sha256": hashlib.sha256(raw).hexdigest(), "issued_at": issued, "expires_at": issued + codec.INC_TTL_S, "codes": codes,
            "group_manifest_sha256": gsha, "group_site_hash": f"0x{gsite:04x}", "mapping_sha256": G.mapping_sha256(), "source_manifest_sha256": s.sha,
            "groups": proj, "group_counts": {**cnt, "denominator": 16}, "room_counts": {**rooms, "denominator": s.n},
            "label": "16 logical zones · rehearsal abstraction of the 39 rooms · conservative, details may be incomplete", "audio": "same 0x05 frame (status only)"}


def build(svc, signer, session_uuid: str, expected_op_rev: int | None = None) -> dict:
    """Capture ONE committed snapshot under the service lock, sign 0x05 once, bind the context to its exact bytes."""
    from .service import ApiError
    s = svc._existing(session_uuid)
    with svc.lock:
        if expected_op_rev is not None and expected_op_rev != s.op_rev:
            raise ApiError(409, f"stale: incident is at op_rev {s.op_rev}")
        if s.n > codec.INC_MAX_ZONES:
            floor = _build_floor(svc, signer, s, time.time())
            out = {"status": None, "context": None, "floor": floor, "groups": _build_groups(svc, signer, s, time.time()), "op_rev": s.op_rev, "n": s.n, "public_key_b64": signer.public_b64,
                   "key_id": key_id(bytes.fromhex(signer.public_hex)).hex(),
                   "limit": f"Compact signed transfer supports up to {codec.INC_MAX_ZONES} zones; this venue has {s.n}"}
        else:
            out = None
    if out is not None:
        if "payload" in out["floor"]:
            svc.field._log(s, "coordinator", "console", f"Transfer prepared · full-floor snapshot op_rev {out['op_rev']}", "TRANSFER_PREPARED", "transfer",
                           {"floor_digest": out["floor"]["digest"], "op_rev": out["op_rev"], "issued": out["floor"]["issued_at"]}, "COORDINATOR")
        return out
    with svc.lock:
        if expected_op_rev is not None and expected_op_rev != s.op_rev:
            raise ApiError(409, f"stale: incident is at op_rev {s.op_rev}")
        if s.op_rev > 0xFFFF:
            raise ApiError(409, "operational revision exceeds 65535: start a new incident")
        codes = svc.protocols.overlay(s, [codec.axes_code(s.state[i]["inspection_status"], s.state[i]["door_access"]) for i in range(s.n)])
        now = time.time()
        obs = [now - t for sl, t in s.slot_observed_ts.items() if s.state[sl]["inspection_status"] != "NO_REPORT" or s.state[sl]["door_access"] != "UNKNOWN"]
        obs_age = min(255, max(0, int(max(obs) if obs else 0)) // 10)
        op_rev, wire = s.op_rev, codec.incident_id_of(s.uuid)
        issued = int(now)
        payload = codec.encode_inc(s.site_hash, wire, op_rev, issued, obs_age, codes, signer.key)       # signed exactly once
        frame_raw = codec.b64u_decode(payload)
        frame_sha = hashlib.sha256(frame_raw).hexdigest()
        mode, phase = svc.protocols.mode(s)
        flags, age_b = _zone_arrays(svc, s, mode, phase, now)
        s_transfers = svc.transfers.setdefault(s.uuid, {})
        s_transfers[frame_sha] = {"op_rev": op_rev, "issued": issued}
        prof = s.profile
    svc.field._log(s, "coordinator", "console", f"Transfer prepared · 0x05 op_rev {op_rev}", "TRANSFER_PREPARED", "transfer",
                   {"frame_sha256": frame_sha, "op_rev": op_rev, "issued": issued}, "COORDINATOR")
    status = {"payload": payload, "chars": len(payload), "bytes": codec.INC_LEN, "frame": 5, "op_rev": op_rev,
              "incident_id": f"0x{wire:08x}", "frame_sha256": frame_sha, "issued_at": issued, "expires_at": issued + codec.INC_TTL_S,
              "codes": codes}
    if prof is None:
        context = {"unsupported": "No operational profile for this plan: status only, route context unavailable"}
    else:
        pub_raw = bytes.fromhex(signer.public_hex)
        body = context_body(s.uuid, wire, op_rev, frame_raw, s.sha, prof["_sha256"], OP.POLICY_SHA256, mode, phase if mode == "earthquake" else None,
                            flags, age_b, issued, issued + CTX_TTL_S, key_id(pub_raw))
        try:
            cp = encode_context(body, signer.key)
            context = {"payload": cp, "chars": len(cp), "bytes": len(body) + 64, "mode": mode, "phase": phase, "profile_sha256": prof["_sha256"],
                       "policy_sha256": OP.POLICY_SHA256, "provenance": prof["provenance"], "expires_at": issued + CTX_TTL_S}
        except ContextError as e:
            context = {"unsupported": str(e)}
    return {"status": status, "context": context, "op_rev": op_rev, "n": s.n, "public_key_b64": signer.public_b64,
            "key_id": key_id(bytes.fromhex(signer.public_hex)).hex()}


# ---------------------------------------------------------------- responder return QR (unsigned, untrusted, bounded)
def parse_return(code: str) -> dict:
    if not isinstance(code, str) or len(code) > RETURN_MAX or not code.startswith(RETURN_PREFIX):
        raise ContextError("not a SWEEP responder return code")
    try:
        raw = codec.b64u_decode(code[len(RETURN_PREFIX):])
        d = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise ContextError("malformed return code") from None
    keys = {"t", "v", "i", "m", "d", "r", "z", "q", "a", "c"}
    if not isinstance(d, dict) or set(d) != keys or d["t"] != "SWEEP_RESPONDER_RETURN" or d["v"] != 1:
        raise ContextError("unknown return schema")
    for k, rx in (("i", r"^[0-9a-f-]{36}$"), ("m", r"^[0-9a-f]{64}$"), ("d", r"^[0-9a-f]{64}$")):
        if not isinstance(d[k], str) or not re.fullmatch(rx, d[k]):
            raise ContextError(f"bad field {k}")
    if not isinstance(d["r"], int) or not (0 <= d["r"] <= 0xFFFF) or not isinstance(d["z"], int) or not (0 <= d["z"] < 64):
        raise ContextError("bad revision / zone")
    if not isinstance(d["q"], str) or not REQ_RE.fullmatch(d["q"]) or d["a"] not in RETURN_ACTIONS:
        raise ContextError("bad request id / action")
    if not isinstance(d["c"], str) or not CALLSIGN_RE.fullmatch(d["c"]):
        raise ContextError("bad callsign")
    return d


def encode_return(d: dict) -> str:
    return RETURN_PREFIX + codec.b64u(json.dumps(d, separators=(",", ":"), sort_keys=True).encode("utf-8"))


def accept_return(svc, session_uuid: str, code: str) -> dict:
    from .service import ApiError
    s = svc._existing(session_uuid)
    try:
        d = parse_return(code)
    except ContextError as e:
        raise ApiError(422, str(e)) from None
    if d["i"] != s.uuid:
        raise ApiError(409, "return belongs to a different incident")
    if d["m"] != s.sha:
        raise ApiError(409, "return belongs to a different venue plan")
    if d["z"] >= s.n:
        raise ApiError(422, "unknown zone")
    t = svc.transfers.get(s.uuid, {}).get(d["d"])
    if t is None or t["op_rev"] != d["r"]:
        raise ApiError(409, "return references a snapshot this console did not issue")
    with svc.field.lock:
        prior = svc.field.return_ids.get(s.uuid, {}).get(d["q"])
    if prior:
        item = next((x for x in svc.field.responders.get(s.uuid, []) if x["id"] == prior), None)
        return {"outcome": "DUPLICATE", "item": item}
    name = s.manifest["zones"][d["z"]]["name"]
    out = svc.field._add_pending(s, "return-qr", f"{name} — person evacuated", d["z"],
                                 {"request_id": d["q"], "op_rev": d["r"], "frame_sha256": d["d"], "callsign": d["c"], "channel": "return-qr",
                                  "authenticated": False})
    return out


def handoff_preview(svc, session_uuid: str) -> dict:
    """Read-only: what a responder would receive if the coordinator packaged the CURRENT committed revision now. Nothing is signed or recorded."""
    from . import groups as G
    s = svc._existing(session_uuid)
    with svc.lock:
        now = time.time()
        rooms = {k: sum(1 for i in range(s.n) if s.state[i]["inspection_status"] == k) for k in ("NO_REPORT", "UNCONFIRMED", "REPORTED_CLEAR", "PERSON_INSIDE")}
        base = {"op_rev": s.op_rev, "n": s.n, "signed": False, "room_counts": {**rooms, "denominator": s.n},
                "note": "Preview only. Signing happens when you press Prepare signed snapshot; only the receiving phone can verify it."}
        if s.n <= 16:
            return {**base, "kind": "compact", "label": f"compact 0x05 status · {s.n} rooms · status only",
                    "rows": [{"slot": z["slot"], "name": z["name"], "inspection": s.state[z["slot"]]["inspection_status"]} for z in s.manifest["zones"]]}
        if s.manifest["site_id"] != G.SOURCE_SITE:
            return {**base, "kind": "unsupported", "label": "no reviewed 16-sector grouping for this venue — the compact QR cannot carry it; full-floor QR or none"}
        gm, gsha, gsite, gprof = G.group_manifest()
        ages = {sl: now - t for sl, t in s.slot_observed_ts.items()}
        proj = G.project(s.manifest, s.state, s.facts, ages, float((gprof.get("freshness") or {}).get("route_max_observation_age_s", 900)))
        codes = [p["code"] for p in proj]
        cnt = {"clear": codes.count(1), "recheck": codes.count(3), "person": codes.count(6), "unknown": codes.count(0), "denominator": 16}
        return {**base, "kind": "groups", "label": "16 logical sectors · conservative projection of the 39 rooms · details may be incomplete",
                "groups": proj, "group_counts": cnt, "slot_group": {str(r["slot"]): i for i, p in enumerate(proj) for r in p["rows"]}}
