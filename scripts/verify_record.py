#!/usr/bin/env python3
"""Offline verifier for a SWEEP_SESSION_RECORD (v5.1 Gate 5).

    python3 scripts/verify_record.py <record.json> --pubkey <trusted_public_key_b64_or_hex>

* --pubkey is REQUIRED: the key embedded in the record is never trusted on its own (pass --allow-self-key only for format tests).
* Recomputes the SHA-256 quote chain from the transcripts/changes and verifies the Ed25519 signature over canonical JSON.
Exit code 0 = valid, 1 = invalid. No network access.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import sys

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey


def canonical(obj) -> bytes:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def parse_key(s: str) -> bytes:
    s = s.strip()
    if len(s) == 64 and all(c in "0123456789abcdefABCDEF" for c in s):
        return bytes.fromhex(s)
    raw = base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
    if len(raw) != 32:
        raise ValueError("public key must be 32 bytes (Ed25519)")
    return raw


def verify(doc: dict, pubkey: bytes | None, allow_self_key: bool = False) -> tuple[bool, list[str]]:
    errs = []
    if doc.get("type") != "SWEEP_SESSION_RECORD":
        errs.append("not a SWEEP_SESSION_RECORD")
    sig = doc.get("signature") or {}
    embedded = bytes.fromhex(sig.get("public_key", "")) if sig.get("public_key") else b""
    if pubkey is None:
        if not allow_self_key:
            return False, ["--pubkey is required (the embedded key is not trusted on its own)"]
        pubkey = embedded
    elif embedded and embedded != pubkey:
        errs.append("record was signed by a different key than the pinned --pubkey")
    # 1) quote chain recomputed from scratch
    h = hashlib.sha256(b"SWEEP-AUDIT-v1").hexdigest()
    for e in doc.get("quote_chain", []):
        entry = {k: v for k, v in e.items() if k != "chain_sha256"}
        h = hashlib.sha256(bytes.fromhex(h) + canonical(entry)).hexdigest()
        if e.get("chain_sha256") != h:
            errs.append(f"quote chain broken at seq {e.get('seq')}")
            break
    if (doc.get("verification") or {}).get("chain_sha256") != h:
        errs.append("chain head does not match verification.chain_sha256")
    # 2) Ed25519 over canonical JSON without 'signature'
    body = {k: v for k, v in doc.items() if k != "signature"}
    try:
        Ed25519PublicKey.from_public_bytes(pubkey).verify(bytes.fromhex(sig.get("value", "")), canonical(body))
    except Exception:  # noqa: BLE001
        errs.append("Ed25519 signature invalid for the pinned key")
    return not errs, errs


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("record"); ap.add_argument("--pubkey"); ap.add_argument("--allow-self-key", action="store_true")
    a = ap.parse_args(argv)
    doc = json.loads(open(a.record, encoding="utf-8").read())
    try:
        key = parse_key(a.pubkey) if a.pubkey else None
    except ValueError as e:
        print(f"INVALID · {e}"); return 1
    ok, errs = verify(doc, key, a.allow_self_key)
    if ok:
        c = doc.get("completion", {})
        print(f"VALID · {doc.get('incident_id')} · chain {doc['verification']['chain_sha256'][:12]} · {len(doc.get('quote_chain', []))} reports · "
              f"completion {c.get('status')} · {c.get('unresolved_count')} unresolved · not a safety certificate")
        return 0
    print("INVALID · " + "; ".join(errs))
    return 1


if __name__ == "__main__":
    sys.exit(main())
