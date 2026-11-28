import io
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image

from app import door_sign as signs


def kalle():
    root = Path(__file__).resolve().parents[1]
    manifest = json.loads((root / "manifests/kalle-code-1og-full.json").read_text())
    return SimpleNamespace(manifest=manifest, sha="test-floor")


@pytest.mark.parametrize(("labels", "ids"), [
    (["Babylon", "A.1"], ["babylon_a1"]),
    (["A.14"], ["houston_a14"]),
    (["MREI"], ["a22_mrei", "a25_mrei"]),
    (["MREI", "A25"], ["a25_mrei"]),
    (["Babylon A.14"], ["houston_a14", "babylon_a1"]),
    (["Please wait outside"], []),
])
def test_readable_names_and_numbers_only(labels, ids):
    matches = signs.candidates([{"text": label} for label in labels], kalle().manifest["zones"])
    assert [match["id"] for match in matches] == ids


def jpeg(w=200, h=80):
    data = io.BytesIO()
    Image.new("RGB", (w, h), "white").save(data, format="JPEG")
    return data.getvalue()


def test_ephemeral_photo_no_event_or_storage(monkeypatch):
    captured = []
    def ocr(path, *, remove_plan_lines):
        assert path.is_file()
        assert not remove_plan_lines
        captured.append(path)
        return {"engine": "fixture", "status": "labels_found", "items": [{"text": "Babylon"}]}
    monkeypatch.setattr(signs.plans, "_read_local", ocr)
    result = signs.recognize(jpeg(), "image/jpeg", kalle())
    assert result == {"engine": "fixture", "manifest_sha256": "test-floor",
                      "candidates": [{"id": "babylon_a1", "name": "Babylon A.1"}]}
    assert not captured[0].parent.exists()


@pytest.mark.parametrize(("raw", "kind", "code"), [
    (b"bad", "image/jpeg", 415), (b"\xff\xd8\xffbad", "image/jpeg", 422),
    (jpeg(), "image/png", 415), (b"a" * (signs.MAX_BYTES + 1), "image/jpeg", 413),
    (jpeg(signs.MAX_SIDE + 1), "image/jpeg", 413),
])
def test_only_bounded_decodable_jpeg_reaches_ocr(raw, kind, code):
    with pytest.raises(signs.plans.PlanImportError) as err:
        signs.recognize(raw, kind, kalle())
    assert err.value.status == code
