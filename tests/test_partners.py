"""Round 9: partner features — chDB analytics, signed audit, ALL CLEAR interlock, plan import, clouds, security."""
import importlib.util
import json
import uuid
from pathlib import Path

import pytest

from conftest import ROOT, axes, make_manifest, preset, report

FULL = "B2 east and west restrooms checked. Both empty… Correction: east only. West was locked."


@pytest.fixture
def signer(qa_dir):
    from app.audit import Signer
    return Signer(qa_dir / "keys")


def campus(svc):
    return svc.create_session({"preset": "campus-12"})["session_uuid"]


def test_analytics_counts_revocations_and_unsafe(svc):
    from app import service as SV
    u = campus(svc)
    assert report(svc, u, FULL)["outcome"] == "ACCEPTED"
    assert report(svc, u, "Which restroom? Not sure.")["outcome"] in ("NO_CHANGE", "NEEDS_REVIEW")
    a = SV.analytics(svc, u)
    assert a["accepted_reports"] == 1 and a["revocations_caught"] == 1 and a["false_clears_prevented"] == 1
    assert a["rejected_total"] == 1 and a["coverage_pct"] == round(100 * 2 / 12, 1) and a["verified_clear_pct"] == round(100 / 12, 1)
    assert a["locked"] == [{"slot": 7, "name": "West Restrooms", "status": "LOCKED"}]
    assert a["timeline"][0]["transcript"] == FULL


def test_unsafe_needs_review_is_counted(svc):
    from app import service as SV
    u = svc.create_session({"manifest": make_manifest(6, floors=("F1", "F2"), names=["East Washrooms"] * 2 + [f"Room {i} Vault" for i in range(4)])})["session_uuid"]
    r = report(svc, u, "East washrooms checked.")
    assert r["outcome"] == "NEEDS_REVIEW"
    assert SV.analytics(svc, u)["rejected_unsafe"] == 1


def test_signoff_warning_409_then_certified_200(svc, signer):
    from app import service as SV
    from app.audit import verify
    m = make_manifest(6)
    u = svc.create_session({"manifest": m})["session_uuid"]
    code, doc = SV.signoff(svc, signer, u)
    assert code == 409 and doc["decision"] == "INCOMPLETE_SWEEP_WARNING" and doc["no_report"] == 6 and doc["next_optimal"] is not None
    assert doc["default_action"] == "KEEP_SWEEP_OPEN"
    for i in range(3):
        assert report(svc, u, f"Room {i} vault checked, empty.")["outcome"] == "ACCEPTED"
    assert report(svc, u, "Room 3 vault locked.")["outcome"] == "ACCEPTED"
    code, doc = SV.signoff(svc, signer, u)
    assert code == 409 and doc["locked"] == [{"slot": 3, "name": "Room 3 Vault", "status": "LOCKED"}] and doc["no_report"] == 2
    for t in ("Room 3 vault now unlocked.", "Room 3 vault checked, empty.", "Room 4 vault checked, empty.", "Room 5 vault checked, empty."):
        assert report(svc, u, t)["outcome"] == "ACCEPTED", t
    assert all(axes(svc, u, i)[0] == "REPORTED_CLEAR" for i in range(6)), [axes(svc, u, i) for i in range(6)]
    code, doc = SV.signoff(svc, signer, u)
    assert code == 200 and doc["decision"] == "CLEARANCE_CERTIFIED"
    cert = doc["certificate"]
    assert cert["type"] == "SIGNED_CLEARANCE_CERTIFICATE" and verify(cert) and cert["snapshot"]["crc_verified"]
    assert len(cert["quote_chain"]) == 8 and cert["chain_sha256"] == cert["quote_chain"][-1]["chain_sha256"]
    counts = svc.store.signoff_counts(u)
    assert int(counts["blocked"]) == 2 and int(counts["certified"]) == 1


def test_audit_signature_detects_tampering(svc, signer):
    from app import service as SV
    from app.audit import verify
    u = campus(svc)
    report(svc, u, FULL)
    doc = SV.audit_document(svc, signer, u)
    assert verify(doc) and doc["manifest_sha256"] == svc.sessions[u].sha and len(doc["snapshot"]["payload"]) == 44
    assert any(c["reason"] == "REVOKED_LOCKED" and c["quote"] for e in doc["quote_chain"] for c in e["changes"])
    doc["quote_chain"][0]["transcript"] = "edited later"
    assert not verify(doc)


def test_briefing_names_next_zone(svc):
    u = campus(svc)
    r = report(svc, u, FULL)
    assert r["summary_text"].endswith("Sweep Archive next."), r["summary_text"]


def test_sample_floorplan_to_offline_session(svc):
    from app import floorplan as FP
    man, src = FP.from_request({"sample": "clinic-8"})
    assert src.startswith("sample SVG") and man["site_id"] == "clinic-8" and len(man["zones"]) == 8
    u = svc.create_session({"manifest": man})["session_uuid"]
    assert report(svc, u, "East restroom and west restroom checked, both empty.")["outcome"] == "ACCEPTED"


@pytest.mark.parametrize("svg", [b'<!DOCTYPE s [<!ENTITY x "y">]><svg/>', b"<svg><rect/></svg>", b"not xml"])
def test_floorplan_rejects_bad_svg(svg):
    from app import floorplan as FP
    with pytest.raises(FP.PlanError):
        FP.svg_to_manifest(svg)


def test_raster_without_gemini_key_is_honest(monkeypatch):
    from app import floorplan as FP
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with pytest.raises(FP.PlanError, match="GEMINI_API_KEY"):
        FP.from_request({"mime": "image/png", "image_b64": "iVBORw0KGgo="})


def test_clouds_off_without_keys_send_nothing():
    from app.clickhouse_cloud import ClickHouseCloud
    from app.gradium_cloud import GradiumCloud
    ch, gr = ClickHouseCloud({}), GradiumCloud({})
    assert ch.status()["mode"] == "Local Embedded chDB Mode (100% Offline)" and ch.sync([{"seq": 1}], "u")["synced"] == 0
    assert gr.synthesize("hello") is None and gr.status()["state"] == "off"


def test_gradium_falls_back_on_unreachable_endpoint():
    from app.gradium_cloud import GradiumCloud
    g = GradiumCloud({"GRADIUM_API_KEY": "gd_test", "GRADIUM_BASE_URL": "http://127.0.0.1:9"})
    assert g.synthesize("Sweep Archive next.") is None and g.fallbacks == 1 and g.status()["state"] == "degraded"


def test_clickhouse_cloud_posts_constant_sql_jsoneachrow():
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer
    from app.clickhouse_cloud import ClickHouseCloud
    seen = []

    class H(BaseHTTPRequestHandler):
        def do_POST(self):
            n = int(self.headers.get("Content-Length") or 0)
            seen.append((self.path, self.rfile.read(n), self.headers.get("Authorization")))
            self.send_response(200); self.send_header("Content-Length", "0"); self.end_headers()

        def log_message(self, *a):
            pass
    srv = HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    ch = ClickHouseCloud({"CLICKHOUSE_HOST": "127.0.0.1", "CLICKHOUSE_PORT": str(srv.server_port), "CLICKHOUSE_SCHEME": "http", "CLICKHOUSE_PASSWORD": "pw"})
    row = {"seq": 1, "report_id": "r", "created_at": "t", "source": "demo", "engine": "qwen", "transcript": "x'); DROP TABLE y; --", "result_json": "{}"}
    assert ch.sync([row], "u")["synced"] == 1
    srv.shutdown()
    assert "CREATE+TABLE" in seen[0][0] and "INSERT+INTO+sweep_events+FORMAT+JSONEachRow" in seen[1][0]
    assert json.loads(seen[1][1])["transcript"] == row["transcript"] and seen[1][2].startswith("Basic ")


def _sec():
    spec = importlib.util.spec_from_file_location("seccheck", ROOT / "scripts/security-check.py")
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m


def test_security_check_all_pass():
    res = _sec().run()
    bad = [(n, d) for n, ok, d in res if not ok]
    assert not bad and len(res) >= 19, bad


def test_sql_scanner_catches_concatenation(qa_dir):
    bad = qa_dir / "store_bad.py"
    bad.write_text('def f(self, u):\n    return self.query_rows(f"SELECT * FROM events WHERE session_uuid = \'{u}\'")\n'
                   'def g(self, u):\n    return self.execute("SELECT {u} FROM t")\n')
    res = []
    _sec().check_sql(res, bad)
    assert res and not res[0][1] and "non-constant SQL" in res[0][2] and "not a typed parameter" in res[0][2]


def test_csp_hash_matches_importmap():
    import base64, hashlib, re
    from app import security as SEC
    html = (ROOT / "web/console/index.html").read_bytes()
    body = re.search(rb'<script type="importmap">(.*?)</script>', html, re.S).group(1)
    h = "'sha256-" + base64.b64encode(hashlib.sha256(body).digest()).decode() + "'"
    assert h in SEC.csp(ROOT / "web/console/index.html") and len(re.findall(rb"<script(?![^>]*\bsrc=)", html)) == 1
