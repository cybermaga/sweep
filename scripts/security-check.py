#!/usr/bin/env python3
"""SWEEP security self-check (Most Secure Build track). Exit code 0 only if every check passes.

Starts an isolated console (SWEEP_NO_ML=1, own data dir, free port) unless --url is given, then checks:
 1. security headers (CSP with exact importmap hash, X-Frame-Options, Referrer-Policy, Permissions-Policy, nosniff) on
    HTML, API JSON and static files, plus the receiver's headers via its handler class;
 2. path traversal is refused (raw, encoded, addon prefix, manifest names);
 3. request-size limits (413) and loopback-only mutations;
 4. SQL in app/store.py: every query is a constant string, values only as {name:Type} parameters (AST scan);
 5. package.json / package-lock.json: only the allow-listed direct dependencies, no install scripts.
"""
from __future__ import annotations

import argparse
import ast
import http.client
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app import security as SEC  # noqa: E402

ALLOWED_DEPS = {"jsqr", "qrcode-generator", "three"}
ALLOWED_DEV = {"puppeteer-core"}
SQL_METHODS = {"query", "query_rows", "execute"}
PARAM_RE = re.compile(r"\{([A-Za-z_]\w*):([A-Za-z0-9_(), ']+)\}")


def req(host, port, method, path, body=None, headers=None):
    c = http.client.HTTPConnection(host, port, timeout=20)
    c.request(method, path, body=body, headers=headers or {})
    r = c.getresponse(); data = r.read(); c.close()
    return r.status, {k.lower(): v for k, v in r.getheaders()}, data


def check_headers(host, port, results):
    expect_csp = SEC.csp(ROOT / "web/atlas/index.html")
    for path in ("/", "/api/health", "/atlas/app.js", "/phone/receive"):
        st, h, _ = req(host, port, "GET", path)
        missing = [k for k in SEC.REQUIRED if k.lower() not in h]
        ok = st == 200 and not missing and h.get("x-frame-options") == "SAMEORIGIN" and h.get("referrer-policy") == "no-referrer"
        if path == "/":
            ok = ok and h.get("content-security-policy") == expect_csp and "'unsafe-eval'" not in expect_csp and "object-src 'none'" in expect_csp
        results.append((f"headers {path}", ok, f"status {st} missing {missing}"))
    from app import receiver_server as RS                    # receiver: same header set, its own CSP (no inline script)
    rcsp = RS.SEC_HEADERS["Content-Security-Policy"]
    results.append(("receiver headers", all(k in RS.SEC_HEADERS for k in SEC.REQUIRED) and "sha256-" not in rcsp and "'unsafe-inline'" not in rcsp.split("style-src")[0],
                    rcsp[:80]))


def check_traversal(host, port, results):
    probes = ["/atlas/../app/server.py", "/atlas/..%2f..%2fapp/server.py", "/js/../../app/store.py", "/vendor/three/examples/jsm/../../../../package.json",
              "/manifests/..%2Fapp%2Fserver.json", "/js/%2e%2e/%2e%2e/data/keys/audit_ed25519.pem", "/phone/../app/server.py"]
    for p in probes:
        st, _, body = req(host, port, "GET", p)
        results.append((f"traversal {p}", st == 404 and b"import" not in body and b"PRIVATE KEY" not in body, f"status {st}"))


def check_limits(host, port, results):
    c = http.client.HTTPConnection(host, port, timeout=20)
    c.putrequest("POST", "/api/reports"); c.putheader("Content-Length", "2000000"); c.putheader("Content-Type", "application/json"); c.endheaders()
    r = c.getresponse(); r.read(); c.close()
    results.append(("413 on oversized report body", r.status == 413, f"status {r.status}"))
    st, _, _ = req(host, port, "POST", "/api/manifests/from-image", body=b'{"sample": "../../etc/passwd"}', headers={"Content-Type": "application/json"})
    results.append(("plan import refuses unknown sample", st == 422, f"status {st}"))
    svg = b'<!DOCTYPE s [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"/>'
    import base64
    st, _, _ = req(host, port, "POST", "/api/manifests/from-image", body=json.dumps({"mime": "image/svg+xml", "image_b64": base64.b64encode(svg).decode()}).encode())
    results.append(("SVG with DOCTYPE/ENTITY refused (no XML entity expansion)", st == 422, f"status {st}"))


def check_sql(results, path: Path = ROOT / "app/store.py"):
    tree = ast.parse(path.read_text())
    bad, n = [], 0
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in SQL_METHODS and node.args:
            n += 1
            a = node.args[0]
            parts = []
            if isinstance(a, ast.Constant) and isinstance(a.value, str):
                parts = [a.value]
            elif isinstance(a, ast.BinOp) and all(isinstance(x, ast.Constant) or (isinstance(x, ast.Name) and x.id == "REVOKE_REASONS") for x in ast.walk(a) if isinstance(x, (ast.Constant, ast.Name))):
                parts = [x.value for x in ast.walk(a) if isinstance(x, ast.Constant)]   # constant + module-level constant only
            elif isinstance(a, ast.Name) and a.id in ("sql", "ddl"):
                continue                                                         # primitives: callers are checked
            else:
                bad.append(f"line {node.lineno}: non-constant SQL ({ast.dump(a)[:60]})"); continue
            for t in parts:
                for m in re.finditer(r"\{[^}]*\}", t):
                    if not PARAM_RE.fullmatch(m.group(0)):
                        bad.append(f"line {node.lineno}: '{m.group(0)}' is not a typed parameter")
    src = path.read_text()
    if re.search(r'f"(SELECT|INSERT|CREATE|ALTER|DROP)|\.format\(|%\s*\(', src):
        bad.append("f-string / format() / % formatting near SQL")
    results.append((f"SQL typed parameters only ({n} call sites)", not bad, "; ".join(bad) or "ok"))


def check_packages(results):
    pkg = json.loads((ROOT / "package.json").read_text())
    deps, dev = set(pkg.get("dependencies", {})), set(pkg.get("devDependencies", {}))
    results.append(("package.json direct deps allow-listed", deps <= ALLOWED_DEPS and dev <= ALLOWED_DEV, f"deps {sorted(deps)} dev {sorted(dev)}"))
    lock = json.loads((ROOT / "package-lock.json").read_text())
    scripts = [k for k, v in lock.get("packages", {}).items() if v.get("hasInstallScript")]
    root = lock.get("packages", {}).get("", {})
    same = set(root.get("dependencies", {})) == deps and set(root.get("devDependencies", {})) == dev
    results.append(("package-lock: no install scripts, root deps match", not scripts and same, f"install scripts {scripts}"))
    runtime = [k for k, v in lock.get("packages", {}).items() if k and not v.get("dev")]
    results.append(("runtime lock = 3 vendored libs only", sorted(p.split("node_modules/")[-1] for p in runtime) == sorted(ALLOWED_DEPS), str(runtime)))


def check_no_eval(results):
    """Strict CSP has no 'unsafe-eval': no served script may build code from strings."""
    pat = re.compile(r"new\s+Function\s*\(|[^A-Za-z_.$]eval\s*\(|new_\(Function|setTimeout\(\s*['\"]")
    hits = []
    for f in sorted((ROOT / "web").rglob("*.js")):
        for m in pat.finditer(f.read_text(errors="ignore")):
            hits.append(f"{f.relative_to(ROOT)}@{m.start()}")
    results.append(("no eval / new Function in served JS (CSP without 'unsafe-eval')", not hits, ", ".join(hits[:5])))


def check_v4(host, port, results):
    """Round 11 (v4): shell-free code, narrow LAN proxy, push allow-list, signed frames, field-report input limits, wallet zone ids."""
    import ast
    bad = []
    for f in sorted(list((ROOT / "app").glob("*.py")) + list((ROOT / "scripts").glob("*.py"))):
        tree = ast.parse(f.read_text())
        for n in ast.walk(tree):
            if isinstance(n, ast.Call):
                fn = ast.unparse(n.func)
                if fn in ("os.system", "os.popen", "eval", "exec") or (fn.startswith("subprocess.") and any(k.arg == "shell" and getattr(k.value, "value", False) for k in n.keywords)):
                    bad.append(f"{f.relative_to(ROOT)}:{n.lineno} {fn}")
    results.append(("no shell=True / os.system / eval / exec in app + scripts (no shell injection)", not bad, ", ".join(bad[:5])))
    wp = (ROOT / "app/wallet_pass.py").read_text()
    results.append(("wallet .pkpass signer is pure Python (no subprocess import)", "import subprocess" not in wp and "from subprocess" not in wp, ""))
    sys.path.insert(0, str(ROOT))
    from app import receiver_server as RS
    results.append(("receiver LAN proxy: exactly 4 GET (read-only) + 1 POST allow-listed token-less paths; /api/protocol and /api/occupant-report are closed", RS.PROXY_GET == {"/api/venue-key", "/api/vapid-public-key", "/api/wallet-pass/status", "/api/wallet-pass"}
                    and RS.PROXY_POST == {"/api/push/subscribe"}, ""))
    from app import webpush as W
    evil = ["http://fcm.googleapis.com/x", "https://evil.example/fcm.googleapis.com", "https://127.0.0.1/x", "https://fcm.googleapis.com.evil.com/x", "https://user@fcm.googleapis.com/x"]
    results.append(("Web Push endpoints allow-listed (no SSRF to arbitrary hosts)", W.endpoint_allowed("https://web.push.apple.com/Q1") and not any(W.endpoint_allowed(e) for e in evil), ""))
    from app import codec
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    k = Ed25519PrivateKey.generate(); p = codec.encode_signed(0xa30b, 1, 2, [0] * 12, k)
    spoof = codec.b64u(codec.b64u_decode(p)[:13] + os.urandom(64))
    try:
        codec.decode_signed(spoof, 12, k.public_key()); rejected = False
    except codec.PacketError:
        rejected = True
    results.append(("unsigned 0x03 audio frame is rejected (Ed25519)", rejected and codec.decode_signed(p, 12, k.public_key())["revision_seq"] == 2, ""))
    st, _h, _ = req(host, port, "POST", "/api/occupant-report", json.dumps({"role": "occupant", "device_id": "x" * 65, "transcript": "Smoke in lobby"}), {"Content-Type": "application/json"})
    st2, _h, _ = req(host, port, "POST", "/api/occupant-report", json.dumps({"role": "root", "device_id": "a", "transcript": "x"}), {"Content-Type": "application/json"})
    st3, _h, _ = req(host, port, "POST", "/api/occupant-report", json.dumps({"role": "warden", "device_id": "a", "transcript": "Earth room clear"}), {"Content-Type": "application/json", "X-Sweep-Proxy": "receiver"})
    results.append(("field reports: bad device id / role rejected (422); warden via LAN proxy needs PIN (403)", st == 422 and st2 == 422 and st3 == 403, f"{st} {st2} {st3}"))
    st4, _h, _ = req(host, port, "GET", "/api/wallet-pass?zone=../../etc&demo=1")
    results.append(("wallet pass: zone id validated (422)", st4 == 422, str(st4)))
    check_v51(host, port, results)


def check_v51(host, port, results):
    """v5.1 Gates 2/3: 0x05 incident frames reject forgery and expiry; local-only incident policy has zero egress."""
    import time as _t
    from app import codec
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    k = Ed25519PrivateKey.generate(); now = int(_t.time())
    p = codec.encode_inc(0xa30b, 7, 3, now, 0, [0] * 12, k)
    forged = codec.b64u(codec.b64u_decode(p)[:20] + os.urandom(64))
    def rejects(fn):
        try:
            fn(); return False
        except codec.PacketError:
            return True
    ok = (len(p) == 112 and codec.decode_inc(p, 12, k.public_key(), now=now)["revision"] == 3
          and rejects(lambda: codec.decode_inc(forged, 12, k.public_key(), now=now))
          and rejects(lambda: codec.decode_inc(p, 12, k.public_key(), now=now + 901)))
    results.append(("0x05 incident frame: forged and expired (> 15 min) frames rejected", ok, ""))
    _, _h, body = req(host, port, "GET", "/api/health")
    h = json.loads(body)
    st, _h, _ = req(host, port, "POST", "/api/cloud/clickhouse/sync", json.dumps({"session_uuid": None}), {"Content-Type": "application/json"})
    st2, _h, _ = req(host, port, "POST", "/api/cloud/gradium/briefing", json.dumps({}), {"Content-Type": "application/json"})
    src = (ROOT / "app/audio.py").read_text()
    results.append(("LOCAL_ONLY incident policy: health says LOCAL_ONLY / 0 cloud calls; connected endpoints refuse without allow_egress (409); TTS cloud call guarded",
                    h.get("egress_policy") == "LOCAL_ONLY" and h.get("incident_cloud_calls") == 0 and st == 409 and st2 == 409
                    and "if not self.local_only and self.cloud.configured:" in src and src.count("self.cloud.synthesize(") == 1,
                    f"{h.get('egress_policy')} {h.get('incident_cloud_calls')} {st} {st2}"))


def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


def run(url: str | None = None) -> list:
    results, proc, tmp = [], None, None
    if url:
        host, port = url.replace("http://", "").split(":"); port = int(port)
    else:
        host, port, tmp = "127.0.0.1", free_port(), tempfile.mkdtemp(prefix="sweep-sec-")
        env = {**os.environ, "SWEEP_NO_ML": "1", "SWEEP_DATA": tmp, "SWEEP_CONSOLE_PORT": str(port), "PYTHONDONTWRITEBYTECODE": "1"}
        proc = subprocess.Popen([sys.executable, "-m", "app.server"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(120):
            try:
                if req(host, port, "GET", "/api/health")[0] == 200:
                    break
            except OSError:
                time.sleep(0.25)
    try:
        check_headers(host, port, results); check_traversal(host, port, results); check_limits(host, port, results)
        check_sql(results); check_packages(results); check_no_eval(results); check_v4(host, port, results)
    finally:
        if proc:
            proc.terminate(); proc.wait(10)
        if tmp:
            shutil.rmtree(tmp, ignore_errors=True)
    return results


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--url"); a = ap.parse_args()
    res = run(a.url)
    for name, ok, detail in res:
        print(f"{'PASS' if ok else 'FAIL'}  {name}" + ("" if ok else f"  · {detail}"))
    bad = sum(not ok for _, ok, _ in res)
    print(f"{len(res) - bad}/{len(res)} security checks passed")
    try:                                    # read by the console's System ▾ → Security check report (no secrets: names + pass/fail only)
        (ROOT / "artifacts").mkdir(exist_ok=True)
        (ROOT / "artifacts/security-check.json").write_text(json.dumps({"ran_at": time.strftime("%Y-%m-%d %H:%M:%S"), "passed": len(res) - bad, "total": len(res),
                                                                         "results": [{"name": n, "ok": bool(ok)} for n, ok, _ in res]}, indent=1))
    except OSError:
        pass
    sys.exit(1 if bad else 0)
