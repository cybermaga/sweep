import json
import shutil
import sys
import uuid
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
QA = ROOT / "run" / "qa" / "pytest"


@pytest.fixture
def qa_dir(request):
    d = QA / f"{request.node.name}-{uuid.uuid4().hex[:6]}"
    d.mkdir(parents=True, exist_ok=True)
    yield d
    shutil.rmtree(d, ignore_errors=True)


@pytest.fixture
def svc(qa_dir):
    from app.service import Service
    from app.store import Store
    st = Store(str(qa_dir / "chdb"))
    s = Service(st)
    yield s
    st.close()


def preset(name):
    from app.manifest import load_preset
    return load_preset(name)


def make_manifest(n, floors=("F1",), names=None):
    zones = []
    for i in range(n):
        zones.append({"slot": i, "id": f"z{i}", "floor": floors[i % len(floors)],
                      "name": (names[i] if names else f"Room {i} Vault"), "aliases": [], "rect": [i * 2, 0, 2, 2]})
    return {"schema_version": 1, "site_id": "test-site", "name": "Test Site",
            "floors": [{"id": f, "name": f"Floor {f}", "level": -k} for k, f in enumerate(floors)], "zones": zones}


def report(svc, sess, text, engine="rules", rid=None):
    return svc.submit_report({"session_uuid": sess, "report_id": rid or str(uuid.uuid4()), "source": "typed",
                              "engine": engine, "transcript": text})


def axes(svc, sess, slot):
    s = svc.sessions[sess].state[slot]
    return s["inspection_status"], s["door_access"]
