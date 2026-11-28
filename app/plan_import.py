"""Photo of a floor plan → reviewable, editable draft → operator-approved floor model. Entirely on this Mac.

Pipeline (no network at any step; there is no cloud fallback on error):
  1. capture   original bytes kept verbatim (sha256); JPEG / PNG / HEIC / WebP sniffed by magic bytes, EXIF orientation applied
               by ImageIO (scripts/sweep_vision.swift, compiled once to run/bin/sweep-vision).
  2. rectify   suggested page quadrilateral (Vision VNDetectRectanglesRequest) that the operator can drag; Core Image
               CIPerspectiveCorrection or a CPU homography + contrast normalisation; quarter-turn rotation suggested from OCR confidence.
  3. read      Apple Vision VNRecognizeTextRequest (accurate, on-device) or local Tesseract → strings, boxes, confidences. Outlines remain reviewable when OCR is unavailable.
  4. trace     classical segmentation (numpy/scipy/scikit-image): dark structure vs light spaces, enclosed light regions and
               outlined regions become candidate polygons; exterior = light region touching the page border.
  5. pair      OCR line clusters ("Babylon" + "A.1") are assigned to the smallest enclosing candidate; unplaced labels stay
               visible for manual tracing. Nothing is invented: unlabelled outlines are 'unidentified' until the operator decides.
  6. approve   only operator-accepted, named rooms become a V1 manifest (6..64 zones, integer bounding rects for legacy callers)
               plus a geometry sidecar keyed by the canonical manifest sha256 (polygons in uncalibrated plan units).

Coordinates: every draft polygon is in RECTIFIED pixels of the rotated, perspective-corrected image (x right, y down). The
transform record (oriented-image corners, quarter turns, rectified size) maps them back to the photograph.
"""
from __future__ import annotations

import copy
import csv
import hashlib
import io
import math
import json
import os
import re
import secrets
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VISION_SRC = ROOT / "scripts" / "sweep_vision.swift"
VISION_BIN = Path(os.environ.get("SWEEP_VISION_BIN", str(ROOT / "run" / "bin" / "sweep-vision")))
MAX_BYTES = 25_000_000
KINDS = ("room", "service", "courtyard", "lift", "stair", "shaft", "circulation", "unidentified")
ROOM_KINDS = ("room", "service")
REVIEW = ("proposed", "accepted", "rejected")
_VLOCK = threading.Lock()


class PlanImportError(ValueError):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


# ---------------------------------------------------------------- local Apple Vision helper
def vision_bin() -> Path:
    with _VLOCK:
        if VISION_BIN.is_file() and VISION_BIN.stat().st_mtime >= VISION_SRC.stat().st_mtime:
            return VISION_BIN
        VISION_BIN.parent.mkdir(parents=True, exist_ok=True)
        try:
            subprocess.run(["/usr/bin/swiftc", "-O", str(VISION_SRC), "-o", str(VISION_BIN)], check=True, capture_output=True, timeout=300)
        except (OSError, subprocess.SubprocessError) as e:
            raise PlanImportError(503, f"on-device image tools unavailable (swiftc): {e.__class__.__name__}") from None
        return VISION_BIN


def _vision(*args, timeout: float = 180) -> dict:
    try:
        r = subprocess.run([str(vision_bin()), *map(str, args)], capture_output=True, timeout=timeout, check=False)
    except subprocess.TimeoutExpired:
        raise PlanImportError(504, f"local image step '{args[0]}' timed out") from None
    if r.returncode != 0:
        raise PlanImportError(422, f"local image step '{args[0]}' failed: {r.stderr.decode('utf-8', 'replace').strip()[:200]}")
    return json.loads(r.stdout.decode())


def _rectify_local(src: Path, corners: list, out: Path, max_side: int) -> str:
    """Oriented input px → flat page. Pillow takes an inverse transform (output px → input px)."""
    from PIL import Image, ImageEnhance

    for i, a in enumerate(corners):
        b, c = corners[(i + 1) % 4], corners[(i + 2) % 4]
        cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
        if not math.isfinite(cross) or cross < 1:
            raise PlanImportError(422, "Choose four distinct corners in top-left, top-right, bottom-right, bottom-left order.")
    corners_file = out.with_suffix(".corners.json")
    corners_file.write_text(json.dumps(corners))
    try:
        _vision("rectify", src, corners_file, out, max_side)
        return "Core Image CIPerspectiveCorrection"
    except PlanImportError:
        pass
    finally:
        corners_file.unlink(missing_ok=True)
    edges = [math.dist(corners[i], corners[(i + 1) % 4]) for i in range(4)]
    width, height = max(edges[0::2]), max(edges[1::2])
    scale = max_side / max(width, height)
    w, h = max(1, round(width * scale)), max(1, round(height * scale))
    inv = homography([[0, 0], [w, 0], [w, h], [0, h]], corners)
    with Image.open(src) as im:
        flat = im.convert("RGB").transform((w, h), Image.Transform.PERSPECTIVE,
            tuple(inv.ravel()[:8]), resample=Image.Resampling.BICUBIC)
        ImageEnhance.Contrast(flat).enhance(1.12).save(out)
    return "Pillow CPU perspective"


def _ocr_input(src: Path, work: Path) -> Path:
    """Remove long dark ruling on bright paper for OCR only; pixel coordinates and the tracing source stay intact."""
    from PIL import Image
    from scipy import ndimage
    import numpy as np

    with Image.open(src) as im:
        grey = np.asarray(im.convert("L"))
    dark = grey < 135
    if np.median(grey) < 210 or dark.mean() > 0.24:
        return src.resolve()
    ruling = np.zeros_like(dark)
    for axis, size in enumerate(grey.shape):
        length = max(9, round(size * .12)) | 1
        runs = ndimage.minimum_filter1d(dark, size=length, axis=axis, mode="constant")
        ruling |= ndimage.maximum_filter1d(runs, size=length, axis=axis, mode="constant")
    if ruling.mean() < .005:
        return src.resolve()
    clean = grey.copy()
    clean[ndimage.binary_dilation(ruling, iterations=2)] = 255
    target = work / "text-only.png"
    Image.fromarray(clean).save(target)
    return target.resolve()


def _read_local(src: Path, fast: bool = False, *, remove_plan_lines: bool = True) -> dict:
    """Return real local observations, including a truthful outlines-only result when OCR is unavailable."""
    try:
        native = _vision("ocr", src, *(["fast"] if fast else []), timeout=120 if fast else 240)
        if native["items"]:
            return {**native, "status": "labels_found"}
        reason = "Apple Vision returned no labels"
    except PlanImportError as e:
        reason = e.message
    binary = shutil.which("tesseract")
    if not binary:
        binary = next((p for p in ("/opt/homebrew/bin/tesseract", "/usr/local/bin/tesseract") if os.access(p, os.X_OK)), None)
    if not binary:
        return {"engine": "none", "status": "ocr_unavailable", "items": [], "detail": reason + "; Tesseract unavailable"}
    engine = "Tesseract local CPU (eng)"
    try:
        with tempfile.TemporaryDirectory() as directory:
            # Plan-grid suppression can erase thick lettering on a close-up of a door sign.
            source = _ocr_input(src, Path(directory)) if remove_plan_lines else src
            result = subprocess.run([binary, str(source), "stdout", "-l", "eng", "--psm", "11", "tsv"],
                                    capture_output=True, timeout=120 if fast else 240)
    except (OSError, subprocess.TimeoutExpired):
        return {"engine": engine, "status": "ocr_unavailable", "items": [], "detail": reason + "; Tesseract could not run"}
    if result.returncode:
        return {"engine": engine, "status": "ocr_unavailable", "items": [], "detail": reason + "; Tesseract returned an error"}
    rows = csv.DictReader(io.StringIO(result.stdout.decode("utf-8", "replace")), delimiter="\t", quoting=csv.QUOTE_NONE)
    lines = {}
    for row in rows:
        if row.get("level") != "5" or not (row.get("text") or "").strip():
            continue
        score = float(row["conf"]) / 100
        if score <= 0:
            continue
        key = tuple(row[k] for k in ("page_num", "block_num", "par_num", "line_num"))
        x, y, w, h = [int(row[k]) for k in ("left", "top", "width", "height")]
        lines.setdefault(key, []).append((row["text"].strip(), score, x, y, x + w, y + h))
    items = []
    for words in lines.values():
        x, y = min(r[2] for r in words), min(r[3] for r in words)
        items.append({"text": " ".join(r[0] for r in words), "conf": round(min(r[1] for r in words), 3),
                      "box": [x, y, max(r[4] for r in words) - x, max(r[5] for r in words) - y]})
    return {"engine": engine, "status": "labels_found" if items else "no_labels", "items": items, "detail": reason}


def sniff(data: bytes) -> tuple[str, str]:
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg", "jpg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png", "png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp", "webp"
    if data[4:8] == b"ftyp" and data[8:12] in (b"heic", b"heix", b"mif1", b"msf1", b"hevc", b"heim", b"heis"):
        return "image/heic", "heic"
    raise PlanImportError(415, "unsupported image: JPEG, PNG, HEIC (decoded locally by macOS ImageIO) or WebP")


# ---------------------------------------------------------------- label normalisation (never merges A.1 with A.14, keeps both MREIs)
CODE_RE = re.compile(r"\b([AB])\s*\.?\s*(\d{1,2})\b")


def norm_label(text: str) -> tuple[str, list[str]]:
    notes = []
    t = re.sub(r"[«»“”\"|•·]+", " ", text)
    t = re.sub(r"\s+", " ", t).strip(" -–—.,;:")
    fixed = re.sub(r"(?<![\w.])8\s*\.\s*(\d{1,2})\b", r"B.\1", t)         # "8.15" printed in a code slot is B.15 on these plans → flagged for review
    if fixed != t:
        notes.append(f"read '{t}' as '{fixed}' (8→B) — check")
        t = fixed
    t = re.sub(r"\b([AB])\s*\.\s*(\d)", r"\1.\2", t)                   # "A. 14" → "A.14" (spacing only; digits untouched)
    return t, notes


def room_code(text: str) -> str | None:
    m = CODE_RE.search(text)
    return f"{m.group(1)}.{m.group(2)}" if m else None


def is_room_like(text: str) -> bool:
    letters = sum(ch.isalpha() for ch in text)
    return letters >= 3 or bool(CODE_RE.search(text)) or bool(re.fullmatch(r"[AB]\d{1,2}", text))


KIND_WORDS = [("lift", re.compile(r"elevator|aufzug|\blift", re.I)), ("stair", re.compile(r"stair|treppe", re.I)),
              ("service", re.compile(r"restroom|\bwc\b|toilet", re.I)), ("courtyard", re.compile(r"courtyard|innenhof|\bhof\b", re.I))]
ANNOTATION_RE = re.compile(r"floor ?plan|legend|legende|sie sind hier|you are here|fluchtweg|rettungsweg|sammelstelle|"
                           r"^(meetin\w*|worksp\w*( terrace\w*)?|terrace( \+.*)?|team s\w*|learnin?\w*|studio/?\w*|medita\w*|project( medita\w*)?)$|feuerl|brand|unfall|notruf|erste hilfe|first aid|112|melden|benutzen|bewahren|din iso|"
                           r"detector|direction|übersicht|general view|don't use|nicht benutzen|hauptg|corridor|sicherheit|maßnahmen|löschversuch|"
                           r"weitere|standort|^\d\.\s", re.I)


def is_annotation(text: str) -> bool:
    return bool(ANNOTATION_RE.search(text)) or len(text) > 42 or len(text.split()) > 5


def slug(s: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_")
    if not s or not s[0].isalpha():
        s = "r_" + s
    return s[:44]


def cluster_labels(items: list[dict]) -> list[dict]:
    """Join OCR lines that belong together (a name above its number, e.g. 'Babylon' / 'A.1')."""
    its = []
    for i, it in enumerate(items):
        t = it["text"].strip()
        if not t or not any(ch.isalnum() for ch in t):
            continue
        x, y, w, h = it["box"]
        its.append({"i": i, "text": t, "conf": it["conf"], "x0": x, "y0": y, "x1": x + w, "y1": y + h, "h": h})
    parent = list(range(len(its)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    for a in range(len(its)):
        for b in range(a + 1, len(its)):
            A, B = its[a], its[b]
            hmax, hmin = max(A["h"], B["h"]), max(1e-6, min(A["h"], B["h"]))
            if hmax / hmin > 2.4:
                continue
            ov = min(A["x1"], B["x1"]) - max(A["x0"], B["x0"])
            gap_y = max(A["y0"], B["y0"]) - min(A["y1"], B["y1"])
            stacked = ov > 0.25 * min(A["x1"] - A["x0"], B["x1"] - B["x0"]) and gap_y < 0.9 * hmax
            gap_x = max(A["x0"], B["x0"]) - min(A["x1"], B["x1"])
            same_line = abs((A["y0"] + A["y1"]) - (B["y0"] + B["y1"])) / 2 < 0.35 * hmax and gap_x < 0.6 * hmax
            if stacked or same_line:
                parent[find(a)] = find(b)
    groups: dict[int, list] = {}
    for k, it in enumerate(its):
        groups.setdefault(find(k), []).append(it)
    out = []
    for g in groups.values():
        g.sort(key=lambda r: (r["y0"] + r["y1"]) / 2)
        lines: list[list] = []
        for r in g:                                           # reading order: rows top→bottom, words left→right
            yc = (r["y0"] + r["y1"]) / 2
            if lines and abs(yc - lines[-1][0]) < 0.5 * max(r["h"], lines[-1][1][0]["h"]):
                lines[-1][1].append(r)
            else:
                lines.append([yc, [r]])
        raw = " ".join(" ".join(t["text"] for t in sorted(ln, key=lambda r: r["x0"])) for _, ln in lines)
        text, notes = norm_label(raw)
        x0, y0, x1, y1 = min(r["x0"] for r in g), min(r["y0"] for r in g), max(r["x1"] for r in g), max(r["y1"] for r in g)
        out.append({"id": f"L{len(out) + 1:02d}", "raw": raw, "text": text, "notes": notes, "conf": round(min(r["conf"] for r in g), 3),
                    "box": [round(x0, 1), round(y0, 1), round(x1 - x0, 1), round(y1 - y0, 1)], "center": [round((x0 + x1) / 2, 1), round((y0 + y1) / 2, 1)],
                    "ocr_items": [r["i"] for r in g]})
    return out


# ---------------------------------------------------------------- classical segmentation
def extract(img_path: Path, labels: list[dict]) -> dict:
    import numpy as np
    from PIL import Image
    from scipy import ndimage as ndi
    from skimage import filters, measure

    im = Image.open(img_path).convert("RGB")
    W0, H0 = im.size
    s = 1200 / max(W0, H0)
    w, h = max(1, round(W0 * s)), max(1, round(H0 * s))
    arr = np.asarray(im.resize((w, h), Image.BILINEAR), dtype=np.float32) / 255.0
    V = arr.max(axis=2)
    thr = float(min(0.38, filters.threshold_otsu(V)))
    dark = V < thr
    dark_frac = float(dark.mean())
    style = "filled-dark plan (light rooms on dark ground)" if dark_frac >= 0.22 else "line drawing (dark walls on light paper)"
    r = 0 if dark_frac >= 0.22 else max(1, round(0.003 * max(w, h)))            # seal door gaps only in line drawings
    darkd = ndi.binary_dilation(dark, iterations=r) if r else dark
    light = ~darkd
    lab, n = ndi.label(light)
    border = set(np.unique(np.concatenate([lab[0, :], lab[-1, :], lab[:, 0], lab[:, -1]]))) - {0}
    area = float(w * h)
    # one enclosed space holding several room labels (open doorways) → split it with a watershed seeded at those labels
    from skimage.segmentation import watershed
    seeds = [L for L in labels if is_room_like(L["text"]) and not is_annotation(L["text"])]
    split_note = 0
    by_comp: dict[int, list] = {}
    for L in seeds:
        x, y = int(min(w - 1, L["center"][0] * s)), int(min(h - 1, L["center"][1] * s))
        if lab[y, x] and lab[y, x] not in border:
            by_comp.setdefault(int(lab[y, x]), []).append((y, x))
    for ci, pts in by_comp.items():
        if len(pts) < 2:
            continue
        m = lab == ci
        mk = np.zeros_like(lab)
        for k, (y, x) in enumerate(pts, 1):
            mk[y, x] = k
        ws = watershed(-ndi.distance_transform_edt(m), mk, mask=m)
        nxt = lab.max() + 1
        for k in range(2, len(pts) + 1):
            lab[ws == k] = nxt; nxt += 1
        split_note += 1
    n = int(lab.max())
    objs = ndi.find_objects(lab)
    cands = []
    for i in range(1, n + 1):
        if i in border or i > len(objs) or objs[i - 1] is None:
            continue
        sl = objs[i - 1]
        comp = lab[sl] == i
        a = float(comp.sum())
        filled = ndi.binary_fill_holes(comp)
        fa = float(filled.sum())
        outlined = fa > 3 * a and a < 0.02 * area
        shape = filled
        sa = fa
        if sa < 0.0012 * area or sa > 0.30 * area:
            continue
        pad = np.pad(shape, 1)
        cs = measure.find_contours(pad.astype(float), 0.5)
        if not cs:
            continue
        c = max(cs, key=len)
        poly = measure.approximate_polygon(c, tolerance=max(1.5, 0.005 * max(w, h)))
        pts = [[(p[1] - 1 + sl[1].start) / s, (p[0] - 1 + sl[0].start) / s] for p in poly[:-1]]
        if len(pts) < 3:
            continue
        ys, xs = np.nonzero(shape)
        cands.append({"poly": [[round(x, 1), round(y, 1)] for x, y in pts], "area_frac": round(sa / area, 5), "outlined": bool(outlined),
                      "bbox": [round(sl[1].start / s, 1), round(sl[0].start / s, 1), round((sl[1].stop - sl[1].start) / s, 1), round((sl[0].stop - sl[0].start) / s, 1)],
                      "centroid": [round((xs.mean() + sl[1].start) / s, 1), round((ys.mean() + sl[0].start) / s, 1)],
                      "mean_v": round(float(V[sl][shape].mean()), 3)})
    # building envelope: bounding box of everything that is not exterior
    inside = ~np.isin(lab, list(border)) if border else np.ones_like(light)
    ys, xs = np.nonzero(inside)
    env = [round(xs.min() / s, 1), round(ys.min() / s, 1), round((xs.max() - xs.min()) / s, 1), round((ys.max() - ys.min()) / s, 1)] if len(xs) else [0, 0, W0, H0]
    ext_lab = lab

    def in_exterior(pt):
        x, y = int(min(w - 1, max(0, pt[0] * s))), int(min(h - 1, max(0, pt[1] * s)))
        return int(ext_lab[y, x]) in border

    from skimage.measure import points_in_poly
    cands.sort(key=lambda c: c["area_frac"])
    for k, c in enumerate(cands):
        c["id"] = f"P{k + 1:02d}"
        c["labels"] = []
    placed = set()
    for L in labels:
        if not is_room_like(L["text"]) or is_annotation(L["text"]):
            L["role"] = "annotation"
            continue
        hit = next((c for c in cands if points_in_poly([L["center"]], c["poly"])[0]), None)
        if hit:
            hit["labels"].append(L["id"]); L["role"] = "room-label"; L["polygon"] = hit["id"]; placed.add(L["id"])
        else:
            L["role"] = "outside-building" if in_exterior(L["center"]) else "unplaced"
    lab_by = {L["id"]: L for L in labels}
    cx0, cy0 = env[0] + env[2] * 0.2, env[1] + env[3] * 0.2
    cx1, cy1 = env[0] + env[2] * 0.8, env[1] + env[3] * 0.8
    for c in cands:
        names = [lab_by[i]["text"] for i in c["labels"]]
        c["name"] = names[0] if len(names) == 1 else (" / ".join(names) if names else "")
        kind = "room" if names else "unidentified"
        for k2, rx in KIND_WORDS:
            if any(rx.search(nm) for nm in names):
                kind = k2
                break
        if not names and c["area_frac"] > 0.012 and cx0 < c["centroid"][0] < cx1 and cy0 < c["centroid"][1] < cy1:
            kind = "courtyard"; c["suggestion"] = "large enclosed unlabelled space near the middle — courtyard or void? confirm"
        c["kind"] = kind
        c["review"] = "proposed"
        c["issues"] = ([f"{len(names)} labels in one outline — split or rename"] if len(names) > 1 else []) + \
                      (["no label — name it, mark it unidentified or remove it"] if not names and kind == "unidentified" else []) + \
                      [n for i in c["labels"] for n in lab_by[i]["notes"]]
    return {"candidates": cands, "envelope": env, "style": style, "watershed_splits": split_note, "dark_fraction": round(dark_frac, 3), "threshold": round(thr, 3),
            "work_size": [w, h], "image_size": [W0, H0]}


def template_match(labels: list[dict]) -> dict | None:
    from app.manifest import PRESET_IDS, SUPERSEDED_PRESETS, load_preset
    texts = [L["text"].lower() for L in labels if L.get("role") in ("room-label", "unplaced", "outside-building")]
    best = None
    for pid in PRESET_IDS:
        if pid in SUPERSEDED_PRESETS:
            continue
        m = load_preset(pid)
        hits = []
        for z in m["zones"]:
            keys = [z["name"].lower()] + [a.lower() for a in z["aliases"] if len(a) >= 4]
            if any(k in t or t in k for t in texts for k in keys if len(t) >= 4):
                hits.append(z["id"])
        if hits and (best is None or len(hits) > best["matched"]):
            best = {"preset": pid, "name": m["name"], "matched": len(hits), "total": len(m["zones"]), "zone_ids": hits}
    if best and best["matched"] >= 6 and best["matched"] >= 0.3 * best["total"]:
        return best
    return None


# ---------------------------------------------------------------- homography for aligning two photographed references
def homography(src: list, dst: list):
    import numpy as np
    A = []
    for (x, y), (u, v) in zip(src, dst):
        A.append([-x, -y, -1, 0, 0, 0, u * x, u * y, u])
        A.append([0, 0, 0, -x, -y, -1, v * x, v * y, v])
    _, _, vt = np.linalg.svd(np.asarray(A, dtype=float))
    H = vt[-1].reshape(3, 3)
    return H / H[2, 2]


def apply_h(H, pt):
    x, y = pt
    d = H[2, 0] * x + H[2, 1] * y + H[2, 2]
    return [(H[0, 0] * x + H[0, 1] * y + H[0, 2]) / d, (H[1, 0] * x + H[1, 1] * y + H[1, 2]) / d]


def _collinear(pts, tol=0.02) -> bool:
    import numpy as np
    p = np.asarray(pts, dtype=float)
    p = p - p.mean(axis=0)
    sv = np.linalg.svd(p, compute_uv=False)
    return sv[-1] < tol * sv[0]


def register(pairs: list[dict], checks: list[dict]) -> dict:
    if len(pairs) < 4:
        raise PlanImportError(422, "at least four identified matching points are required")
    src = [p["a"] for p in pairs]
    dst = [p["b"] for p in pairs]
    if _collinear(src) or _collinear(dst):
        raise PlanImportError(422, "the matching points are (nearly) collinear — pick points spread over the drawing")
    import numpy as np
    H = homography(src, dst)
    fit = [float(np.hypot(*np.subtract(apply_h(H, p["a"]), p["b"]))) for p in pairs]
    val = [{"name": c.get("name", ""), "error_px": round(float(np.hypot(*np.subtract(apply_h(H, c["a"]), c["b"]))), 1)} for c in checks]
    det = float(np.linalg.det(H[:2, :2]))
    return {"H": [[round(float(v), 8) for v in row] for row in H], "reflection": det < 0, "fit_rms_px": round(float(np.sqrt(np.mean(np.square(fit)))), 2),
            "fit_max_px": round(max(fit), 2), "validation": val, "validated": bool(val),
            "note": "perspective registration of two photographs; agreement of drawn features does not establish safe connectivity"}


# ---------------------------------------------------------------- drafts store
class Drafts:
    def __init__(self, data_root: Path):
        self.dir = Path(data_root) / "plan_drafts"
        self.plans = Path(data_root) / "plans"
        self.geo = Path(data_root) / "geometry"
        for d in (self.dir, self.plans, self.geo):
            d.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.phone_tokens: dict[str, dict] = {}
        self.idem: dict[str, str] = {}
        self.vision = {"state": "cold", "warmup_ms": None}

    def warmup(self):
        """Compile the Vision helper and run one OCR on a tiny image in the background: the first on-device OCR after start
        can take tens of seconds on a loaded machine. The measured time is reported, not hidden."""
        def run():
            import tempfile
            from PIL import Image, ImageDraw
            t0 = time.time(); self.vision["state"] = "warming"
            try:
                with tempfile.TemporaryDirectory() as td:
                    f = Path(td) / "w.png"; im = Image.new("RGB", (400, 120), "white"); ImageDraw.Draw(im).text((10, 40), "Babylon A.1", fill="black"); im.save(f)
                    read = _read_local(f)
                self.vision = {"state": "unavailable" if read["status"] == "ocr_unavailable" else "ready", "engine": read["engine"], "warmup_ms": round((time.time() - t0) * 1000)}
            except PlanImportError as e:
                self.vision = {"state": "unavailable", "warmup_ms": None, "error": e.message}
        threading.Thread(target=run, daemon=True, name="vision-warmup").start()

    # ---- persistence
    def _d(self, did: str) -> Path:
        if not re.fullmatch(r"[0-9a-f]{12}", did or ""):
            raise PlanImportError(404, "unknown draft")
        p = self.dir / did
        if not (p / "meta.json").is_file():
            raise PlanImportError(404, "unknown draft")
        return p

    def _save(self, meta: dict):
        p = self.dir / meta["id"] / "meta.json"
        tmp = p.with_suffix(f".{secrets.token_hex(4)}.tmp")
        tmp.write_text(json.dumps(meta, ensure_ascii=False, indent=1))
        os.replace(tmp, p)

    def get(self, did: str) -> dict:
        return json.loads((self._d(did) / "meta.json").read_text())

    def list(self) -> list[dict]:
        out = []
        for p in sorted(self.dir.glob("*/meta.json"), key=lambda q: q.stat().st_mtime, reverse=True)[:30]:
            m = json.loads(p.read_text())
            out.append({k: m.get(k) for k in ("id", "status", "created_at", "origin", "counts")} | {"filename": m["source"]["filename"]})
        return out

    def image(self, did: str, kind: str) -> tuple[bytes, str]:
        p = self._d(did)
        f = {"oriented": "oriented.png", "rectified": "rectified.png"}.get(kind)
        if not f or not (p / f).is_file():
            raise PlanImportError(404, "image not available")
        return (p / f).read_bytes(), "image/png"

    # ---- 1. capture
    def create(self, data: bytes, filename: str = "photo", origin: str = "mac") -> dict:
        if not data:
            raise PlanImportError(400, "empty upload")
        if len(data) > MAX_BYTES:
            raise PlanImportError(413, "photo larger than 25 MB")
        mime, ext = sniff(data)
        did = uuid.uuid4().hex[:12]
        p = self.dir / did
        p.mkdir(parents=True)
        (p / f"original.{ext}").write_bytes(data)
        t0 = time.time()
        o = _vision("orient", p / f"original.{ext}", p / "oriented.png", 2600)
        t1 = time.time()
        c = _vision("corners", p / "oriented.png")
        t2 = time.time()
        meta = {"id": did, "status": "corners", "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "origin": origin,
                "source": {"filename": re.sub(r"[^\w.\- ]", "_", filename)[:80], "mime": mime, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
                           "exif_orientation": o["orientation"], "w": o["source_w"], "h": o["source_h"], "file": f"original.{ext}"},
                "oriented": {"w": o["w"], "h": o["h"]}, "corners_suggested": c["corners"], "corners_method": c["method"],
                "corners_confidence": c["confidence"], "rotation_suggested": 0, "corrections": [],
                "timing_ms": {"orient": round((t1 - t0) * 1000), "corners": round((t2 - t1) * 1000)},
                "machine": machine(), "coords": "draft polygons are in rectified pixels (x right, y down) of the rotated, perspective-corrected image"}
        self._save(meta)
        try:                                                        # quarter-turn suggestion: which rotation reads best (fast OCR, local)
            meta["rotation_suggested"], meta["rotation_scores"] = self._best_rotation(p, c["corners"])
        except PlanImportError:
            meta["rotation_scores"] = None
        meta["timing_ms"]["rotation"] = round((time.time() - t2) * 1000)
        self._save(meta)
        return meta

    def _best_rotation(self, p: Path, corners) -> tuple[int, list]:
        from PIL import Image
        _rectify_local(p / "oriented.png", corners, p / "probe.png", 1400)
        im = Image.open(p / "probe.png")
        scores = []
        for q in range(4):
            f = p / f"probe{q}.png"
            (im.rotate(90 * q, expand=True) if q else im).save(f)
            r = _read_local(f, fast=True)
            scores.append(round(sum(i["conf"] * len(i["text"]) for i in r["items"]), 1))
            f.unlink(missing_ok=True)
        (p / "probe.png").unlink(missing_ok=True)
        return 90 * max(range(4), key=lambda q: scores[q]), scores

    # ---- 2–5. rectify, read, trace, pair
    def rectify(self, did: str, corners=None, rotation: int | None = None) -> dict:
        from PIL import Image
        with self.lock:
            meta = self.get(did)
            if meta["status"] not in ("corners", "draft") or any(c["op"] in ("edit", "align") for c in meta.get("corrections", [])):
                raise PlanImportError(409, "This draft has operator changes. Start a new draft to change the photo frame.")
            original = copy.deepcopy(meta)
        p = self._d(did)
        corners = corners or meta["corners_suggested"]
        ow, oh = meta["oriented"]["w"], meta["oriented"]["h"]
        if not (isinstance(corners, list) and len(corners) == 4 and all(isinstance(q, list) and len(q) == 2 and all(isinstance(v, (int, float)) for v in q) for q in corners)):
            raise PlanImportError(400, "corners must be [[x,y],[x,y],[x,y],[x,y]] (tl,tr,br,bl)")
        corners = [[min(ow, max(0.0, float(x))), min(oh, max(0.0, float(y)))] for x, y in corners]
        rotation = meta["rotation_suggested"] if rotation is None else rotation
        if rotation not in (0, 90, 180, 270):
            raise PlanImportError(400, "rotation must be 0, 90, 180 or 270")
        with tempfile.TemporaryDirectory(dir=p) as staging:
            t0 = time.time()
            img = Path(staging) / "rectified.png"
            engine = _rectify_local(p / "oriented.png", corners, img, 2400)
            if rotation:
                Image.open(img).rotate(rotation, expand=True).save(img)
            t1 = time.time()
            ocr = _read_local(img)
            t2 = time.time()
            labels = cluster_labels(ocr["items"])
            geo = extract(img, labels)
            t3 = time.time()
            rw, rh = Image.open(img).size
            meta.update({"status": "draft", "transform": {"corners": corners, "rotation": rotation, "rectified": {"w": rw, "h": rh},
                                                           "engine": engine, "convention": "oriented-image px (EXIF applied) → perspective correction → rotate CCW by 'rotation' degrees"},
                         "rectified_sha256": hashlib.sha256(img.read_bytes()).hexdigest(),
                         "ocr": ocr, "labels": labels, "candidates": geo.pop("candidates"), "analysis": geo,
                         "template_match": None})
            meta["timing_ms"].update({"rectify": round((t1 - t0) * 1000), "ocr": round((t2 - t1) * 1000), "trace": round((t3 - t2) * 1000)})
            meta["machine"]["ocr"] = ocr["engine"]
            meta["template_match"] = template_match(labels)
            meta["counts"] = counts(meta)
            meta["corrections"].append({"at": _now(), "op": "rectify", "detail": {"corners": corners, "rotation": rotation}})
            with self.lock:
                if self.get(did) != original:
                    raise PlanImportError(409, "Draft changed during photo processing. Reopen it to keep the latest edits.")
                os.replace(img, p / "rectified.png")
                self._save(meta)
        return meta

    # ---- operator edits (add / merge / split / remove / rename / pair are done in the editor; the server validates the result)
    def update(self, did: str, body: dict) -> dict:
        with self.lock:
            meta = self.get(did)
            if meta["status"] not in ("draft",):
                raise PlanImportError(409, f"draft is {meta['status']}")
            if not isinstance(body, dict) or not isinstance(body.get("candidates"), list):
                raise PlanImportError(400, 'body must be {"candidates": [...], "note": "..."}')
            rw, rh = meta["transform"]["rectified"]["w"], meta["transform"]["rectified"]["h"]
            ids, out = set(), []
            for c in body["candidates"][:300]:
                if not isinstance(c, dict):
                    raise PlanImportError(400, "candidate must be an object")
                cid = str(c.get("id", ""))
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,16}", cid) or cid in ids:
                    raise PlanImportError(400, f"bad or duplicate candidate id {cid!r}")
                ids.add(cid)
                kind, rev = c.get("kind"), c.get("review", "proposed")
                if kind not in KINDS or rev not in REVIEW:
                    raise PlanImportError(400, f"{cid}: kind must be one of {KINDS}, review one of {REVIEW}")
                name = str(c.get("name", ""))[:80].strip()
                poly = c.get("poly")
                if not (isinstance(poly, list) and 3 <= len(poly) <= 200):
                    raise PlanImportError(400, f"{cid}: polygon needs 3..200 points")
                pts = []
                for q in poly:
                    if not (isinstance(q, list) and len(q) == 2 and all(isinstance(v, (int, float)) for v in q)):
                        raise PlanImportError(400, f"{cid}: points must be [x, y]")
                    pts.append([round(min(rw, max(0.0, float(q[0]))), 1), round(min(rh, max(0.0, float(q[1]))), 1)])
                prev = next((x for x in meta["candidates"] if x["id"] == cid), {})
                out.append({**{k: prev.get(k) for k in ("labels", "outlined", "suggestion") if k in prev}, "id": cid, "kind": kind, "review": rev,
                            "name": name, "poly": pts, "labels": c.get("labels") if isinstance(c.get("labels"), list) else prev.get("labels", []),
                            "issues": [] if rev != "proposed" else prev.get("issues", []), "source": c.get("source", prev.get("source", "traced"))})
            meta["corrections"].append({"at": _now(), "op": "edit", "note": str(body.get("note", ""))[:200], "diff": _diff(meta["candidates"], out)})
            meta["candidates"] = out
            meta["counts"] = counts(meta)
            self._save(meta)
            return meta

    # ---- 7. approve → new floor model version
    def approve(self, did: str, reviewer: str, venue_name: str) -> dict:
        from app.manifest import ManifestError, fingerprint, validate
        with self.lock:
            meta = self.get(did)
            if meta["status"] != "draft":
                raise PlanImportError(409, f"draft is {meta['status']}")
            reviewer = (reviewer or "").strip()[:60]
            venue_name = (venue_name or "").strip()[:80]
            if not reviewer or not venue_name:
                raise PlanImportError(400, "reviewer and venue name are required")
            rooms = [c for c in meta["candidates"] if c["review"] == "accepted" and c["kind"] in ROOM_KINDS]
            feats = [c for c in meta["candidates"] if c["review"] == "accepted" and c["kind"] not in ROOM_KINDS]
            unnamed = [c["id"] for c in rooms if not c["name"]]
            if unnamed:
                raise PlanImportError(422, f"accepted rooms without a name: {', '.join(unnamed)}")
            if not 6 <= len(rooms) <= 64:
                raise PlanImportError(422, f"a floor model needs 6..64 accepted rooms (V1 manifest limit); {len(rooms)} accepted")
            allp = [q for c in rooms + feats for q in c["poly"]]
            x0, y0 = min(q[0] for q in allp), min(q[1] for q in allp)
            span = max(max(q[0] for q in allp) - x0, max(q[1] for q in allp) - y0)
            k = 80.0 / span                                         # uncalibrated plan units: longest building side = 80
            P = lambda q: [round((q[0] - x0) * k, 2), round((q[1] - y0) * k, 2)]          # noqa: E731
            zones, used, ali = [], set(), set()
            for slot, c in enumerate(sorted(rooms, key=lambda c: (min(q[1] for q in c["poly"]), min(q[0] for q in c["poly"])))):
                zid = slug(c["name"])
                base, n = zid, 2
                while zid in used:
                    zid = f"{base[:40]}_{n}"; n += 1
                used.add(zid)
                pp = [P(q) for q in c["poly"]]
                rx0, ry0 = int(min(q[0] for q in pp)), int(min(q[1] for q in pp))
                rx1, ry1 = max(rx0 + 1, round(max(q[0] for q in pp))), max(ry0 + 1, round(max(q[1] for q in pp)))
                aliases = []
                code = room_code(c["name"])
                for a in ([code.lower(), code.lower().replace(".", "")] if code else []):
                    if a not in ali and a != c["name"].lower():
                        aliases.append(a); ali.add(a)
                zones.append({"slot": slot, "id": zid, "floor": "F1", "name": c["name"], "aliases": aliases, "rect": [rx0, ry0, rx1 - rx0, ry1 - ry0], "_poly": pp, "_cid": c["id"]})
            site_id = (slug(venue_name).replace("_", "-")[:30].strip("-") or "plan") + "-" + meta["source"]["sha256"][:6]
            if not site_id[0].isalpha():
                site_id = "p" + site_id
            raw = {"schema_version": 1, "site_id": site_id, "name": venue_name, "floors": [{"id": "F1", "name": "Imported floor (photo)", "level": 0}],
                   "zones": [{k2: z[k2] for k2 in ("slot", "id", "floor", "name", "aliases", "rect")} for z in zones]}
            try:
                man = validate(raw)
            except ManifestError as e:
                raise PlanImportError(422, f"manifest rejected: {e}") from None
            sha, sh = fingerprint(man)
            vdir = self.plans / site_id
            vdir.mkdir(parents=True, exist_ok=True)
            version = 1 + max([int(v.name[1:]) for v in vdir.glob("v*") if v.name[1:].isdigit()] or [0])
            geometry = {"schema": "sweep.geometry/1", "manifest_sha256": sha, "site_id": site_id, "calibrated": False,
                        "units": "uncalibrated plan units (longest building side = 80); wall height is an illustrative rendering constant",
                        "rooms": {z["id"]: z["_poly"] for z in zones},
                        "features": [{"id": c["id"], "kind": c["kind"], "name": c["name"], "poly": [P(q) for q in c["poly"]]} for c in feats],
                        "site": None, "provenance": f"photo import · {meta.get('ocr', {}).get('engine', 'unknown OCR')} + classical segmentation · operator-reviewed",
                        "source": {"original_sha256": meta["source"]["sha256"], "rectified_sha256": meta["rectified_sha256"], "draft": did,
                                   "transform": meta["transform"], "plan_scale": {"rectified_px_per_unit": round(1 / k, 4), "origin_px": [x0, y0]}},
                        "review": {c["id"]: c["review"] for c in meta["candidates"]}}
            rec = {"plan_id": site_id, "version": version, "created_at": _now(), "reviewer": reviewer, "manifest_sha256": sha, "site_hash": f"0x{sh:04x}",
                   "source_sha256": meta["source"]["sha256"], "rectified_sha256": meta["rectified_sha256"], "draft": did, "transform": meta["transform"],
                   "polygon_ids": {z["id"]: z["_cid"] for z in zones}, "corrections": meta["corrections"], "counts": meta["counts"],
                   "template_match": meta.get("template_match"), "timing_ms": meta["timing_ms"], "machine": meta["machine"]}
            od = vdir / f"v{version}"
            od.mkdir()
            (od / "manifest.json").write_text(json.dumps(man, ensure_ascii=False, indent=1))
            (od / "geometry.json").write_text(json.dumps(geometry, ensure_ascii=False))
            (od / "version.json").write_text(json.dumps(rec, ensure_ascii=False, indent=1))
            (self.geo / f"{sha}.json").write_text(json.dumps(geometry, ensure_ascii=False))
            meta["status"] = "approved"
            meta["approved"] = {"plan_id": site_id, "version": version, "manifest_sha256": sha, "reviewer": reviewer, "at": rec["created_at"]}
            self._save(meta)
            return {"manifest": man, "geometry": geometry, "version": rec}

    def align(self, did: str, other: str, pairs: list, checks: list, review: str = "proposed") -> dict:
        """Register this draft's rectified photo (A) with another draft's (B): ≥4 identified, non-collinear point pairs, extra
        independent checks for validation. Stored per draft with its review status; agreement of drawings is not connectivity."""
        if review not in ("proposed", "accepted", "rejected"):
            raise PlanImportError(400, "review must be proposed|accepted|rejected")
        with self.lock:
            a, b = self.get(did), self.get(other)
            if a["status"] == "corners" or b["status"] == "corners":
                raise PlanImportError(409, "both photos must be straightened first")
            res = register(pairs, checks)
            inv = register([{"a": p["b"], "b": p["a"]} for p in pairs], [])
            rec = {"other": other, "other_file": b["source"]["filename"], "pairs": pairs, "checks": checks, "H_a_to_b": res["H"], "H_b_to_a": inv["H"],
                   "fit_rms_px": res["fit_rms_px"], "fit_max_px": res["fit_max_px"], "validation": res["validation"], "reflection": res["reflection"],
                   "review": review, "at": _now(), "note": res["note"],
                   "a_size": [a["transform"]["rectified"]["w"], a["transform"]["rectified"]["h"]], "b_size": [b["transform"]["rectified"]["w"], b["transform"]["rectified"]["h"]]}
            a.setdefault("alignments", [])
            a["alignments"] = [x for x in a["alignments"] if x["other"] != other] + [rec]
            a["corrections"].append({"at": rec["at"], "op": "align", "detail": {"other": other, "pairs": len(pairs), "checks": len(checks), "rms": rec["fit_rms_px"], "review": review}})
            self._save(a)
            return rec

    def plans_list(self) -> list[dict]:
        out = []
        for f in sorted(self.plans.glob("*/v*/version.json")):
            r = json.loads(f.read_text())
            m = json.loads((f.parent / "manifest.json").read_text())
            out.append({"plan_id": r["plan_id"], "version": r["version"], "name": m["name"], "zones": len(m["zones"]), "manifest_sha256": r["manifest_sha256"],
                        "reviewer": r["reviewer"], "created_at": r["created_at"], "key": f"{r['plan_id']}/v{r['version']}"})
        return out

    def plan_manifest(self, key: str) -> dict:
        m = re.fullmatch(r"([a-z][a-z0-9_-]{0,47})/v(\d{1,4})", key or "")
        if not m or not (self.plans / m.group(1) / f"v{m.group(2)}" / "manifest.json").is_file():
            raise PlanImportError(404, "unknown approved plan version")
        return json.loads((self.plans / m.group(1) / f"v{m.group(2)}" / "manifest.json").read_text())

    def geometry(self, sha: str) -> dict | None:
        if not re.fullmatch(r"[0-9a-f]{64}", sha or ""):
            return None
        for d in (self.geo, ROOT / "manifests" / "geometry"):
            f = d / f"{sha}.json"
            if f.is_file():
                return json.loads(f.read_text())
        return None

    # ---- narrowly scoped, expiring "photograph this plan" phone link
    def mint_phone_token(self, ttl_s: int = 900) -> dict:
        tok = secrets.token_urlsafe(18)
        with self.lock:
            now = time.time()
            self.phone_tokens = {k: v for k, v in self.phone_tokens.items() if v["exp"] > now}
            self.phone_tokens[tok] = {"exp": now + ttl_s, "uploads": 0, "drafts": []}
        return {"token": tok, "expires_in_s": ttl_s, "scope": "upload up to 5 plan photos to this Mac; no incident data"}

    def phone_upload(self, tok: str, data: bytes, idem: str | None, filename: str = "phone-photo") -> dict:
        with self.lock:
            t = self.phone_tokens.get(tok or "")
            if not t or t["exp"] < time.time():
                raise PlanImportError(401, "this photo link has expired — ask the coordinator for a new one")
            if idem and idem in self.idem:
                return {"draft": self.idem[idem], "duplicate": True}
            if t["uploads"] >= 5:
                raise PlanImportError(429, "upload limit for this link reached")
            t["uploads"] += 1
        meta = self.create(data, filename, origin="phone")
        with self.lock:
            t["drafts"].append(meta["id"])
            if idem:
                self.idem[idem] = meta["id"]
        return {"draft": meta["id"], "duplicate": False}

    def phone_status(self, tok: str) -> dict:
        t = self.phone_tokens.get(tok or "")
        if not t or t["exp"] < time.time():
            raise PlanImportError(401, "expired")
        return {"uploads": t["uploads"], "expires_in_s": round(t["exp"] - time.time())}


def counts(meta: dict) -> dict:
    cs, ls = meta.get("candidates", []), meta.get("labels", [])
    room_labels = [L for L in ls if L.get("role") in ("room-label", "unplaced", "outside-building")]
    return {"labels_read": len(ls), "room_labels": len(room_labels), "labels_matched": sum(1 for L in ls if L.get("role") == "room-label"),
            "labels_unplaced": sum(1 for L in ls if L.get("role") in ("unplaced", "outside-building")),
            "outlines": len(cs), "outlines_need_review": sum(1 for c in cs if c["review"] == "proposed" and (c["issues"] or c["kind"] in ("unidentified", "courtyard"))),
            "accepted_rooms": sum(1 for c in cs if c["review"] == "accepted" and c["kind"] in ROOM_KINDS)}


def _diff(a: list, b: list) -> dict:
    A, B = {c["id"]: c for c in a}, {c["id"]: c for c in b}
    ch = [k for k in A.keys() & B.keys() if any(A[k].get(f) != B[k].get(f) for f in ("kind", "review", "name", "poly"))]
    return {"added": sorted(B.keys() - A.keys()), "removed": sorted(A.keys() - B.keys()), "changed": sorted(ch)}


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def machine() -> dict:
    def sh(*a):
        try:
            return subprocess.run(a, capture_output=True, text=True, timeout=5).stdout.strip()
        except (OSError, subprocess.SubprocessError):
            return "unknown"
    return {"cpu": sh("sysctl", "-n", "machdep.cpu.brand_string"), "macos": sh("sw_vers", "-productVersion"),
            "ocr": "pending local recognition", "segmentation": "numpy/scipy/scikit-image (classical, local)"}
