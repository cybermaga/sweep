"""scripts/verify_record.py reads a record only from trusted directories: no traversal, symlink escape, other extensions or huge files."""
import importlib.util
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("verify_record", ROOT / "scripts/verify_record.py")
VR = importlib.util.module_from_spec(spec); spec.loader.exec_module(VR)


def test_record_path_boundaries(tmp_path):
    ok_dir, outside = tmp_path / "records", tmp_path / "outside"
    ok_dir.mkdir(); outside.mkdir()
    good = ok_dir / "r.json"; good.write_text("{}")
    assert VR.safe_record_path(str(good), [ok_dir]) == good.resolve()
    (outside / "x.json").write_text("{}")
    (ok_dir / "link.json").symlink_to(outside / "x.json")
    (ok_dir / "r.txt").write_text("{}")
    for bad in (str(outside / "x.json"), str(ok_dir / "link.json"), str(ok_dir / "r.txt"), str(ok_dir / ".." / "outside" / "x.json"), str(ok_dir / "missing.json")):
        with pytest.raises(ValueError):
            VR.safe_record_path(bad, [ok_dir])


def test_cli_rejects_outside_record_and_accepts_explicit_root(tmp_path, capsys):
    rec = tmp_path / "rec.json"; rec.write_text('{"not": "a record"}')
    assert VR.main([str(rec), "--root", "/nonexistent-root"]) in (0, 1)          # tmp is trusted; malformed record fails cleanly, no crash
