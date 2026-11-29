"""Day-0 onboarding: floor-plan image -> validated SWEEP venue manifest (schema_version 1).

* SVG plans (incl. the bundled sample clinic-8) are parsed locally and deterministically: every labelled <rect>
  outline becomes a zone; a rect that contains other rooms or no label (frame, corridor banner) is skipped.
* Raster photos (PNG/JPEG/WebP) go to Google Gemini only when GEMINI_API_KEY is set (structured JSON output),
  and the answer is always re-validated by app.manifest.validate(). Without a key the API says so (503).
The incident itself never needs the network: once imported, the manifest is local.
"""
from __future__ import annotations

import base64
import json
import os
import re
import urllib.error  # noqa: F401  (HTTPError raised by safehttp)
import urllib.parse  # noqa: F401
import defusedxml.ElementTree as ET  # hardened parser: no DTD, entities or external references
from pathlib import Path

from .manifest import ManifestError, validate

ROOT = Path(__file__).resolve().parent.parent
SAMPLES = {"clinic-8": ROOT / "web/atlas/samples/clinic-8.svg",
           "delta-campus-12": ROOT / "web/atlas/samples/delta-campus-12.svg"}
NS = "{http://www.w3.org/2000/svg}"
MAX_SVG = 400_000
UNIT_PX = 10            # 10 px on the drawing = 1 plan unit
from . import envfile  # noqa: E402
from . import safehttp
envfile.load(ROOT / ".env")
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-3-flash-preview")


class PlanError(ValueError):
    pass


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_")[:40] or "zone"


def _f(el, k):
    try:
        return float(el.get(k, "0"))
    except ValueError:
        return 0.0


def svg_to_manifest(svg: bytes, site_id: str | None = None) -> dict:
    if len(svg) > MAX_SVG:
        raise PlanError("SVG too large")
    if re.search(rb"<!(DOCTYPE|ENTITY)", svg, re.I):
        raise PlanError("DOCTYPE/ENTITY declarations are not accepted")        # no XML entity expansion
    try:
        root = ET.fromstring(svg)
    except ET.ParseError as e:
        raise PlanError(f"not a valid SVG: {e}") from None
    if root.tag not in (f"{NS}svg", "svg"):
        raise PlanError("root element must be <svg>")
    parent = {c: p for p in root.iter() for c in p}
    rects = [r for r in root.iter() if r.tag in (f"{NS}rect", "rect") and _f(r, "width") > 0 and _f(r, "height") > 0]
    texts = [t for t in root.iter() if t.tag in (f"{NS}text", "text") and (t.text or "").strip()]
    zones = []
    for r in rects:
        x, y, w, h = _f(r, "x"), _f(r, "y"), _f(r, "width"), _f(r, "height")
        inside = [t for t in texts if x < _f(t, "x") < x + w and y < _f(t, "y") < y + h]
        others = [o for o in rects if o is not r and x <= _f(o, "x") and _f(o, "x") + _f(o, "width") <= x + w
                  and y <= _f(o, "y") and _f(o, "y") + _f(o, "height") <= y + h]
        g = parent.get(r)
        is_room = g is not None and "room" in (g.get("class") or "").split()
        if others or len(inside) != 1 or (not is_room and any(g2.get("class") == "room" for g2 in root.iter())):
            continue
        name = " ".join(inside[0].text.split())
        floor = (g.get("data-floor") if g is not None else None) or "G"
        fname = (g.get("data-floor-name") if g is not None else None)
        zones.append({"name": name, "floor": floor, "floor_name": fname, "rect": [round(x / UNIT_PX), round(y / UNIT_PX), max(1, round(w / UNIT_PX)), max(1, round(h / UNIT_PX))]})
    if len(zones) < 6:
        raise PlanError(f"found {len(zones)} labelled rooms; a plan needs 6..64")
    floors = {}
    for z in zones:
        floors.setdefault(z["floor"], z["floor_name"] or ("Ground" if z["floor"] == "G" else z["floor"]))
    sid = site_id or root.get("data-site-id") or "imported-plan"
    name = root.get("data-site-name") or (root.find(f"{NS}title").text if root.find(f"{NS}title") is not None else sid)
    m = {"schema_version": 1, "site_id": _slug(sid).replace("_", "-")[:47] if not re.match(r"^[a-z]", sid) else re.sub(r"[^a-z0-9_-]", "-", sid.lower())[:48],
         "name": name, "floors": [{"id": f, "name": n, "level": -i} for i, (f, n) in enumerate(floors.items())],
         "zones": [{"slot": i, "id": f"z{i:02d}_{_slug(z['name'])}", "floor": z["floor"], "name": z["name"], "aliases": [], "rect": z["rect"]}
                   for i, z in enumerate(zones)]}
    try:
        return validate(m)
    except ManifestError as e:
        raise PlanError(str(e)) from None


SCHEMA = {"type": "OBJECT", "required": ["site_id", "name", "floors", "zones"], "properties": {
    "site_id": {"type": "STRING"}, "name": {"type": "STRING"},
    "floors": {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["id", "name", "level"], "properties": {
        "id": {"type": "STRING"}, "name": {"type": "STRING"}, "level": {"type": "INTEGER"}}}},
    "zones": {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["slot", "id", "floor", "name", "aliases", "rect"], "properties": {
        "slot": {"type": "INTEGER"}, "id": {"type": "STRING"}, "floor": {"type": "STRING"}, "name": {"type": "STRING"},
        "aliases": {"type": "ARRAY", "items": {"type": "STRING"}}, "rect": {"type": "ARRAY", "items": {"type": "INTEGER"}}}}}}}
PROMPT = ("You digitise an emergency evacuation floor plan for an offline radio sweep tracker. Return every enclosed room as a zone "
          "with its printed name, the floor it is on, and an integer rectangle [x, z, width, depth] in metres-like plan units "
          "(top-left origin). site_id: lowercase letters/digits/dashes. zone id: lowercase snake case, unique. Slots 0..n-1. "
          "Do not invent rooms that are not drawn. 6 to 64 zones.")


def gemini_status() -> dict:
    return {"state": "ready" if os.environ.get("GEMINI_API_KEY") else "off",
            "detail": f"{GEMINI_MODEL} (online Day-0 import)" if os.environ.get("GEMINI_API_KEY")
            else "Optional online import is not configured · local SVG import and sample available"}


class EgressBlocked(Exception):
    """Raised when a connected (internet) branch is requested while the local-only incident policy is active."""


def gemini_to_manifest(image: bytes, mime: str) -> dict:
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        raise PlanError("GEMINI_API_KEY is not set: raster photos need Gemini. Offline: upload an SVG plan or use the sample.")
    body = {"contents": [{"parts": [{"inline_data": {"mime_type": mime, "data": base64.b64encode(image).decode()}}, {"text": PROMPT}]}],
            "generationConfig": {"responseMimeType": "application/json", "responseSchema": SCHEMA, "temperature": 0}}
    with safehttp.fetch("POST", f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent",
                        data=json.dumps(body).encode(), headers={"Content-Type": "application/json", "x-goog-api-key": key},
                        timeout=45, allowed_hosts=["generativelanguage.googleapis.com"]) as r:
        out = json.loads(r.read())
    text = out["candidates"][0]["content"]["parts"][0]["text"]
    raw = json.loads(text)
    raw["schema_version"] = 1
    try:
        return validate(raw)
    except ManifestError as e:
        raise PlanError(f"Gemini output rejected by the validator: {e}") from None


def from_request(body: dict) -> tuple[dict, str]:
    if body.get("sample"):
        p = SAMPLES.get(body["sample"])
        if p is None:
            raise PlanError("unknown sample")
        return svg_to_manifest(p.read_bytes()), "sample SVG · offline parser"
    mime, b64 = body.get("mime"), body.get("image_b64")
    if not isinstance(mime, str) or not isinstance(b64, str):
        raise PlanError('body must be {"sample": "clinic-8"} or {"mime": ..., "image_b64": ...}')
    try:
        data = base64.b64decode(b64, validate=True)
    except ValueError:
        raise PlanError("image_b64 is not valid base64") from None
    if mime == "image/svg+xml":
        return svg_to_manifest(data), "SVG · offline parser"
    if mime in ("image/png", "image/jpeg", "image/webp"):
        if os.environ.get("GEMINI_API_KEY") and os.environ.get("SWEEP_LOCAL_ONLY_INCIDENT", "1") != "0" and body.get("allow_egress") is not True:
            raise EgressBlocked("local-only policy active: confirm connected egress")
        return gemini_to_manifest(data, mime), f"Gemini {GEMINI_MODEL}"
    raise PlanError("mime must be image/svg+xml, image/png, image/jpeg or image/webp")
