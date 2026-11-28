"""Aikido evidence: honest pending state, PDF report pick-up with SHA-256, API receipt from a real response shape, and the
local-only / active-incident gate (no request leaves the Mac)."""
import base64
import hashlib
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from app import aikido_cloud as A
from app import envfile
from app.floorplan import EgressBlocked

ISSUES = [{"id": 1, "severity": "high", "status": "open", "type": "sast", "rule": "XSS", "affected_file": "web/x.js", "start_line": 3, "code_repo_name": "sweep"},
          {"id": 2, "severity": "low", "status": "open", "type": "open_source", "rule": "CVE", "affected_file": "package-lock.json", "code_repo_name": "sweep"}]


class Stub(BaseHTTPRequestHandler):
    seen = []
    def _send(self, obj, code=200):
        b = json.dumps(obj).encode(); self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_POST(self):  # noqa: N802
        n = int(self.headers.get("Content-Length", 0)); body = json.loads(self.rfile.read(n))
        type(self).seen.append(("POST", self.path, self.headers.get("Authorization"), body))
        self._send({"access_token": "tok", "expires_in": 3600, "token_type": "bearer"})
    def do_GET(self):  # noqa: N802
        type(self).seen.append(("GET", self.path, self.headers.get("Authorization"), None))
        if self.path.startswith("/repositories/code"):
            return self._send([{"id": 7, "name": "sweep", "provider": "github", "last_scanned_at": 1764331200}])
        return self._send(ISSUES)
    def log_message(self, *a):
        pass


@pytest.fixture(autouse=True)
def isolated_root(tmp_path_factory, monkeypatch):
    monkeypatch.setattr(A, "ROOT", tmp_path_factory.mktemp("root"))     # the repository's own receipt must not leak into these tests


@pytest.fixture
def stub(monkeypatch):
    srv = HTTPServer(("127.0.0.1", 0), Stub); threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_port}"
    monkeypatch.setattr(A, "TOKEN_URL", base + "/oauth/token"); monkeypatch.setattr(A, "API_BASE", base)
    Stub.seen = []
    yield
    srv.shutdown()


def test_pending_without_report_or_receipt(tmp_path):
    st = A.AikidoCloud({}, evidence_dir=tmp_path, downloads=tmp_path).status()
    assert st["state"] == "pending" and "no Aikido report" in st["detail"] and "open_issues" not in st


def test_pdf_report_is_picked_up_with_sha256_only_if_it_names_aikido(tmp_path):
    dl = tmp_path / "dl"; dl.mkdir()
    (dl / "aikido-report.pdf").write_bytes(b"%PDF-1.7 unrelated")
    assert A.AikidoCloud({}, evidence_dir=tmp_path, downloads=dl).status()["state"] == "pending"
    data = b"%PDF-1.7 ... Aikido Security report ..."
    (dl / "sweep-aikido-export.pdf").write_bytes(data)
    (dl / "aikido-report.pdf").unlink()
    st = A.AikidoCloud({}, evidence_dir=tmp_path, downloads=dl).status()
    assert st["state"] == "report" and st["report"]["sha256"] == hashlib.sha256(data).hexdigest()
    (dl / "fake-aikido.pdf").write_bytes(b"not a pdf aikido")
    assert A.AikidoCloud({}, evidence_dir=tmp_path, downloads=dl).status()["report"]["file"] == "sweep-aikido-export.pdf"


def test_gate_blocks_every_call_in_local_only_and_during_incidents(tmp_path, stub):
    c = A.AikidoCloud({"AIKIDO_CLIENT_ID": "id", "AIKIDO_CLIENT_SECRET": "sec"}, evidence_dir=tmp_path, downloads=tmp_path)
    with pytest.raises(EgressBlocked):
        c.fetch(incident_active=False)                                  # LOCAL_ONLY default without explicit egress
    with pytest.raises(EgressBlocked):
        c.fetch(incident_active=True, allow_egress=True)                # an active incident always blocks
    with pytest.raises(EgressBlocked):
        A.AikidoCloud({}, evidence_dir=tmp_path).fetch(incident_active=False, allow_egress=True)
    assert Stub.seen == [] and c.calls == 0 and c.incident_cloud_calls == 0


def test_fetch_writes_a_verifiable_receipt(tmp_path, stub):
    c = A.AikidoCloud({"AIKIDO_CLIENT_ID": "id", "AIKIDO_CLIENT_SECRET": "sec"}, evidence_dir=tmp_path, downloads=tmp_path)
    rec = c.fetch(incident_active=False, allow_egress=True)
    post = Stub.seen[0]
    assert post[0] == "POST" and post[2] == "Basic " + base64.b64encode(b"id:sec").decode() and post[3] == {"grant_type": "client_credentials"}
    assert all(s[2] == "Bearer tok" for s in Stub.seen[1:])
    assert any("filter_code_repo_id=7" in s[1] and "filter_status=open" in s[1] for s in Stub.seen)
    assert rec["open_issues"] == 2 and rec["by_severity"] == {"critical": 0, "high": 1, "medium": 0, "low": 1}
    st = A.AikidoCloud({}, evidence_dir=tmp_path, downloads=tmp_path).status()
    assert st["state"] == "verified" and st["open_issues"] == 2 and "1 high" in st["detail"]
    assert "sec" not in (tmp_path / "aikido-scan.json").read_text()


def test_tampered_receipt_is_not_trusted(tmp_path):
    (tmp_path / "aikido-scan.json").write_text(json.dumps({"source": "aikido-public-api", "fetched_at": "x", "repo": {"name": "sweep"},
                                                            "open_issues": 0, "by_severity": {"critical": 0, "high": 3, "medium": 0, "low": 0}, "response_sha256": "x"}))
    assert A.AikidoCloud({}, evidence_dir=tmp_path, downloads=tmp_path).status()["state"] == "pending"


def test_envfile_loads_without_overriding_and_ignores_junk(tmp_path):
    f = tmp_path / ".env"
    f.write_text('# c\nGEMINI_API_KEY="abc"\nexport GEMINI_MODEL=gemini-3-flash-preview # note\nlower=x\nPATH=/evil\nBAD LINE\n')
    env = {"PATH": "/usr/bin"}
    assert envfile.load(f, env) == ["GEMINI_API_KEY", "GEMINI_MODEL"]
    assert env == {"PATH": "/usr/bin", "GEMINI_API_KEY": "abc", "GEMINI_MODEL": "gemini-3-flash-preview"}
    assert envfile.load(tmp_path / "missing", env) == []


def test_scan_receipt_before_after_drives_the_status(tmp_path, monkeypatch):
    groups = [{"id": i, "name": f"g{i}", "type": "sast", "priority": 10, "sub_issues": 2} for i in range(7)]
    rec = {"provider": "Aikido Security", "repo_id": 3951371, "repository": "cybermaga/sweep",
           "scans": [{"phase": "before_remediation", "scanned_at_unix": 1, "grouped_issues_count": 7, "groups": groups}],
           "remediation": {"commit": "1eb6d1e6b301a2dffb98d731d0013aaf4af221fc"}}
    (tmp_path / "artifacts").mkdir()
    f = tmp_path / "artifacts" / "aikido-scan.json"
    monkeypatch.setattr(A, "ROOT", tmp_path)
    f.write_text(json.dumps(rec))
    st = A.AikidoCloud({}, evidence_dir=tmp_path, downloads=tmp_path).status()
    assert st["state"] == "remediated" and st["before"] == {"groups": 7, "findings": 14} and "awaiting Aikido re-scan" in st["detail"]
    rec["scans"].append({"phase": "after_remediation", "scanned_at_unix": 2, "grouped_issues_count": 0, "groups": []})
    f.write_text(json.dumps(rec))
    st = A.AikidoCloud({}, evidence_dir=tmp_path, downloads=tmp_path).status()
    assert st["state"] == "verified" and st["open_issues"] == 0
    rec["scans"][1]["grouped_issues_count"] = 3                         # count must match the listed groups
    f.write_text(json.dumps(rec))
    assert A.AikidoCloud({}, evidence_dir=tmp_path, downloads=tmp_path).status()["state"] == "pending"


def test_file_boundaries_reject_traversal_symlink_escape_wrong_type_and_garbage(tmp_path):
    ev, dl, outside = tmp_path / "ev", tmp_path / "dl", tmp_path / "outside"
    for d in (ev, dl, outside):
        d.mkdir()
    (outside / "secret-aikido.pdf").write_bytes(b"%PDF-1.7 Aikido secret")
    (dl / "link-aikido.pdf").symlink_to(outside / "secret-aikido.pdf")          # symlink escape
    (dl / "notes-aikido.txt").write_text("Aikido")                                # wrong extension
    assert A.find_report(ev, dl) is None
    assert A._trusted_file(dl / ".." / "outside" / "secret-aikido.pdf", [dl], ".pdf", 10**6) is None   # traversal
    (dl / "big-aikido.pdf").write_bytes(b"%PDF-" + b"0" * 100)
    assert A._trusted_file(dl / "big-aikido.pdf", [dl], ".pdf", 10) is None                             # size cap
    (ev / "aikido-scan.json").write_text("{not json")
    assert A.AikidoCloud({}, evidence_dir=ev, downloads=dl).receipt() is None                           # malformed fails cleanly
