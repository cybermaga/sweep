"""SWEEP receiver: static HTTPS PWA on 0.0.0.0:8445 (GET only, no state, no API).

Usage: python -m app.receiver_server   (env SWEEP_RECEIVER_PORT=8445, SWEEP_TLS_DIR=run/tls)
"""
from __future__ import annotations

import json
import hashlib
from collections import OrderedDict
import mimetypes
import os
import re
import ssl
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app import security as SEC  # noqa: E402
from app.manifest import PRESET_IDS, RECEIVER_IDS  # noqa: E402
import threading  # noqa: E402
import time  # noqa: E402
import urllib.error  # noqa: E402
import urllib.error  # noqa: E402
from app import safehttp  # noqa: E402

CONSOLE_PORT = int(os.environ.get("SWEEP_CONSOLE_PORT", "8091"))
# Token-less legacy routes are closed on the phone proxy: /api/protocol exposed the primary route (which can reveal PERSON_INSIDE)
# and /api/occupant-report accepted reports without a field token. Phones use the token-scoped /api/field/* routes instead.
PROXY_GET = {"/api/venue-key", "/api/vapid-public-key", "/api/wallet-pass/status", "/api/wallet-pass"}
PROXY_POST = {"/api/push/subscribe"}
_RATE: dict = {}
_RATE_LOCK = threading.Lock()
_FIELD_SCOPES = OrderedDict()
_FIELD_WINDOWS = OrderedDict()


def _field_budget(key: str, *, consume: bool) -> bool:
    """Bounded window per verified invitation or failed-address bucket. Successful neighbors share no budget."""
    now = time.monotonic()
    with _RATE_LOCK:
        recent = [t for t in _FIELD_WINDOWS.get(key, []) if now - t < 60]
        if len(recent) >= 40:
            return False
        if consume:
            _FIELD_WINDOWS[key] = recent + [now]
            _FIELD_WINDOWS.move_to_end(key)
            if len(_FIELD_WINDOWS) > 4096:
                _FIELD_WINDOWS.popitem(last=False)
        return True

PORT = int(os.environ.get("SWEEP_RECEIVER_PORT", "8445"))
TLS = Path(os.environ.get("SWEEP_TLS_DIR", str(ROOT / "run/tls")))
WEB = ROOT / "web"
NM = ROOT / "node_modules"
FILES = {
    "/receive": WEB / "receiver/index.html",
    "/sw.js": WEB / "receiver/sw.js",
    "/receiver.webmanifest": WEB / "receiver/receiver.webmanifest",
    "/r/app.js": WEB / "receiver/app.js",
    "/r/v4.js": WEB / "receiver/v4.js",
    "/r/v4.css": WEB / "receiver/v4.css",
    "/r/v5.css": WEB / "receiver/v5.css",
    "/r/worklet.js": WEB / "receiver/worklet.js",
    "/r/receiver.css": WEB / "receiver/receiver.css",
    "/r/icon.svg": WEB / "receiver/icon.svg",
    "/js/sweep-core.js": WEB / "js/sweep-core.js",
    "/js/safe-dom.js": WEB / "js/safe-dom.js",                       # shared allowlist markup builder (every page)
    "/vendor/ggwave.js": WEB / "vendor/ggwave.js",
    "/vendor/jsQR.js": NM / "jsqr/dist/jsQR.js",
    "/sweep-ca.cer": TLS / "sweep-ca.cer",
    "/r/v10.js": WEB / "receiver/v10.js",
    "/r/floor.js": WEB / "receiver/floor.js",                       # additive full-floor signed snapshot (> 16 zones)
    "/r/floor.css": WEB / "receiver/floor.css",
    "/ptt": WEB / "receiver/ptt.html",                                 # Variant B: hold-to-speak field page
    "/r/ptt.js": WEB / "receiver/ptt.js",
    "/r/ptt-outbox.js": WEB / "receiver/ptt-outbox.js",
    "/r/ptt-checkin.js": WEB / "receiver/ptt-checkin.js",
    "/r/door-sign.js": WEB / "receiver/door-sign.js",
    "/r/ptt.css": WEB / "receiver/ptt.css",
    "/prep": WEB / "receiver/prep.html",                               # plan photo link (preparation mode, no incident data)
    "/r/prep.js": WEB / "receiver/prep.js",
    "/r/atlas-phone.css": WEB / "receiver/atlas-phone.css",
    "/r/rx-atlas.js": WEB / "receiver/rx-atlas.js",                     # Prepare → Receive → Situation step layer
    "/r/rx-atlas.css": WEB / "receiver/rx-atlas.css",            # shared phone skin (fonts below are OFL, bundled for offline use)
    "/r/fonts/barlow-condensed-bold.woff2": WEB / "atlas/fonts/barlow-condensed-bold.woff2",
    "/r/fonts/bebas-neue.woff2": WEB / "atlas/fonts/bebas-neue.woff2",
    "/r/fonts/archivo-black.woff2": WEB / "atlas/fonts/archivo-black.woff2",                       # context verification, offline readiness, return QR
    "/js/sweep-route.js": WEB / "js/sweep-route.js",
    "/vendor/qrcode.js": NM / "qrcode-generator/dist/qrcode.js",
    "/profiles/policy.json": ROOT / "operational_profiles/policy.json",
    **{f"/profiles/{_p}.json": ROOT / "operational_profiles" / f"{_p}.json" for _p in RECEIVER_IDS},
}
SEC_HEADERS = SEC.headers(SEC.csp(WEB / "receiver/index.html"))
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("application/pkix-cert", ".cer")


class Handler(BaseHTTPRequestHandler):
    server_version = "SweepReceiver/1"

    def log_message(self, fmt, *args):
        if args and str(args[1]).startswith(("4", "5")):
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

    def _send(self, status, body: bytes, ctype: str, cache: str = "no-cache"):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        for k, v in SEC_HEADERS.items():
            self.send_header(k, v)
        if self.path.split("?")[0] == "/sw.js":
            self.send_header("Service-Worker-Allowed", "/")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        p = self.path.split("?")[0]
        if p in ("/", "/receive/"):              # /receive/ -> /receive (relative asset paths need the canonical URL)
            self.send_response(302)
            self.send_header("Location", "/receive")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if p in self.FIELD_GET:
            return self._proxy_field("GET", p)
        if p in PROXY_GET:
            return self._proxy("GET", self.path)
        if p == "/manifests/index.json":
            return self._send(200, json.dumps({"presets": RECEIVER_IDS}).encode(), "application/json")
        m = re.fullmatch(r"/manifests/([a-z0-9-]+)\.json", p)
        path = (ROOT / "manifests" / f"{m.group(1)}.json") if m and m.group(1) in RECEIVER_IDS else FILES.get(p)
        if path is None or not path.is_file():
            return self._send(404, b'{"error":"not found"}', "application/json")
        ctype = "text/html; charset=utf-8" if path.suffix == ".html" else (mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        self._send(200, path.read_bytes(), ctype)

    def _client_ip(self) -> str:
        ip = self.client_address[0]
        cf = (self.headers.get("CF-Connecting-IP") or "").strip()
        return f"cf:{cf[:64]}" if ip in ("127.0.0.1", "::1") and cf else ip

    # ---------------- narrow LAN -> loopback console proxy (phones on the building Wi-Fi)
    def _proxy(self, method: str, path: str):
        ip = self._client_ip()
        t = time.time()
        with _RATE_LOCK:
            xs = [x for x in _RATE.get(ip, []) if t - x < 60]
            if len(xs) >= 30:
                return self._send(429, b'{"error":"rate limit"}', "application/json")
            xs.append(t); _RATE[ip] = xs
        n = int(self.headers.get("Content-Length") or 0)
        if n > 4096:
            return self._send(413, b'{"error":"request too large"}', "application/json")
        data = self.rfile.read(n) if n else None
        try:
            with safehttp.fetch(method, f"http://127.0.0.1:{CONSOLE_PORT}{path}", data=data, timeout=60,
                                headers={"Content-Type": "application/json", "X-Sweep-Proxy": "receiver"}) as r:
                return self._send(r.status, r.read(), "application/json")
        except urllib.error.HTTPError as e:
            return self._send(e.code, e.read(), "application/json")
        except OSError:
            return self._send(503, b'{"error":"building console unreachable: use the acoustic chirp"}', "application/json")

    # ---------------- Variant B: explicitly allowlisted paths for the field phone (documented allowlist change). PROXY_GET / PROXY_POST are untouched.
    #   POST /api/field/upload   token-scoped, body <= 1.6 MB (audio/wav or {"text"}), forwarded to the loopback console which re-validates everything
    #   GET  /api/field/approved token-scoped, returns only coordinator-approved sanitized state
    # Nothing else under /api/ is reachable from the LAN; the console refuses coordinator routes that arrive with X-Sweep-Proxy.
    FIELD_GET = {"/api/field/approved", "/api/plan/phone-status"}
    FIELD_POST = {"/api/field/guidance", "/api/field/checkins", "/api/field/door-sign", "/api/field/upload", "/api/field/visitor-join", "/api/plan/phone-upload",
                  "/api/field/mine", "/api/field/answer", "/api/field/readback-audio", "/api/field/photo"}
    # Atlas addendum: the "Photograph this plan" link adds exactly two more token-scoped paths (photo upload ≤ 25 MB, link status).
    # They carry a plan photo to the Mac in preparation mode; no incident data is readable through them.

    def _proxy_field(self, method: str, path: str):
        ip = self._client_ip()
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return self._send(400, b'{"error":"invalid content length"}', "application/json")
        if not 0 <= n <= (25_000_000 if path == "/api/plan/phone-upload" else 1_600_000):
            return self._send(413, b'{"error":"request too large"}', "application/json")
        if path == "/api/field/photo" and not 2_000 <= n <= 620_000:
            return self._send(413, b'{"error":"invalid room photo size"}', "application/json")
        if path == "/api/field/door-sign" and not 0 < n <= 1_200_000:
            return self._send(413, b'{"error":"invalid door-sign photo size"}', "application/json")
        joining = path == "/api/field/visitor-join"
        if joining and n > 1024:
            return self._send(413, b'{"error":"visitor request too large"}', "application/json")
        if joining:
            if not _field_budget("invalid-join:" + ip, consume=False):
                return self._send(429, b'{"error":"rate limit"}', "application/json")
        elif path.startswith("/api/field/"):
            token = self.headers.get("X-Field-Token") or ""
            digest = hashlib.sha256(token.encode()).digest()
            with _RATE_LOCK:
                scope = _FIELD_SCOPES.get(digest)
            if scope is None:
                if not _field_budget("invalid:" + ip, consume=False):
                    return self._send(429, b'{"error":"rate limit"}', "application/json")
                if not token or len(token) > 80:
                    _field_budget("invalid:" + ip, consume=True)
                    return self._send(401, b'{"error":"field token required"}', "application/json")
                try:
                    with safehttp.fetch("GET", f"http://127.0.0.1:{CONSOLE_PORT}/api/field/admission", headers={"X-Field-Token": token}, timeout=5) as result:
                        scope = result.json()["scope"]
                except urllib.error.HTTPError as e:
                    if e.code in (401, 403):
                        _field_budget("invalid:" + ip, consume=True)
                    return self._send(e.code, e.read(), "application/json", cache="no-store")
                except OSError:
                    return self._send(503, b'{"error":"coordinator unreachable"}', "application/json")
                with _RATE_LOCK:
                    _FIELD_SCOPES[digest] = scope
                    if len(_FIELD_SCOPES) > 4096:
                        _FIELD_SCOPES.popitem(last=False)
            # Upload has independent ordinary/SOS quotas in Inbox.submit and rechecks the token.
            if path != "/api/field/upload" and not _field_budget(("readback:" if path == "/api/field/mine" else "field:") + scope, consume=True):
                return self._send(429, b'{"error":"rate limit"}', "application/json")
        elif not _field_budget("plan:" + ip, consume=True):
            return self._send(429, b'{"error":"rate limit"}', "application/json")
        data = self.rfile.read(n) if n else None
        hdrs = {"X-Sweep-Proxy": "receiver", "Content-Type": self.headers.get("Content-Type", "application/octet-stream")}
        for h in ("X-Field-Token", "X-Idem-Key", "X-Field-Observed-Ms", "X-Plan-Token", "X-Filename", "X-Field-Room-Slot", "X-Field-Room-Source", "X-Field-Lang", "X-Report-Id"):
            if self.headers.get(h):
                hdrs[h] = self.headers[h][:120]
        try:
            with safehttp.fetch(method, f"http://127.0.0.1:{CONSOLE_PORT}{path}", data=data, headers=hdrs,
                                timeout=240 if path == "/api/plan/phone-upload" else 60) as r:
                return self._send(r.status, r.read(), "application/json", cache="no-store")
        except urllib.error.HTTPError as e:
            if joining and e.code in (400, 401, 403, 422):
                _field_budget("invalid-join:" + ip, consume=True)
            elif path.startswith("/api/field/") and e.code in (401, 403):
                with _RATE_LOCK:
                    _FIELD_SCOPES.pop(digest, None)
            return self._send(e.code, e.read(), "application/json", cache="no-store")
        except OSError:
            return self._send(503, b'{"error":"coordinator computer unreachable: NOT SENT"}', "application/json", cache="no-store")

    def do_POST(self):
        p = self.path.split("?")[0]
        if p in self.FIELD_POST:
            return self._proxy_field("POST", p)
        if p in PROXY_POST:
            return self._proxy("POST", p)
        self._send(405, b'{"error":"receiver is read-only"}', "application/json")


def main():
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(str(TLS / "server.pem"), str(TLS / "server.key"))
    class TLSServer(ThreadingHTTPServer):
        """TLS handshake runs in the per-connection worker thread, so an idle pre-connect
        (Safari / Chrome speculative socket) can never block accept() for everyone else."""
        daemon_threads = True
        request_queue_size = 256

        def finish_request(self, request, client_address):
            request.settimeout(15)
            try:
                tls = ctx.wrap_socket(request, server_side=True)
            except (ssl.SSLError, OSError):
                return
            try:
                super().finish_request(tls, client_address)
            finally:
                try:
                    tls.close()
                except OSError:
                    pass

    srv = TLSServer(("0.0.0.0", PORT), Handler)
    print(f"SWEEP receiver on https://0.0.0.0:{PORT}/receive", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
