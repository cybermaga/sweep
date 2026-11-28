from types import SimpleNamespace

import pytest
from PIL import Image, ImageDraw

from app import plan_import as plans


def unavailable(*args, **kwargs):
    raise plans.PlanImportError(422, "local renderer unavailable")


def test_cpu_crop_preserves_output_to_input_coordinates(monkeypatch, tmp_path):
    monkeypatch.setattr(plans, "_vision", unavailable)
    original = Image.new("RGB", (160, 120), "white")
    draw = ImageDraw.Draw(original)
    draw.rectangle((25, 25, 50, 50), fill="red")
    draw.rectangle((105, 65, 130, 90), fill="blue")
    src, output = tmp_path / "input.png", tmp_path / "output.png"
    original.save(src)
    corners = [[20, 20], [140, 20], [140, 100], [20, 100]]
    assert plans._rectify_local(src, corners, output, 120) == "Pillow CPU perspective"
    with Image.open(output) as im:
        assert im.size == (120, 80)
        assert im.getpixel((15, 15)) == (255, 0, 0)
        assert im.getpixel((95, 55)) == (0, 0, 255)
    with pytest.raises(plans.PlanImportError, match="four distinct corners"):
        plans._rectify_local(src, [corners[0]] * 4, output, 250)


def test_tesseract_groups_real_word_boxes_and_propagates_blank_page(monkeypatch, tmp_path):
    monkeypatch.setattr(plans, "_vision", unavailable)
    monkeypatch.setattr(plans.shutil, "which", lambda name: "/local/tesseract")
    Image.new("RGB", (64, 64), "white").save(tmp_path / "plan.png")
    header = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n"
    sample = header + "5\t1\t2\t1\t1\t1\t51\t200\t53\t18\t90\tTeam\n5\t1\t2\t1\t1\t2\t110\t202\t31\t16\t95\tHub\n"
    response = SimpleNamespace(returncode=0, stdout=sample.encode())
    monkeypatch.setattr(plans.subprocess, "run", lambda *a, **kw: response)
    out = plans._read_local(tmp_path / "plan.png")
    assert out["engine"] == "Tesseract local CPU (eng)"
    assert out["items"] == [{"text": "Team Hub", "conf": 0.9, "box": [51, 200, 90, 18]}]
    response.stdout = header.encode()
    assert plans._read_local(tmp_path / "plan.png")["status"] == "no_labels"
    response.returncode = 1
    assert plans._read_local(tmp_path / "plan.png")["status"] == "ocr_unavailable"


def test_native_observations_are_kept(monkeypatch):
    seen = [{"text": "A.1", "conf": 0.88, "box": [0, 0, 3, 6]}]
    monkeypatch.setattr(plans, "_vision", lambda *a, **kw: {"engine": "Vision", "items": seen})
    assert plans._read_local("unused") == {"engine": "Vision", "status": "labels_found", "items": seen}


def test_ocr_copy_strips_heavy_grid_without_moving_or_mutating_source(tmp_path):
    source = tmp_path / "floor.png"
    im = Image.new("L", (400, 220), 250)
    draw = ImageDraw.Draw(im)
    draw.rectangle((30, 25, 370, 195), outline=15, width=5)
    draw.rectangle((95, 76, 100, 85), fill=15)
    im.save(source)
    prepared = plans._ocr_input(source, tmp_path)
    assert prepared != source
    with Image.open(prepared) as cleaned, Image.open(source) as original:
        assert original.size == cleaned.size
        assert original.getpixel((30, 160)) == 15
        assert cleaned.getpixel((30, 160)) == 255
        assert original.getpixel((96, 80)) == cleaned.getpixel((96, 80)) == 15
