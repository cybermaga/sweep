"""Round 11 · Apple Wallet building geo-pass (.pkpass) for The Delta Campus · Donaustrasse 44.

Pure Python: `cryptography` (x509 + PKCS#7 detached DER signature) and the standard library (zipfile, zlib PNGs).
No subprocess, no extra packages.

Credentials (optional, for a pass that real iOS Wallet accepts) live in ${SWEEP_WALLET_DIR:-~/Library/Application Support/SWEEP/wallet}:
  pass.pem (Apple "Pass Type ID" certificate), key.pem (its private key), wwdr.pem (Apple WWDR G4 intermediate).
passTypeIdentifier (subject UID) and teamIdentifier (subject OU) are read from pass.pem, so pass.json always matches the certificate.
Without them only a structural test pass can be built (?demo=1): it is signed by an ephemeral self-signed certificate and iOS will
refuse to install it — it exists so the archive format and signature can be verified automatically.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import io
import json
import os
import struct
import uuid
import zipfile
import zlib
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import pkcs7
from cryptography.x509.oid import NameOID

DEFAULT_TEAM = "HS6MUY46DF"
DEMO_PASS_TYPE = "pass.com.sweep.deltacampus.demo"
LAT, LON = 52.4798357, 13.4394354
VENUE = "The Delta Campus · Donaustrasse 44"
RELEVANT = "🚨 Delta Campus Safety Pass · Tap for Offline Escape Route"


def wallet_dir() -> Path:
    return Path(os.environ.get("SWEEP_WALLET_DIR", str(Path.home() / "Library/Application Support/SWEEP/wallet")))


# ---------------------------------------------------------------- tiny PNG writer (stdlib only)
def png(w: int, h: int, pixel) -> bytes:
    raw = b"".join(b"\x00" + b"".join(bytes(pixel(x, y, w, h)) for x in range(w)) for y in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)   # noqa: E731
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def _badge(x, y, w, h):
    """Rounded crimson badge with a white emergency-exit arrow (icon)."""
    cx, cy, r = (x + 0.5) / w - 0.5, (y + 0.5) / h - 0.5, 0.42
    inside = max(abs(cx), abs(cy)) < r or (cx * cx + cy * cy) < r * r * 1.25
    if not inside:
        return (0, 0, 0, 0)
    arrow = (abs(cy) < 0.07 and -0.25 < cx < 0.12) or (0.05 < cx < 0.27 and abs(cy) < 0.22 - (cx - 0.05))
    return (255, 255, 255, 255) if arrow else (214, 32, 62, 255)


def _logo(x, y, w, h):
    """Wordmark strip: badge on the left, emerald bar (logo text is drawn by Wallet from logoText)."""
    if x < h:
        return _badge(x, y, h, h)
    return (52, 230, 163, 255) if abs(y - h / 2) < h * 0.06 and x < w * 0.9 else (0, 0, 0, 0)


def images() -> dict[str, bytes]:
    out = {}
    for name, (w, h), f in (("icon", (29, 29), _badge), ("logo", (160, 50), _logo)):
        for k, suffix in ((1, ""), (2, "@2x"), (3, "@3x")):
            out[f"{name}{suffix}.png"] = png(w * k, h * k, f)
    return out


# ---------------------------------------------------------------- credentials
def load_credentials(d: Path | None = None) -> dict | None:
    d = d or wallet_dir()
    try:
        cert = x509.load_pem_x509_certificate((d / "pass.pem").read_bytes())
        key = serialization.load_pem_private_key((d / "key.pem").read_bytes(), password=None)
        wwdr = x509.load_pem_x509_certificate((d / "wwdr.pem").read_bytes())
    except (OSError, ValueError):
        return None
    return {"cert": cert, "key": key, "wwdr": wwdr, **identity(cert)}


def identity(cert: x509.Certificate) -> dict:
    def attr(oid):
        v = cert.subject.get_attributes_for_oid(oid)
        return v[0].value if v else None
    return {"pass_type_id": attr(NameOID.USER_ID), "team_id": attr(NameOID.ORGANIZATIONAL_UNIT_NAME) or DEFAULT_TEAM}


def status(d: Path | None = None) -> dict:
    c = load_credentials(d)
    now = dt.datetime.now(dt.timezone.utc)
    ready = bool(c and c["pass_type_id"] and c["cert"].not_valid_after_utc > now and c["cert"].issuer == c["wwdr"].subject)
    return {"apple_signed_ready": ready, "team_id": (c or {}).get("team_id") or DEFAULT_TEAM, "pass_type_id": (c or {}).get("pass_type_id"),
            "lat": LAT, "lon": LON, "max_distance_m": 150, "venue": VENUE,
            "expires": c["cert"].not_valid_after_utc.isoformat() if c else None, "wallet_dir": str(d or wallet_dir())}


def demo_credentials() -> dict:
    """Ephemeral self-signed signer for automated structural verification only (iOS will not accept it)."""
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.USER_ID, DEMO_PASS_TYPE), x509.NameAttribute(NameOID.ORGANIZATIONAL_UNIT_NAME, DEFAULT_TEAM),
                      x509.NameAttribute(NameOID.COMMON_NAME, "SWEEP demo pass signer (NOT Apple)")])
    now = dt.datetime.now(dt.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - dt.timedelta(minutes=5)).not_valid_after(now + dt.timedelta(days=1))
            .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True).sign(key, hashes.SHA256()))
    return {"cert": cert, "key": key, "wwdr": None, **identity(cert)}


# ---------------------------------------------------------------- pass
def pass_json(zone_id: str, zone_name: str, receiver_url: str, team_id: str, pass_type_id: str) -> dict:
    link = f"{receiver_url}?zone={zone_id}"
    return {
        "formatVersion": 1, "passTypeIdentifier": pass_type_id, "teamIdentifier": team_id, "serialNumber": uuid.uuid4().hex,
        "organizationName": "The Delta Campus", "description": "Delta Campus Safety Pass · offline escape route",
        "logoText": "Delta Campus Safety", "foregroundColor": "rgb(255,255,255)", "backgroundColor": "rgb(28,10,16)", "labelColor": "rgb(255,141,161)",
        "locations": [{"latitude": LAT, "longitude": LON, "maxDistance": 150, "relevantText": RELEVANT}],
        "maxDistance": 150,
        "barcode": {"format": "PKBarcodeFormatQR", "message": link, "messageEncoding": "iso-8859-1", "altText": "Offline escape route"},
        "barcodes": [{"format": "PKBarcodeFormatQR", "message": link, "messageEncoding": "iso-8859-1", "altText": "Offline escape route"}],
        "generic": {
            "primaryFields": [{"key": "venue", "label": "BUILDING", "value": VENUE}],
            "secondaryFields": [{"key": "zone", "label": "YOUR ROOM", "value": zone_name}],
            "auxiliaryFields": [{"key": "exits", "label": "EXITS", "value": "Elevator Lobby · The Assembly"}],
            "backFields": [
                {"key": "map", "label": "Live offline escape map", "value": link,
                 "attributedValue": f'<a href="{link}">Open Live Offline Escape Route Map</a>'},
                {"key": "how", "label": "In an alarm", "value": "Open the map, follow the green arrow. Report smoke or ask for help with the walkie-talkie button. Works in Airplane Mode."},
            ],
        },
    }


def build(zone_id: str, zone_name: str, receiver_url: str, creds: dict) -> bytes:
    files = {"pass.json": json.dumps(pass_json(zone_id, zone_name, receiver_url, creds["team_id"], creds["pass_type_id"]),
                                     ensure_ascii=False, indent=1).encode("utf-8"), **images()}
    manifest = json.dumps({n: hashlib.sha1(b).hexdigest() for n, b in sorted(files.items())}, indent=1).encode("utf-8")
    b = pkcs7.PKCS7SignatureBuilder().set_data(manifest).add_signer(creds["cert"], creds["key"], hashes.SHA256())
    if creds.get("wwdr") is not None:
        b = b.add_certificate(creds["wwdr"])
    signature = b.sign(serialization.Encoding.DER, [pkcs7.PKCS7Options.DetachedSignature, pkcs7.PKCS7Options.Binary, pkcs7.PKCS7Options.NoCapabilities])
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for n, data in sorted(files.items()):
            z.writestr(n, data)
        z.writestr("manifest.json", manifest)
        z.writestr("signature", signature)
    return buf.getvalue()


def make_pass(zone_id: str, manifest: dict, receiver_url: str, demo: bool = False, d: Path | None = None) -> tuple[bytes, dict]:
    zones = {z["id"]: z["name"] for z in manifest["zones"]}
    if zone_id not in zones:
        raise ValueError(f"unknown zone {zone_id!r}")
    creds = load_credentials(d) if not demo else None
    if creds is None and not demo:
        raise PermissionError("Apple Pass Type ID certificate not imported (scripts/setup-wallet-cert.py); use ?demo=1 for a structural test pass")
    if creds is None:
        creds = demo_credentials()
    return build(zone_id, zones[zone_id], receiver_url, creds), {"signed_by": "apple" if not demo else "demo-self-signed", "team_id": creds["team_id"],
                                                                 "pass_type_id": creds["pass_type_id"]}
