"""F13 ("Visualize anything") — editable vector SVG sheets, with a deterministic local renderer as the default.

Two touch points:
  1. Day 0 (input): a plan sketch / description → F13 → labelled <svg> → app.floorplan.svg_to_manifest() → app.manifest.validate().
  2. After the drill (output): render_drill_svg() draws the applied revision as a clean vector sheet (room outlines,
     status fill + hatching, LOCKED doors, legend, manifest SHA-256, op_rev, time). Fully local and deterministic.
     With F13 configured and outside an incident, enrich_drill_svg() may ask F13 for an enriched sheet; the result
     must pass the same SVG safety check or the local sheet is kept.

Network policy: while SWEEP_LOCAL_ONLY_INCIDENT is on (the default) every network branch raises EgressBlocked and the
incident's cloud-call counter stays 0. An active incident also blocks egress even when the policy is off.

The F13 HTTP contract (F13_API_URL, Bearer F13_API_KEY, JSON {"prompt", "format": "svg"} → SVG text or {"svg": ...}) is
configurable and NOT verified against F13 documentation in this build; status() says "used / verified" only after a real
F13 response passed the SVG checks.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import time
import urllib.error  # noqa: F401  (HTTPError raised by safehttp)
import urllib.parse  # noqa: F401
import defusedxml.ElementTree as ET  # hardened parser: no DTD, entities or external references
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

from . import floorplan as FP
from .floorplan import EgressBlocked, PlanError
from . import safehttp

MAX_SVG = FP.MAX_SVG
TIMEOUT_S = 20.0
_FORBIDDEN_TAGS = {"script", "foreignobject", "iframe", "object", "embed", "handler", "listener"}
_SAFE_HREF = re.compile(r"^#[A-Za-z][\w.-]*$")


class UnsafeSvg(PlanError):
    """The SVG contains a construct SWEEP never renders (entities, scripts, event handlers, external references)."""


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].lower() if isinstance(tag, str) else ""


def check_svg(data: bytes | str) -> bytes:
    """Return the bytes if they are a self-contained, script-free SVG; raise UnsafeSvg otherwise."""
    raw = data.encode() if isinstance(data, str) else bytes(data)
    if len(raw) > MAX_SVG:
        raise UnsafeSvg("SVG too large")
    if re.search(rb"<!(DOCTYPE|ENTITY)", raw, re.I):
        raise UnsafeSvg("DOCTYPE/ENTITY declarations are not accepted")
    if re.search(rb"<\?xml-stylesheet", raw, re.I):
        raise UnsafeSvg("external stylesheets are not accepted")
    try:
        root = ET.fromstring(raw)
    except ET.ParseError as e:
        raise UnsafeSvg(f"not a valid SVG: {e}") from None
    if _local(root.tag) != "svg":
        raise UnsafeSvg("root element must be <svg>")
    for el in root.iter():
        name = _local(el.tag)
        if name in _FORBIDDEN_TAGS:
            raise UnsafeSvg(f"<{name}> is not accepted")
        if name == "style" and re.search(r"@import|url\s*\(\s*['\"]?(?!#)", el.text or "", re.I):
            raise UnsafeSvg("external references in <style> are not accepted")
        for k, v in el.attrib.items():
            key = _local(k)
            if key.startswith("on"):
                raise UnsafeSvg(f"event handler attribute {key} is not accepted")
            if key == "href" and not _SAFE_HREF.match(v.strip()):
                raise UnsafeSvg("only in-document #references are accepted")
            if re.search(r"javascript:|url\s*\(\s*['\"]?(?!#)", v, re.I):
                raise UnsafeSvg(f"external or script reference in {key} is not accepted")
    return raw


def load_artifact(path: str | Path, sha256: str) -> bytes:
    """A locally saved F13 SVG, accepted only with the expected SHA-256 and after the safety check."""
    data = Path(path).read_bytes()
    got = hashlib.sha256(data).hexdigest()
    if not re.fullmatch(r"[0-9a-f]{64}", sha256 or "") or got != sha256:
        raise UnsafeSvg(f"SHA-256 mismatch: expected {sha256!r}, file is {got}")
    return check_svg(data)


class F13Cloud:
    def __init__(self, env=None):
        env = env if env is not None else os.environ
        self.key = env.get("F13_API_KEY") or None
        self.url = (env.get("F13_API_URL") or "").strip() or None
        self.local_only = env.get("SWEEP_LOCAL_ONLY_INCIDENT", "1") != "0"
        self.calls = 0                    # requests actually sent
        self.incident_cloud_calls = 0     # requests sent while an incident was active: by construction always 0
        self.verified_sha256: str | None = None
        self.last_error: str | None = None

    @property
    def configured(self) -> bool:
        return bool(self.key and self.url and self.url.startswith("https://"))

    def status(self) -> dict:
        if self.verified_sha256:
            state, detail = "used", f"used / verified · last F13 SVG sha256 {self.verified_sha256[:12]} · calls {self.calls}"
        elif not self.key:
            state, detail = "local", "local SVG ready · F13 API optional (no F13_API_KEY)"
        elif not self.configured:
            state, detail = "local", "local SVG ready · F13 API optional (F13_API_URL must be https://)"
        else:
            state, detail = "configured", "local SVG ready · F13 API configured, not yet verified by a real F13 response"
        if self.local_only:
            detail += " · LOCAL_ONLY: egress blocked"
        if self.last_error:
            detail += f" · last error {self.last_error}"
        return {"state": state, "detail": detail, "calls": self.calls, "incident_cloud_calls": self.incident_cloud_calls,
                "local_only": self.local_only}

    def _gate(self, incident_active: bool) -> None:
        if self.local_only:
            raise EgressBlocked("SWEEP_LOCAL_ONLY_INCIDENT is on: F13 calls are blocked; the local SVG renderer is used")
        if incident_active:
            raise EgressBlocked("an incident is active: F13 calls are blocked until it is closed")
        if not self.configured:
            raise EgressBlocked("F13 is not configured (F13_API_KEY and an https:// F13_API_URL are required)")

    def request_svg(self, prompt: str, *, incident_active: bool, svg: str | None = None) -> bytes:
        self._gate(incident_active)
        body = {"prompt": prompt[:4000], "format": "svg"}
        if svg is not None:
            body["svg"] = svg
        hdrs = {"Authorization": f"Bearer {self.key}", "Content-Type": "application/json", "Accept": "image/svg+xml, application/json"}
        self.calls += 1
        t0 = time.time()
        try:
            with safehttp.fetch("POST", self.url, data=json.dumps(body).encode(), headers=hdrs, timeout=TIMEOUT_S,
                                allowed_hosts=[urllib.parse.urlsplit(self.url).hostname or ""], max_bytes=MAX_SVG + 1) as r:
                ctype = r.headers.get("Content-Type", "")
                data = r.read(MAX_SVG + 1)
            if "json" in ctype:
                data = str(json.loads(data).get("svg", "")).encode()
            out = check_svg(data)
        except Exception as e:  # noqa: BLE001 — any failure keeps the local path
            self.last_error = f"{e.__class__.__name__} after {time.time() - t0:.1f} s"
            raise
        self.last_error = None
        self.verified_sha256 = hashlib.sha256(out).hexdigest()
        return out

    def plan_to_manifest(self, description: str, *, incident_active: bool, site_id: str | None = None) -> dict:
        """Day 0: a plan description → F13 labelled SVG → validated venue manifest."""
        prompt = ("Draw this floor plan as a clean SVG. Put each enclosed room in <g class=\"room\" data-floor=\"G\"> with one "
                  "<rect x y width height> and one <text x y> label inside it. 10 px = 1 plan unit. No scripts, no external "
                  "references. Do not invent rooms.\n\n" + description)
        return FP.svg_to_manifest(self.request_svg(prompt, incident_active=incident_active), site_id)

    def enrich_drill_svg(self, local_svg: str, *, incident_active: bool) -> bytes:
        """After the drill: ask F13 for an enriched sheet from the local one. Same statuses, labels and legend; safety-checked."""
        prompt = ("Restyle this evacuation drill result sheet for print. Keep every room outline, label, status colour, hatch, "
                  "LOCKED marker, legend entry and the header text exactly; add nothing that is not in the input.")
        return self.request_svg(prompt, incident_active=incident_active, svg=local_svg)


# ---------- after the drill: deterministic local vector sheet ----------

STATUS_STYLE = {   # fill, stroke, pattern id, legend label
    "REPORTED_CLEAR": ("#dcfce7", "#15803d", None, "Reported clear"),
    "UNCONFIRMED": ("#fef3c7", "#b45309", "hatch-amber", "Recheck (unconfirmed)"),
    "PERSON_INSIDE": ("#fee2e2", "#b91c1c", "hatch-red", "Person inside"),
    "NO_REPORT": ("#f1f5f9", "#64748b", None, "No report"),
}
SCALE = 12   # px per plan unit


def _pts(poly) -> str:
    return " ".join(f"{x * SCALE:.1f},{y * SCALE:.1f}" for x, y in poly)


def _centroid(poly) -> tuple[float, float]:
    xs, ys = [p[0] for p in poly], [p[1] for p in poly]
    return (min(xs) + max(xs)) / 2 * SCALE, (min(ys) + max(ys)) / 2 * SCALE


def render_drill_svg(manifest: dict, geometry: dict | None, zones_state: list[dict], revision_meta: dict) -> str:
    """Same inputs → same bytes. Room polygons come from the geometry file when it matches the manifest, else from rects."""
    geo_rooms = (geometry or {}).get("rooms") or {}
    state = {z["slot"]: z for z in zones_state}
    rooms = []
    for z in manifest["zones"]:
        x, y, w, h = z["rect"]
        poly = geo_rooms.get(z["id"]) or [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
        st = state.get(z["slot"], {})
        rooms.append((z, poly, st.get("inspection_status", "NO_REPORT"), st.get("door_access", "UNKNOWN")))
    allpts = [p for _, poly, _, _ in rooms for p in poly] + [p for p in (geometry or {}).get("site") or []]
    maxx = max(p[0] for p in allpts) * SCALE + 24
    maxy = max(p[1] for p in allpts) * SCALE + 24
    head, legend_h = 64, 92
    width, height = max(720, round(maxx + 24)), round(head + maxy + legend_h)
    counts = {k: 0 for k in STATUS_STYLE}
    locked = 0
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" '
           f'font-family="Helvetica, Arial, sans-serif" data-generator="SWEEP local renderer">',
           f'<title>{escape(manifest.get("name", ""))} — drill result op {int(revision_meta.get("op_rev", 0))}</title>',
           '<defs>'
           '<pattern id="hatch-amber" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
           '<rect width="8" height="8" fill="#fef3c7"/><line x1="0" y1="0" x2="0" y2="8" stroke="#d97706" stroke-width="2"/></pattern>'
           '<pattern id="hatch-red" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
           '<rect width="7" height="7" fill="#fee2e2"/><line x1="0" y1="0" x2="0" y2="7" stroke="#dc2626" stroke-width="2.4"/>'
           '<line x1="0" y1="3.5" x2="7" y2="3.5" stroke="#dc2626" stroke-width="1.2"/></pattern>'
           '</defs>',
           f'<rect width="{width}" height="{height}" fill="#ffffff"/>',
           f'<text x="24" y="30" font-size="18" font-weight="700" fill="#0f172a">{escape(manifest.get("name", ""))}</text>',
           f'<text x="24" y="50" font-size="11" fill="#475569">Drill result · applied revision op {int(revision_meta.get("op_rev", 0))}'
           + (f' · {escape(str(revision_meta["at"]))}' if revision_meta.get("at") else '')
           + f' · manifest {escape(str(revision_meta.get("manifest_sha256", ""))[:16])}…</text>',
           f'<g transform="translate(12 {head})">']
    if (geometry or {}).get("site"):
        out.append(f'<polygon points="{_pts(geometry["site"])}" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.5"/>')
    for room_index, (z, poly, insp, door) in enumerate(rooms):
        fill, stroke, pat, _ = STATUS_STYLE.get(insp, STATUS_STYLE["NO_REPORT"])
        counts[insp if insp in counts else "NO_REPORT"] += 1
        attrs = (f'points="{_pts(poly)}" fill="{"url(#" + pat + ")" if pat else fill}" stroke="{stroke}" stroke-width="1.4"')
        out.append(f'<g class="room" data-room={quoteattr(z["id"])} data-status="{insp}" data-door="{door}">')
        out.append(f'<polygon {attrs}/>')
        if door == "LOCKED":
            locked += 1
            out.append(f'<polygon points="{_pts(poly)}" fill="none" stroke="#0f172a" stroke-width="3" stroke-dasharray="6 4"/>')
        cx, cy = _centroid(poly)
        room_w = (max(p[0] for p in poly) - min(p[0] for p in poly)) * SCALE
        room_h = (max(p[1] for p in poly) - min(p[1] for p in poly)) * SCALE
        fs = max(5.0, min(9.0, (room_w - 4) / (0.56 * max(1, len(z["name"])))))    # labels fit their room
        # A minimum readable font can exceed a narrow room. Wrap when there is
        # vertical space; always clip labels to their own polygon, never a neighbour.
        import textwrap
        lines = [z["name"]]
        if len(z["name"]) * fs * 0.56 > room_w - 4:
            wrapped = textwrap.wrap(z["name"], width=max(1, int((room_w - 6) / (fs * 0.56))), break_long_words=False, break_on_hyphens=False)
            if len(wrapped) * fs * 1.3 + (11 if door == "LOCKED" else 0) <= room_h - 4:
                lines = wrapped
        clip_id = f"room-label-{room_index}"
        out.append(f'<clipPath id="{clip_id}" clipPathUnits="userSpaceOnUse"><polygon points="{_pts(poly)}"/></clipPath>')
        out.append(f'<g class="room-labels" clip-path="url(#{clip_id})"><title>{escape(z["name"])}</title>')
        label_y = cy - (len(lines) - 1) * fs * 0.65
        out.append(f'<text x="{cx:.1f}" y="{label_y:.1f}" font-size="{fs:.1f}" text-anchor="middle" fill="#0f172a">')
        out.extend(f'<tspan x="{cx:.1f}" dy="{0 if i == 0 else fs * 1.3:.1f}">{escape(line)}</tspan>' for i, line in enumerate(lines))
        out.append('</text>')
        if door == "LOCKED":
            out.append(f'<text x="{cx:.1f}" y="{label_y + (len(lines)-1) * fs * 1.3 + 11:.1f}" font-size="8" font-weight="700" text-anchor="middle" fill="#0f172a">LOCKED</text>')
        out.append('</g></g>')
    out.append('</g>')
    ly = head + maxy + 16
    out.append(f'<g transform="translate(24 {ly:.0f})" font-size="11" fill="#0f172a">')
    x = 0
    for key, (fill, stroke, pat, label) in STATUS_STYLE.items():
        out.append(f'<rect x="{x}" y="0" width="16" height="12" fill="{"url(#" + pat + ")" if pat else fill}" stroke="{stroke}"/>'
                   f'<text x="{x + 22}" y="10">{escape(label)} · {counts[key]}</text>')
        x += 170
    out.append(f'<rect x="0" y="24" width="16" height="12" fill="none" stroke="#0f172a" stroke-width="2.4" stroke-dasharray="5 3"/>'
               f'<text x="22" y="34">Door locked · {locked}</text>')
    out.append(f'<text x="0" y="58" fill="#475569" font-size="10">Statuses are what people reported and the coordinator applied, '
               f'not a survey. Outlines: {escape(str((geometry or {}).get("review", {}).get("status", "manifest rectangles")))}.</text>')
    out.append('</g></svg>')
    return "".join(out)
