"""Suggest manifest rooms from a door-sign photo in an authenticated field session."""
import io
import re
import tempfile
from pathlib import Path
from threading import BoundedSemaphore

from PIL import Image, ImageOps, UnidentifiedImageError

from . import plan_import as plans


MAX_BYTES = 1_200_000
MAX_SIDE = 1600
_OCR_SLOT = BoundedSemaphore(1)


def _words(text):
    return " ".join(re.findall(r"[^\W_]+", text.casefold()))


def candidates(items, zones):
    lines = [item["text"][:120] for item in items[:50] if item.get("text")]
    read_codes = set(plans.CODE_RE.findall(" ".join(lines).upper()))
    lines = {_words(plans.CODE_RE.sub(" ", line.upper())) for line in lines}
    lines.discard("")
    name_hits, code_hits = set(), set()
    for slot, zone in enumerate(zones):
        canonical = zone["name"].upper()
        if read_codes.intersection(plans.CODE_RE.findall(canonical)):
            code_hits.add(slot)
        labels = {_words(plans.CODE_RE.sub(" ", alias.upper())) for alias in [canonical, *zone.get("aliases", [])]}
        if any(len(label) >= 3 and label in lines for label in labels):
            name_hits.add(slot)
    matched = (name_hits & code_hits) or (name_hits | code_hits)
    # A wide shot of a directory is unsuitable for a door check-in.
    if len(matched) > 5:
        return []
    return [{"id": zones[i]["id"], "name": zones[i]["name"]} for i in sorted(matched)]


def recognize(raw, content_type, session):
    if not 0 < len(raw) <= MAX_BYTES:
        raise plans.PlanImportError(413, "Door-sign photo exceeds the field upload limit")
    # The radio strips metadata and downsizes a camera image to one JPEG before upload.
    if content_type != "image/jpeg" or not raw.startswith(b"\xff\xd8\xff"):
        raise plans.PlanImportError(415, "The field scanner accepts a JPEG photograph")
    if not _OCR_SLOT.acquire(blocking=False):
        raise plans.PlanImportError(429, "The sign reader is busy. Select the room manually or retry")
    try:
        with tempfile.TemporaryDirectory(prefix="sweep-door-") as work:
            path = Path(work) / "sign.png"
            try:
                with Image.open(io.BytesIO(raw), formats=["JPEG"]) as image:
                    if max(image.size) > MAX_SIDE:
                        raise plans.PlanImportError(413, "Door-sign image dimensions exceed the field upload limit")
                    cleaned = ImageOps.exif_transpose(image).convert("L")
                    cleaned.info.clear()
                    cleaned.save(path, format="PNG")
            except (UnidentifiedImageError, OSError, SyntaxError, Image.DecompressionBombError):
                raise plans.PlanImportError(422, "Unreadable door-sign photograph") from None
            result = plans._read_local(path, remove_plan_lines=False)
        if result["status"] == "ocr_unavailable":
            raise plans.PlanImportError(503, "Local sign recognition unavailable. Select the room manually")
        return {"manifest_sha256": session.sha, "engine": result["engine"],
                "candidates": candidates(result["items"], session.manifest["zones"])}
    finally:
        _OCR_SLOT.release()
