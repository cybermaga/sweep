"""Venue manifest validation and fingerprint (SWEEP schema_version 1).

A manifest defines the only zones a report may touch. The fingerprint pins the
mapping between packet bit positions and a concrete plan.
"""
from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MANIFEST_DIR = ROOT / "manifests"
PRESET_IDS = ["delta-campus-12", "kalle-code-1og-full", "kalle-code-1og-rehearsal-16", "campus-12", "a320-mro-12", "power-block-26", "training-8", "hotel-12", "kalle-code-1og-16"]   # first = initial venue

# Still loadable (old incidents keep their manifest/profile binding) but no longer offered as a new venue: its aliases conflate distinct rooms.
SUPERSEDED_PRESETS = {"kalle-code-1og-16"}

# Venues phones must carry (manifest + profile precached) but that are never offered as a coordinator venue and have no sessions.
RECEIVER_ONLY = ["kalle-code-1og-groups-16"]
RECEIVER_IDS = PRESET_IDS + RECEIVER_ONLY

SITE_ID_RE = re.compile(r"^[a-z][a-z0-9_-]{0,47}$")
FLOOR_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,16}$")
MIN_ZONES, MAX_ZONES = 6, 64
SAFE_INT = 2**53 - 1


class ManifestError(ValueError):
    """Validation failure; `field` names the offending JSON path."""

    def __init__(self, field: str, message: str):
        super().__init__(f"{field}: {message}")
        self.field = field
        self.message = message


def _is_int(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _norm_text(v, field: str) -> str:
    if not isinstance(v, str):
        raise ManifestError(field, "must be a string")
    # Reject control/format characters before trimming so Python and JS agree
    # (their whitespace sets differ only on Cc/Cf code points).
    if any(unicodedata.category(ch) in ("Cc", "Cf") for ch in v):
        raise ManifestError(field, "must not contain control characters")
    s = unicodedata.normalize("NFC", v.strip())
    if not s:
        raise ManifestError(field, "must not be empty")
    return s


def _exact_keys(obj, keys: set, field: str):
    if not isinstance(obj, dict):
        raise ManifestError(field, "must be an object")
    missing = keys - obj.keys()
    extra = obj.keys() - keys
    if missing:
        raise ManifestError(f"{field}.{sorted(missing)[0]}", "is required")
    if extra:
        raise ManifestError(f"{field}.{sorted(extra)[0]}", "is not allowed")


def validate(raw) -> dict:
    """Validate a manifest and return a normalized copy. Raises ManifestError."""
    _exact_keys(raw, {"schema_version", "site_id", "name", "floors", "zones"}, "$")
    if raw["schema_version"] != 1 or not _is_int(raw["schema_version"]):
        raise ManifestError("$.schema_version", "must be 1")
    site_id = raw["site_id"]
    if not isinstance(site_id, str) or not SITE_ID_RE.match(site_id):
        raise ManifestError("$.site_id", "must match [a-z][a-z0-9_-]{0,47}")
    name = _norm_text(raw["name"], "$.name")

    floors_raw = raw["floors"]
    if not isinstance(floors_raw, list) or not floors_raw:
        raise ManifestError("$.floors", "must be a non-empty array")
    floors, floor_ids = [], set()
    for i, f in enumerate(floors_raw):
        p = f"$.floors[{i}]"
        _exact_keys(f, {"id", "name", "level"}, p)
        if not isinstance(f["id"], str) or not FLOOR_ID_RE.match(f["id"]):
            raise ManifestError(f"{p}.id", "must match [A-Za-z0-9_-]{1,16}")
        if f["id"] in floor_ids:
            raise ManifestError(f"{p}.id", "duplicate floor id")
        if not _is_int(f["level"]) or abs(f["level"]) > SAFE_INT:
            raise ManifestError(f"{p}.level", "must be an integer")
        floor_ids.add(f["id"])
        floors.append({"id": f["id"], "name": _norm_text(f["name"], f"{p}.name"), "level": f["level"]})

    zones_raw = raw["zones"]
    if not isinstance(zones_raw, list):
        raise ManifestError("$.zones", "must be an array")
    if not (MIN_ZONES <= len(zones_raw) <= MAX_ZONES):
        raise ManifestError("$.zones", f"must contain {MIN_ZONES}..{MAX_ZONES} zones (got {len(zones_raw)})")
    zones, zone_ids, slots = [], set(), set()
    for i, z in enumerate(zones_raw):
        p = f"$.zones[{i}]"
        _exact_keys(z, {"slot", "id", "floor", "name", "aliases", "rect"}, p)
        if not _is_int(z["slot"]):
            raise ManifestError(f"{p}.slot", "must be an integer")
        if z["slot"] in slots:
            raise ManifestError(f"{p}.slot", "duplicate slot")
        slots.add(z["slot"])
        if not isinstance(z["id"], str) or not SITE_ID_RE.match(z["id"]):
            raise ManifestError(f"{p}.id", "must match [a-z][a-z0-9_-]{0,47}")
        if z["id"] in zone_ids:
            raise ManifestError(f"{p}.id", "duplicate zone id")
        zone_ids.add(z["id"])
        if z["floor"] not in floor_ids:
            raise ManifestError(f"{p}.floor", "must reference an existing floor id")
        if not isinstance(z["aliases"], list):
            raise ManifestError(f"{p}.aliases", "must be an array")
        aliases = [_norm_text(a, f"{p}.aliases[{j}]") for j, a in enumerate(z["aliases"])]
        rect = z["rect"]
        if not isinstance(rect, list) or len(rect) != 4 or not all(_is_int(v) and abs(v) <= SAFE_INT for v in rect):
            raise ManifestError(f"{p}.rect", "must be four safe integers [x,z,width,depth]")
        if rect[2] <= 0 or rect[3] <= 0:
            raise ManifestError(f"{p}.rect", "width and depth must be positive")
        zones.append({"slot": z["slot"], "id": z["id"], "floor": z["floor"],
                      "name": _norm_text(z["name"], f"{p}.name"), "aliases": aliases, "rect": list(rect)})
    if slots != set(range(len(zones_raw))):
        raise ManifestError("$.zones", f"slots must be exactly 0..{len(zones_raw) - 1}")
    zones.sort(key=lambda z: z["slot"])
    return {"schema_version": 1, "site_id": site_id, "name": name, "floors": floors, "zones": zones}


def canonical_bytes(m: dict) -> bytes:
    floors = sorted(m["floors"], key=lambda f: f["id"].encode("ascii"))
    arr = [1, m["site_id"], m["name"],
           [[f["id"], f["name"], f["level"]] for f in floors],
           [[z["slot"], z["id"], z["floor"], z["name"], z["aliases"], z["rect"]]
            for z in sorted(m["zones"], key=lambda z: z["slot"])]]
    return json.dumps(arr, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def fingerprint(m: dict) -> tuple[str, int]:
    """Return (manifest_sha256 hex, site_hash uint16) for a validated manifest."""
    digest = hashlib.sha256(canonical_bytes(m)).digest()
    return digest.hex(), (digest[0] << 8) | digest[1]


def load_preset(preset_id: str) -> dict:
    if preset_id not in PRESET_IDS:
        raise KeyError(preset_id)
    return validate(json.loads((MANIFEST_DIR / f"{preset_id}.json").read_text(encoding="utf-8")))
