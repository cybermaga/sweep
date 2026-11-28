"""Single outbound HTTP path: scheme/host/port validation, loopback-only plain HTTP, allowlists, no redirects (Aikido B310)."""
import threading
import urllib.error
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

from app import safehttp as H

ROOT = Path(__file__).resolve().parent.parent


@pytest.mark.parametrize("url,hosts", [
    ("file:///etc/passwd", None), ("ftp://example.com/x", None), ("gopher://x", None),
    ("http://example.com/x", None),                        # plain http only to this Mac
    ("https://user:pw@example.com/", None),                # no credentials in URLs
    ("https://evil.example/x", ["generativelanguage.googleapis.com"]),
    ("https://googleapis.com.evil.example/", [".googleapis.com"]),
    ("https://10.0.0.5/x", ["10.0.0.5"]),                  # allowlisted external service must not be a private address
    ("https://example.com:99999/", None),
])
def test_unsafe_urls_are_refused_before_any_connection(url, hosts):
    with pytest.raises(H.UnsafeUrl):
        H.check_url(url, hosts)


def test_allowlist_suffix_and_loopback_http():
    assert H.check_url("https://fcm.googleapis.com/fcm/send/x", [".googleapis.com"])[1] == "fcm.googleapis.com"
    assert H.check_url("http://127.0.0.1:8092/health")[:3] == ("http", "127.0.0.1", 8092)


class Stub(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        if self.path == "/redirect":
            self.send_response(302); self.send_header("Location", "http://127.0.0.1:1/elsewhere"); self.send_header("Content-Length", "0"); self.end_headers(); return
        body = b'{"ok": true}' if self.path == "/ok" else b"big" * 100
        self.send_response(200 if self.path != "/missing" else 404); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a):
        pass


def test_redirects_are_errors_and_status_and_size_are_enforced():
    srv = HTTPServer(("127.0.0.1", 0), Stub); threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_port}"
    try:
        assert H.fetch("GET", base + "/ok").json() == {"ok": True}
        with pytest.raises(urllib.error.HTTPError) as e:
            H.fetch("GET", base + "/redirect")
        assert e.value.code == 302
        with pytest.raises(urllib.error.HTTPError) as e:
            H.fetch("GET", base + "/missing")
        assert e.value.code == 404
        with pytest.raises(OSError):
            H.fetch("GET", base + "/big", max_bytes=10)
    finally:
        srv.shutdown()


def test_no_module_calls_urlopen_or_uses_assert_or_stdlib_xml():
    import re
    for f in list((ROOT / "app").glob("*.py")) + list((ROOT / "eval").glob("*.py")):
        src = f.read_text()
        assert "urlopen(" not in src and "build_opener(" not in src, f
        assert not re.search(r"^\s*assert\b", src, re.M), f
        assert "import xml.etree" not in src, f
