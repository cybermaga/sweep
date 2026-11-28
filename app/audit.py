"""Signed incident audit + ALL CLEAR clearance certificate.

The quote chain is read live from chDB (events table). Every entry is hashed into a SHA-256 chain
(h_i = sha256(h_{i-1} || canonical(entry_i))), and the whole document is signed with a local Ed25519 key
(created once under <data>/keys, mode 0600). The public key is embedded so anyone can verify offline.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

from . import codec


def canonical(obj) -> bytes:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


class Signer:
    def __init__(self, key_dir: Path):
        key_dir.mkdir(parents=True, exist_ok=True)
        p = key_dir / "audit_ed25519.pem"
        if p.exists():
            self.key = serialization.load_pem_private_key(p.read_bytes(), password=None)
        else:
            self.key = Ed25519PrivateKey.generate()
            fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as f:
                f.write(self.key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
        raw = self.key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
        self.public_hex = raw.hex()
        self.public_b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")     # 32 bytes -> 43 chars (receiver venueKey)

    def sign(self, body: dict) -> dict:
        return {**body, "signature": {"alg": "Ed25519", "public_key": self.public_hex, "signed": "canonical JSON of the document without 'signature'",
                                      "value": self.key.sign(canonical(body)).hex()}}


def verify(doc: dict) -> bool:
    body = {k: v for k, v in doc.items() if k != "signature"}
    try:
        Ed25519PublicKey.from_public_bytes(bytes.fromhex(doc["signature"]["public_key"])).verify(bytes.fromhex(doc["signature"]["value"]), canonical(body))
        return True
    except Exception:  # noqa: BLE001
        return False


def quote_chain(rows: list[dict]) -> tuple[list[dict], str]:
    h = hashlib.sha256(b"SWEEP-AUDIT-v1").hexdigest()
    out = []
    for r in rows:
        res = json.loads(r["result_json"])
        entry = {"seq": int(r["seq"]), "report_id": r["report_id"], "created_at": r["created_at"], "engine": r["engine"],
                 "source": r["source"], "transcript": r["transcript"],
                 "changes": [{"revision": fr["revision"], "slot": ch["slot"], "before": ch["before"], "after": ch["after"],
                              "reason": ch.get("reason"), "quote": ch.get("quote"), **({"callsign": ch["callsign"]} if ch.get("callsign") else {})}
                             for fr in res["frames"] for ch in fr["changes"]]}
        h = hashlib.sha256(bytes.fromhex(h) + canonical(entry)).hexdigest()
        out.append({**entry, "chain_sha256": h})
    return out, h


def snapshot_block(snap: dict, n_zones: int) -> dict:
    raw = base64.urlsafe_b64decode(snap["payload"])
    codec.decode(snap["payload"], n_zones)            # strict: version, CRC-16, reserved codes
    return {"payload": snap["payload"], "bytes": len(raw), "crc16_ibm3740": f"0x{raw[31]:02x}{raw[32]:02x}",
            "crc_verified": True, "revision": snap["revision"], "site_hash": snap["site_hash"]}
