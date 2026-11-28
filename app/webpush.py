"""Round 11 · Web Push for the lock-screen building alarm. RFC 8291 (aes128gcm message encryption) + RFC 8292 (VAPID, ES256).

Only the installed `cryptography` package is used. Subscriptions are stored under <data>/push/subscriptions.json, the VAPID
P-256 key under <data>/keys/vapid_p256.pem (mode 0600). Push endpoints are allow-listed to the real browser push services
(no SSRF to arbitrary hosts). Delivery needs the Mac to be online (Phase 2 · cloud reconnect); the alarm itself is then shown
by the phone's service worker even when the app is closed.
"""
from __future__ import annotations

from . import safehttp

import base64
import hashlib
import hmac
import json
import os
import struct
import threading
import time
import urllib.error
import urllib.parse
import urllib.error  # noqa: F401  (HTTPError raised by safehttp)
import urllib.parse  # noqa: F401
from pathlib import Path

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

PUSH_HOSTS = ("fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com")
PUSH_SUFFIXES = (".push.apple.com", ".notify.windows.com", ".push.services.mozilla.com")
VAPID_SUB = os.environ.get("SWEEP_VAPID_SUB", "mailto:warden@sweep.invalid")
RS = 4096


def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode("ascii").rstrip("=")


def b64u_dec(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _hmac(key: bytes, data: bytes) -> bytes:
    return hmac.new(key, data, hashlib.sha256).digest()


def _pub_bytes(pk) -> bytes:
    return pk.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def encrypt(plaintext: bytes, ua_public: bytes, auth_secret: bytes, as_private=None, salt: bytes | None = None) -> bytes:
    """RFC 8291 §3.4 / RFC 8188: one aes128gcm record, keyid = application-server public key."""
    if len(ua_public) != 65 or ua_public[0] != 4:
        raise ValueError("p256dh must be a 65-byte uncompressed P-256 point")
    if len(auth_secret) != 16:
        raise ValueError("auth secret must be 16 bytes")
    as_private = as_private or ec.generate_private_key(ec.SECP256R1())
    salt = salt or os.urandom(16)
    as_public = _pub_bytes(as_private.public_key())
    ua_key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_public)
    ecdh = as_private.exchange(ec.ECDH(), ua_key)
    prk_key = _hmac(auth_secret, ecdh)
    ikm = _hmac(prk_key, b"WebPush: info\x00" + ua_public + as_public + b"\x01")
    prk = _hmac(salt, ikm)
    cek = _hmac(prk, b"Content-Encoding: aes128gcm\x00\x01")[:16]
    nonce = _hmac(prk, b"Content-Encoding: nonce\x00\x01")[:12]
    if len(plaintext) + 1 + 16 > RS:
        raise ValueError("payload too large for one record")
    ct = AESGCM(cek).encrypt(nonce, plaintext + b"\x02", None)
    return salt + struct.pack(">I", RS) + bytes([len(as_public)]) + as_public + ct


def decrypt(body: bytes, ua_private, auth_secret: bytes) -> bytes:
    """Receiver side (used by tests to prove the round trip)."""
    salt, rs, idlen = body[:16], struct.unpack(">I", body[16:20])[0], body[20]
    as_public = body[21:21 + idlen]; ct = body[21 + idlen:]
    ua_public = _pub_bytes(ua_private.public_key())
    ecdh = ua_private.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), as_public))
    prk_key = _hmac(auth_secret, ecdh)
    ikm = _hmac(prk_key, b"WebPush: info\x00" + ua_public + as_public + b"\x01")
    prk = _hmac(salt, ikm)
    cek = _hmac(prk, b"Content-Encoding: aes128gcm\x00\x01")[:16]
    nonce = _hmac(prk, b"Content-Encoding: nonce\x00\x01")[:12]
    pt = AESGCM(cek).decrypt(nonce, ct, None)
    return pt.rstrip(b"\x00")[:-1]


def endpoint_allowed(endpoint: str) -> bool:
    try:
        u = urllib.parse.urlsplit(endpoint)
    except ValueError:
        return False
    host = (u.hostname or "").lower()
    return u.scheme == "https" and not u.username and (host in PUSH_HOSTS or host.endswith(PUSH_SUFFIXES)) and len(endpoint) <= 1024


class WebPush:
    def __init__(self, data_dir: Path):
        self.dir = data_dir / "push"; self.dir.mkdir(parents=True, exist_ok=True)
        kd = data_dir / "keys"; kd.mkdir(parents=True, exist_ok=True)
        kp = kd / "vapid_p256.pem"
        if kp.exists():
            self.key = serialization.load_pem_private_key(kp.read_bytes(), password=None)
        else:
            self.key = ec.generate_private_key(ec.SECP256R1())
            fd = os.open(kp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as f:
                f.write(self.key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
        self.public_b64 = b64u(_pub_bytes(self.key.public_key()))
        self.store = self.dir / "subscriptions.json"
        self.lock = threading.Lock()

    def _subs(self) -> list[dict]:
        try:
            return json.loads(self.store.read_text())
        except (OSError, ValueError):
            return []

    def subscribe(self, sub: dict) -> dict:
        if not isinstance(sub, dict) or not isinstance(sub.get("endpoint"), str) or not isinstance(sub.get("keys"), dict):
            raise ValueError("subscription must be {endpoint, keys:{p256dh, auth}}")
        if not endpoint_allowed(sub["endpoint"]):
            raise ValueError("endpoint is not a known browser push service")
        p256, auth = b64u_dec(sub["keys"].get("p256dh", "")), b64u_dec(sub["keys"].get("auth", ""))
        if len(p256) != 65 or len(auth) != 16:
            raise ValueError("bad subscription keys")
        rec = {"endpoint": sub["endpoint"], "keys": {"p256dh": b64u(p256), "auth": b64u(auth)}, "added": int(time.time())}
        with self.lock:
            subs = [s for s in self._subs() if s["endpoint"] != rec["endpoint"]] + [rec]
            subs = subs[-200:]
            self.store.write_text(json.dumps(subs))
        return {"ok": True, "subscriptions": len(subs)}

    def vapid_header(self, endpoint: str, ttl_s: int = 12 * 3600) -> str:
        u = urllib.parse.urlsplit(endpoint)
        head = b64u(json.dumps({"typ": "JWT", "alg": "ES256"}, separators=(",", ":")).encode())
        claims = b64u(json.dumps({"aud": f"{u.scheme}://{u.netloc}", "exp": int(time.time()) + ttl_s, "sub": VAPID_SUB},
                                 separators=(",", ":")).encode())
        r, s = decode_dss_signature(self.key.sign(f"{head}.{claims}".encode(), ec.ECDSA(hashes.SHA256())))
        sig = r.to_bytes(32, "big") + s.to_bytes(32, "big")
        return f"vapid t={head}.{claims}.{b64u(sig)}, k={self.public_b64}"

    def send_all(self, payload: dict, timeout: float = 10) -> dict:
        data = json.dumps(payload, ensure_ascii=False).encode()
        sent, failed, gone = 0, [], []
        for sub in self._subs():
            if not endpoint_allowed(sub["endpoint"]):
                continue
            body = encrypt(data, b64u_dec(sub["keys"]["p256dh"]), b64u_dec(sub["keys"]["auth"]))
            hdrs = {"TTL": "600", "Urgency": "high", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
                    "Authorization": self.vapid_header(sub["endpoint"])}
            try:
                with safehttp.fetch("POST", sub["endpoint"], data=body, headers=hdrs, timeout=timeout,
                                    allowed_hosts=sorted(PUSH_HOSTS) + list(PUSH_SUFFIXES)) as r:
                    sent += 1 if r.status in (200, 201, 202) else 0
            except urllib.error.HTTPError as e:
                if e.code in (404, 410):
                    gone.append(sub["endpoint"])
                else:
                    failed.append({"host": urllib.parse.urlsplit(sub["endpoint"]).hostname, "status": e.code})
            except OSError as e:
                failed.append({"host": urllib.parse.urlsplit(sub["endpoint"]).hostname, "error": e.__class__.__name__})
        if gone:
            with self.lock:                      # drop exactly the expired subscriptions
                self.store.write_text(json.dumps([s for s in self._subs() if s["endpoint"] not in set(gone)]))
        return {"subscriptions": len(self._subs()) + len(gone), "sent": sent, "failed": failed, "expired": len(gone)}
