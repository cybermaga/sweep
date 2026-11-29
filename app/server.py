"""SWEEP console: loopback HTTP server (API + console UI). stdlib only.

Usage: python -m app.server   (env SWEEP_CONSOLE_PORT=8091, SWEEP_DATA=<dir>, SWEEP_NO_ML=1 for tests)
"""
from __future__ import annotations

import json
import mimetypes
import os
import re
import threading
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app import envfile  # noqa: E402
envfile.load(ROOT / ".env")                         # local keys (never committed); the real environment wins

from app import floorplan as FP  # noqa: E402
from app import safehttp  # noqa: E402
from app import security as SEC  # noqa: E402
from app import service as SV  # noqa: E402
from app.audit import Signer  # noqa: E402
from app.clickhouse_cloud import ClickHouseCloud  # noqa: E402
from app import f13_cloud as F13C  # noqa: E402
from app.aikido_cloud import AikidoCloud  # noqa: E402
from app import gemini_drill as GDRILL  # noqa: E402
from app import guidance as GUIDE  # noqa: E402
from app import distil_status as DISTIL  # noqa: E402
from app import landmarks as LANDMARKS  # noqa: E402
from app import manifest as MF  # noqa: E402
from app.gradium_cloud import GradiumCloud  # noqa: E402
from app.service import ApiError, Service  # noqa: E402
from app.store import Store  # noqa: E402

PORT = int(os.environ.get("SWEEP_CONSOLE_PORT", "8091"))
DATA = Path(os.environ.get("SWEEP_DATA", str(ROOT / "data")))
NO_ML = os.environ.get("SWEEP_NO_ML") == "1"
WEB = ROOT / "web"
NM = ROOT / "node_modules"

STATIC = {
    "/vendor/three.module.js": NM / "three/build/three.module.js",
    "/vendor/three.core.js": NM / "three/build/three.core.js",
    "/vendor/qrcode.mjs": NM / "qrcode-generator/dist/qrcode.mjs",
    "/vendor/jsQR.js": NM / "jsqr/dist/jsQR.js",
    "/vendor/ggwave.js": WEB / "vendor/ggwave.js",
}
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("application/manifest+json", ".webmanifest")

DATA.mkdir(parents=True, exist_ok=True)
STORE = Store(str(DATA / "chdb"))
TTS = WHISPER = None
QWEN = None
if not NO_ML:
    from app import qwen as qwen_mod
    from app.audio import TTSWorker, WhisperWorker, RehearsalWhisper
    TTS = TTSWorker(DATA / "tts")
    share_local_asr = PORT != 8091 and os.environ.get("SWEEP_REHEARSAL_WHISPER") == "1"
    WHISPER = RehearsalWhisper() if share_local_asr else WhisperWorker()
    QWEN = qwen_mod
SERVICE = Service(STORE, qwen_extract=(QWEN.extract if QWEN else None), tts=TTS, transcribe_wav=WHISPER.transcribe_wav if WHISPER else None)
SIGNER = Signer(DATA / "keys")
from app import plan_import as PI  # noqa: E402
PLANS = PI.Drafts(DATA)
LANDMARKS.configure(DATA, PLANS.geometry)
from app import demo as DEMOM  # noqa: E402
DEMO = DEMOM.Demo(SERVICE, SIGNER, DATA, TTS, transfer=lambda u, op: __import__("app.transfer", fromlist=["build"]).build(SERVICE, SIGNER, u, op))
if os.environ.get("SWEEP_VISION_WARMUP", "1") == "1":
    PLANS.warmup()
from app import transfer as TR  # noqa: E402
SERVICE.signer = SIGNER
from app import field as FIELD  # noqa: E402
from app.webpush import WebPush  # noqa: E402
PUSH = WebPush(DATA)
CH_CLOUD = ClickHouseCloud()
_MODEL_LABEL = {"t": 0.0, "v": None}


def model_label() -> str | None:
    """The local language model's real file name (e.g. Qwen3.5-4B-Q4_K_M), cached for a minute; shown to the speaker as-is."""
    if time.time() - _MODEL_LABEL["t"] > 60:
        try:
            d = QWEN.health()[1] if QWEN else ""
        except Exception:  # noqa: BLE001
            d = ""
        _MODEL_LABEL.update(t=time.time(), v=re.sub(r"^model |\.gguf$", "", d or "") or None)
    return _MODEL_LABEL["v"]


SERVICE.model_label = model_label
F13 = F13C.F13Cloud()
AIKIDO = AikidoCloud()
GRADIUM = TTS.cloud if TTS is not None and getattr(TTS, "cloud", None) else GradiumCloud()
SEC_HEADERS = SEC.headers(SEC.csp(WEB / "atlas/index.html"))
STARTED = time.time()


def stack_status() -> dict:
    """Partner architecture: which partner technology owns which node, and its live mode on this machine."""
    bench = {}
    for name, f in (("blind_v3 (final)", ROOT / "artifacts/eval/blind_v3_results.json"), ("blind_v2 (dev-blind, inspected)", ROOT / "artifacts/eval/blind_v2_results.json"),
                    ("holdout_v1", ROOT / "artifacts/eval/results.json")):
        try:
            r = json.loads(f.read_text())
            bench[name] = {"sha256": r["sha256"][:12], "messages": r["messages"], "run_at_utc": r["run_at_utc"], "label_status": r["label_status"] + (f" · {r['set_status']}" if r.get("set_status") else ""),
                           "engines": {k: ("NOT RUN" if v == "NOT RUN" else {"label": v["engine_label"], "danger": v["danger"]["value"],
                                                                         "dangerous": v["danger"]["dangerous"], "shown_clear": v["danger"]["shown_clear"],
                                                                         "f1": v["binding"]["f1"], "outcome_acc": v["outcome_accuracy"],
                                                                         "latency_s": v["mean_latency_s"]})
                                       for k, v in r["engines"].items()}}
        except (OSError, KeyError, ValueError):
            bench[name] = None
    return {"partners": [
        {"partner": "Google DeepMind", "node": "Day-0 plan import (photo → venue JSON)", "tech": "Gemini", **FP.gemini_status()},
        {"partner": "Distil Labs", "node": "Offline 4B verifier (speech → zone facts)", "tech": "Qwen3.5-4B Q4_K_M + Distil LoRA (llama.cpp, local)",
         **DISTIL.status(model_label())},
        {"partner": "ClickHouse", "node": "Immutable audit & OLAP", "tech": "chDB embedded MergeTree", "state": "ready", "detail": CH_CLOUD.status()["mode"]},
        {"partner": "Gradium", "node": "Hands-free voice readback", "tech": "Phonon 31M local + Gradium API (optional)",
         "state": TTS.state if TTS else "off", "detail": "Phonon 31M q8, 24 kHz on-device voice (active)" if TTS and TTS.state == "ready" else (TTS.detail if TTS else "Local voice unavailable")},
        {"partner": "Aikido Security", "node": "External security scan of the repository", "tech": "Aikido report / public API receipt",
         **AIKIDO.status(), "internal": "SWEEP's own checks (scripts/security-check.py: CSP + headers, typed SQL, quote verifier, CRC-16) are separate internal tests"},
    ], "built_in": [{"name": "SWEEP", "node": "Deterministic vector floor sheet (.svg)", "tech": "Local SVG renderer · SHA-256 digest",
                      "state": "ready", "detail": "Built into SWEEP; not a partner integration. The SVG has its own SHA-256 digest; record signatures cover JSON, not SVG bytes."}],
       "benchmarks": bench, "clickhouse_cloud": CH_CLOUD.status(), "gradium_cloud": GRADIUM.status(), "gemini": FP.gemini_status(), "aikido": AIKIDO.status(), "distil": DISTIL.status(model_label())}


def lan_ip() -> str | None:
    try:
        ip = subprocess.run(["ipconfig", "getifaddr", "en0"], capture_output=True, text=True, timeout=3).stdout.strip()
        return ip or None
    except Exception:  # noqa: BLE001
        return None


LOCAL_ONLY_INCIDENT = os.environ.get("SWEEP_LOCAL_ONLY_INCIDENT", "1") != "0"


def QWEN_LABEL() -> str:  # noqa: N802
    try:
        q = health().get("Qwen", {})
        return f"{q.get('detail', '')} ({q.get('state', 'off')})"
    except Exception:  # noqa: BLE001
        return ""


def require_egress(body: dict):
    """Connected endpoints need an explicit operator confirmation while the local-only incident policy is active."""
    if LOCAL_ONLY_INCIDENT and body.get("allow_egress") is not True:
        raise ApiError(409, "local-only policy active: confirm connected egress")


def after_action_text(sess) -> str:
    st = sess.state; z = sess.manifest["zones"]
    clear = sum(1 for v in st.values() if v["inspection_status"] == "REPORTED_CLEAR")
    open_ = [z[k]["name"] for k, v in st.items() if v["inspection_status"] != "REPORTED_CLEAR"]
    return (f"After-action briefing for {sess.manifest['name']}. {clear} of {len(z)} rooms reported clear. "
            + (f"Still open: {', '.join(open_[:6])}." if open_ else "No open rooms."))


def health() -> dict:
    out = {"app": {"state": "ready", "detail": f"up {int(time.time() - STARTED)} s, port {PORT}"}}
    try:
        STORE.ping()
        out["chDB"] = {"state": "ready", "detail": str(DATA / "chdb")}
    except Exception as e:  # noqa: BLE001
        out["chDB"] = {"state": "error", "detail": e.__class__.__name__}
    if QWEN:
        st, d = QWEN.health()
        out["Qwen"] = {"state": st, "detail": d}
    else:
        out["Qwen"] = {"state": "error", "detail": "disabled (SWEEP_NO_ML)"}
    out["Whisper"] = {"state": WHISPER.state, "detail": WHISPER.detail} if WHISPER else \
        {"state": "error", "detail": "disabled (SWEEP_NO_ML)"}
    out["Phonon"] = {"state": TTS.state, "detail": TTS.detail} if TTS else \
        {"state": "error", "detail": "disabled (SWEEP_NO_ML)"}
    out["GradiumCloud"] = GRADIUM.status()
    out["egress_policy"] = "LOCAL_ONLY" if LOCAL_ONLY_INCIDENT else "CONNECTED"
    out["incident_cloud_calls"] = (getattr(TTS, "cloud_calls", 0) if TTS is not None else 0) + F13.incident_cloud_calls
    out["ClickHouseCloud"] = CH_CLOUD.status()
    out["F13"] = F13.status()
    out["Aikido"] = AIKIDO.status()
    out["public_bridge"] = bool(_public_bridge_origin())     # phone traffic then reaches this Mac through a public HTTPS tunnel
    ip = lan_ip()
    out["receiver_url"] = _receiver_url(ip)
    return out


_STATIC_CACHE: dict = {}


def static_bytes(path: Path) -> bytes:
    """in-memory static cache keyed by (path, mtime, size). The project lives in an iCloud-synced folder where a cold read
    of an evicted file can take seconds; the cache (warmed at start-up) keeps the console's first useful map fast."""
    st = path.stat()
    k = str(path)
    hit = _STATIC_CACHE.get(k)
    if hit and hit[0] == (st.st_mtime_ns, st.st_size):
        return hit[1]
    b = path.read_bytes()
    _STATIC_CACHE[k] = ((st.st_mtime_ns, st.st_size), b)
    return b


def warm_static():
    import threading

    def run():
        for p in list(STATIC.values()) + sorted((WEB / "atlas").glob("*.js")) + sorted((WEB / "receiver").glob("*")) + [WEB / "js/sweep-core.js", WEB / "js/sweep-route.js", WEB / "js/audio.js", WEB / "js/pcm-worklet.js"]:
            try:
                if p.is_file():
                    static_bytes(p.resolve())
            except OSError:
                pass
    threading.Thread(target=run, daemon=True, name="warm-static").start()


def _public_bridge_origin() -> str | None:
    raw = os.environ.get("SWEEP_PUBLIC_ORIGIN", "").strip().rstrip("/")
    if not raw:
        try:
            raw = (ROOT / "run/public_bridge.url").read_text().strip().rstrip("/")
        except OSError:
            raw = ""
    return raw if re.fullmatch(r"https://[A-Za-z0-9.-]+", raw) else None


def _receiver_url(host: str | None) -> str | None:
    pub = _public_bridge_origin()
    if pub:
        return f"{pub}/receive"
    if not host:
        return None
    return f"https://{host}:{os.environ.get('SWEEP_RECEIVER_PORT', '8445')}/receive"


def door_binding(ip: str | None) -> dict:
    """Read the current door bridge configuration on this Mac, without following redirects."""
    from http.client import HTTPConnection, HTTPException
    from uuid import UUID
    door = os.environ.get("SWEEP_DOOR_URL", "").strip()
    fingerprint = os.environ.get("SWEEP_DOOR_MANIFEST", "").strip()
    if not re.fullmatch(r"https?://[A-Za-z0-9.-]+(?::[0-9]{1,5})?/door", door) or not re.fullmatch(r"[0-9a-f]{64}", fingerprint):
        return {"door_status": "unconfigured"}
    connection = None
    try:
        endpoint = urlparse(door)
        port = int(os.environ.get("SWEEP_DOOR_PROBE_PORT") or endpoint.port or (443 if endpoint.scheme == "https" else 80))
        if not 1 <= port <= 65535:
            return {"door_status": "unavailable"}
        if ip and re.fullmatch(r"[0-9.]+", endpoint.hostname or "") and endpoint.hostname != ip:
            return {"door_status": "unavailable"}
        # The plain-HTTP bridge runs on the local interface, optionally behind the venue's HTTPS front end.
        connection = HTTPConnection(ip or "127.0.0.1", port, timeout=1.0)
        connection.request("GET", "/door-data.json", headers={"Accept": "application/json"})
        response = connection.getresponse()
        if response.status != 200:
            return {"door_status": "unavailable"}
        raw = response.read(65537)
        if len(raw) > 65536:
            return {"door_status": "unavailable"}
        data = json.loads(raw)
        if not isinstance(data, dict) or data.get("manifest") != fingerprint:
            return {"door_status": "wrong_floor"}
        incident = str(UUID(data["incident"]))
        if incident != data["incident"]:
            return {"door_status": "unavailable"}
        return {"door_status": "ready", "door_url": door, "door_manifest_sha256": fingerprint, "door_incident": incident}
    except (HTTPException, OSError, ValueError, KeyError, TypeError, AttributeError):
        return {"door_status": "unavailable"}
    finally:
        if connection is not None:
            connection.close()


def setup_status() -> dict:
    """the phone setup URL comes from the actual LAN address (or explicit public HTTPS stage bridge) and is checked to answer."""
    import ssl
    ip = lan_ip()
    pub = _public_bridge_origin()
    url = _receiver_url(ip)
    out = {"receiver_url": url, "reachable_from_this_mac": False, "checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
           "certificate": "Public HTTPS (works on any phone — no CA install needed)" if pub else "SWEEP local CA (must be trusted on the phone during setup)",
           "note": "Reachability is checked from this Mac only; the phone's own access, trust, cache and permissions are verified on the phone."}
    out.update(door_binding(ip))
    if url:
        try:
            ca = Path(os.environ.get("SWEEP_TLS_DIR", str(ROOT / "run/tls"))) / "ca.pem"
            ctx = ssl.create_default_context() if pub else (ssl.create_default_context(cafile=str(ca)) if ca.is_file() else ssl.create_default_context())
            with safehttp.fetch("GET", url, headers={"User-Agent": "SWEEP-Preflight/1"}, timeout=4 if pub else 2, context=ctx) as r:
                out["reachable_from_this_mac"] = r.status == 200
        except Exception as e:  # noqa: BLE001
            out["error"] = e.__class__.__name__
    if pub:
        out["certificate_ip"] = "public-https"
        if not out["reachable_from_this_mac"]:
            out["problem"] = "receiver_unreachable"
            out["action"] = "Public HTTPS stage bridge is not answering yet; wait a few seconds or rerun scripts/start-stage-bridge.sh."
        return out
    tls = Path(os.environ.get("SWEEP_TLS_DIR", str(ROOT / "run/tls")))
    try:
        leaf_ip = (tls / "leaf.ip").read_text().strip()
    except OSError:
        leaf_ip = None
    out["certificate_ip"] = leaf_ip
    if not ip:
        out["problem"] = "no_network"
        out["action"] = "Connect this Mac to the venue Wi-Fi (or a local hotspot); phones need the same local network."
    elif leaf_ip and leaf_ip != ip:
        out["problem"] = "certificate_address"
        out["action"] = (f"The phone certificate names {leaf_ip}, but this Mac is now {ip}. On this Mac run scripts/prepare-tls.sh "
                         "(it renews only the server certificate under the same SWEEP CA), then restart the phone receiver. "
                         "Phones that already trust the SWEEP CA need nothing new.")
    elif not out["reachable_from_this_mac"]:
        out["problem"] = "receiver_unreachable"
        out["action"] = "Start the phone receiver on port 8445 (it is started together with the console), then check again."
    return out


from app.inbox import InboxError as _InboxError  # noqa: E402


def _pi(fn):
    try:
        return fn()
    except PI.PlanImportError as e:
        raise ApiError(e.status, e.message) from None


def _ib(fn):
    try:
        return fn()
    except _InboxError as e:
        raise ApiError(e.status, e.message) from None


class Handler(BaseHTTPRequestHandler):
    server_version = "SweepConsole/1"

    def log_message(self, fmt, *args):  # quiet, but keep errors
        if args and str(args[1]).startswith(("4", "5")):
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

    # ---------------- helpers
    def _send(self, status: int, body: bytes, ctype: str, extra: dict | None = None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in SEC_HEADERS.items():
            self.send_header(k, v)
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):   # the browser closed the tab / aborted a fetch: not a server error
                self.close_connection = True
        return status  # A matched subroute has already written its complete HTTP response.

    def _json(self, status: int, obj, extra: dict | None = None):
        return self._send(status, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", extra)

    def _err(self, status: int, msg: str):
        self._json(status, {"error": msg})

    def _body(self, limit: int = 1_000_000) -> bytes:
        n = int(self.headers.get("Content-Length") or 0)
        if n > limit:
            raise ApiError(413, "request too large")
        return self.rfile.read(n) if n else b""

    def _json_body(self):
        try:
            return json.loads(self._body().decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ApiError(400, "invalid JSON body") from None

    def _file(self, path: Path):
        try:
            path = path.resolve()
            if not (str(path).startswith(str(ROOT)) and path.is_file()):
                return self._err(404, "not found")
            ctype = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
            self._send(200, static_bytes(path), ctype)
        except OSError:
            self._err(404, "not found")

    # ---------------- routing
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        p = u.path
        try:
            # ---- Variant B field voice: coordinator-only reads (refused when they arrive through the receiver proxy) and participant reads (token)
            if p == "/api/inbox" or re.fullmatch(r"/api/inbox/[a-z0-9-]{4,40}/audio", p):
                if self.headers.get("X-Sweep-Proxy"):
                    raise ApiError(403, "coordinator-only")
                if p == "/api/inbox":
                    return self._json(200, _ib(lambda: SERVICE.inbox.coordinator_view(SERVICE.get_session(q.get("session_uuid")).uuid, q.get("filter", "all"))))
                data = _ib(lambda: SERVICE.inbox.audio_bytes(p.split("/")[3]))
                self.send_response(200); self.send_header("Content-Type", "audio/wav"); self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store"); self.end_headers(); self.wfile.write(data); return
            mph = re.fullmatch(r"/api/inbox/([a-z0-9-]{4,40})/photo", p)
            if mph or p == "/api/landmarks":                         # coordinator-only, loopback-only: a report's room photo and the room landmarks
                if self.headers.get("X-Sweep-Proxy") or self.client_address[0] not in ("127.0.0.1", "::1"):
                    raise ApiError(403, "coordinator-only")
                if mph:
                    data = _ib(lambda: SERVICE.inbox.photo_bytes(mph.group(1)))
                    self.send_response(200); self.send_header("Content-Type", "image/jpeg"); self.send_header("Content-Length", str(len(data)))
                    self.send_header("Cache-Control", "no-store"); self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("Content-Security-Policy", "default-src 'none'"); self.end_headers(); self.wfile.write(data); return
                s = SERVICE.get_session(q.get("session_uuid")); mine = LANDMARKS.custom(s.manifest.get("site_id", "")); auto = LANDMARKS.auto(s.manifest, PLANS.geometry(s.sha))
                return self._json(200, {"site_id": s.manifest.get("site_id"), "zones": [{"slot": z["slot"], "name": z["name"], "auto": auto.get(z["slot"], []), "custom": mine.get(z["id"], [])} for z in s.manifest["zones"]]}, {"Cache-Control": "no-store"})
            if p == "/api/checkins":
                if self.headers.get("X-Sweep-Proxy") or self.client_address[0] not in ("127.0.0.1", "::1"):
                    raise ApiError(403, "coordinator-only")
                return self._json(200, SERVICE.checkins.view(SERVICE._existing(q.get("session_uuid"))), {"Cache-Control": "no-store"})
            if p == "/api/field/admission":
                if self.headers.get("X-Sweep-Proxy") or self.client_address[0] not in ("127.0.0.1", "::1"):
                    raise ApiError(403, "receiver preflight is local only")
                auth = _ib(lambda: SERVICE.inbox.auth(self.headers.get("X-Field-Token")))
                return self._json(200, {"scope": auth["device_id"]}, {"Cache-Control": "no-store"})
            if p == "/api/field/approved":
                auth = _ib(lambda: SERVICE.inbox.auth(self.headers.get("X-Field-Token")))
                return self._json(200, _ib(lambda: SERVICE.inbox.approved_state(auth)), {"Cache-Control": "no-store"})
            if p.startswith("/api/plan") or p.startswith("/api/geometry/") or p == "/api/assistant/status":
                if self.headers.get("X-Sweep-Proxy") and p != "/api/plan/phone-status":
                    raise ApiError(403, "coordinator-only")
                if p == "/api/plan/phone-status":
                    return self._json(200, _pi(lambda: PLANS.phone_status(self.headers.get("X-Plan-Token"))))
                if p == "/api/plan/drafts":
                    return self._json(200, {"drafts": PLANS.list(), "vision": PLANS.vision})
                if p == "/api/plans":
                    return self._json(200, {"plans": PLANS.plans_list()})
                m = re.fullmatch(r"/api/plan/drafts/([0-9a-f]{12})", p)
                if m:
                    return self._json(200, _pi(lambda: PLANS.get(m.group(1))))
                m = re.fullmatch(r"/api/plan/drafts/([0-9a-f]{12})/image/(oriented|rectified)", p)
                if m:
                    data, ct = _pi(lambda: PLANS.image(m.group(1), m.group(2)))
                    return self._send(200, data, ct)
                m = re.fullmatch(r"/api/geometry/([0-9a-f]{64})", p)
                if m:
                    g = PLANS.geometry(m.group(1))
                    return self._json(200, g) if g else self._err(404, "no geometry sidecar for this manifest")
                if p == "/api/assistant/status":
                    from app import assistant as AS
                    return self._json(200, AS.backend_state(QWEN is not None))
                return self._err(404, "not found")
            if p == "/api/health":
                return self._json(200, health())
            if p == "/api/venues":
                return self._json(200, {"venues": SERVICE.venues(), "plans": PLANS.plans_list()})
            if p == "/api/state":
                return self._json(200, SERVICE.state(q.get("session_uuid")))
            if p == "/api/v10/state":                     # one committed operational snapshot for every surface
                if q.get("if_op_rev") and q.get("at") is None:
                    s = SERVICE._existing(q.get("session_uuid"))
                    if q["if_op_rev"] == str(s.op_rev):
                        return self._json(200, {"unchanged": True, "op_rev": s.op_rev})
                at = q.get("at")
                if at is not None and not at.isdigit():
                    raise ApiError(422, "at must be an op_rev integer")
                return self._json(200, SERVICE.view(q.get("session_uuid"), None if at is None else int(at)))
            if p == "/api/v10/timeline":
                return self._json(200, {"events": SERVICE.timeline(q.get("session_uuid"))})
            if p == "/api/incidents":
                # the list stays complete (the update tool compares it); ▶ demo rehearsals are only marked, the start screen hides them
                return self._json(200, {"incidents": [{**i, "demo": True} if DEMO.owns(i["session_uuid"]) else i for i in SERVICE.incidents()]})
            if p == "/api/setup":
                return self._json(200, setup_status())
            if p == "/api/analytics":
                return self._json(200, SV.analytics(SERVICE, q.get("session_uuid")))
            if p == "/api/audit":
                doc = SV.audit_document(SERVICE, SIGNER, q.get("session_uuid"))
                return self._json(200, doc, {"Content-Disposition": f'attachment; filename="sweep-audit-{doc["site_id"]}-r{doc["revision"]}.json"'})
            if p == "/api/stack":
                return self._json(200, stack_status())
            if p == "/api/snapshot":
                return self._json(200, SERVICE.snapshot(q.get("session_uuid")))
            r = self._v4_get(p, q)
            if r is not None:
                return r
            m = re.fullmatch(r"/api/sessions/([0-9a-f-]{36})/guidance", p)
            if m:                                          # coordinator view of the same guidance (full picture) for any room
                sess = SERVICE.get_session(m.group(1))
                try:
                    slot = int(q.get("slot", ""))
                    return self._json(200, GUIDE.build(SERVICE, sess, slot, "ru" if q.get("lang") == "ru" else "en", "warden"))
                except ValueError as e:
                    raise ApiError(422, str(e)) from None
            m = re.fullmatch(r"/api/sessions/([0-9a-f-]{36})/floor-report\.svg", p)
            if m:                                          # after the drill: vector sheet of the applied revision (local renderer; no network)
                st = SERVICE.state(m.group(1))
                sha, _ = MF.fingerprint(st["manifest"])
                gp = ROOT / "manifests/geometry" / f"{sha}.json"
                geo = json.loads(gp.read_text()) if gp.is_file() else None
                svg = F13C.render_drill_svg(st["manifest"], geo, st["zones_state"],
                                            {"op_rev": st["op_rev"], "manifest_sha256": sha})
                extra = {"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox"}
                if q.get("download") == "1":
                    extra["Content-Disposition"] = f'attachment; filename="sweep-floor-{st["manifest"]["site_id"]}-op{st["op_rev"]}.svg"'
                return self._send(200, svg.encode(), "image/svg+xml; charset=utf-8", extra)
            m = re.fullmatch(r"/api/sessions/([0-9a-f-]{36})/handoff-preview", p)
            if m:                                          # atlas: read-only "what the responder would receive" at the current revision (nothing signed)
                if self.headers.get("X-Sweep-Proxy"):
                    raise ApiError(403, "coordinator-only")
                return self._json(200, TR.handoff_preview(SERVICE, m.group(1)))
            m = re.fullmatch(r"/api/sessions/([0-9a-f-]{36})/closure", p)
            if m:                                          # read-only closure preview (what blocks completion)
                return self._json(200, SV.closure_preview(SERVICE, m.group(1)))
            m = re.fullmatch(r"/api/sessions/([0-9a-f-]{36})/record", p)
            if m:                                          # signed Sweep Session Record (chDB SQL + quote chain)
                q_ = QWEN_LABEL()
                return self._json(200, SV.session_record(SERVICE, SIGNER, m.group(1), model_label=q_, egress_policy="LOCAL_ONLY" if LOCAL_ONLY_INCIDENT else "CONNECTED"))
            m = re.fullmatch(r"/api/zones/(\d{1,2})/history", p)
            if m:
                if not q.get("session_uuid"):
                    raise ApiError(400, "session_uuid is required")
                return self._json(200, SERVICE.zone_history(q["session_uuid"], int(m.group(1))))
            m = re.fullmatch(r"/api/tts/([A-Za-z0-9-]{1,64})\.wav", p)
            if m:
                return self._tts(m.group(1))
            if p in ("/", "/index.html"):                   # the Atlas coordinator console
                return self._file(WEB / "atlas" / "index.html")
            m = re.fullmatch(r"/atlas/([A-Za-z0-9_.\-/]+)", p)
            if m and ".." not in p:
                return self._file(WEB / "atlas" / m.group(1))
            if p == "/api/security-report":
                f = ROOT / "artifacts/security-check.json"
                return self._json(200, json.loads(f.read_text()) if f.is_file() else {"results": [], "note": "run scripts/security-check.py"})
            if p in STATIC:
                return self._file(STATIC[p])
            if p.startswith("/vendor/three/examples/jsm/"):   # Three.js addons, served locally (no bundler, no CDN)
                base = (NM / "three/examples/jsm").resolve()
                target = (base / p[len("/vendor/three/examples/jsm/"):]).resolve()
                if target.is_relative_to(base) and target.suffix == ".js" and target.is_file():
                    return self._send(200, target.read_bytes(), "text/javascript")
                return self._err(404, "not found")
            m = re.fullmatch(r"/js/([A-Za-z0-9_.\-/]+)", p)                 # shared browser modules (safe-dom, audio, core, route)
            if m and ".." not in p:
                return self._file(WEB / "js" / m.group(1))
            m = re.fullmatch(r"/manifests/([a-z0-9-]+)\.json", p)
            if m:
                return self._file(ROOT / "manifests" / f"{m.group(1)}.json")
            m = re.fullmatch(r"/profiles/([a-z0-9-]+)\.json", p)          # explicit operational profiles + policy table (read-only)
            if m:
                return self._profile(m.group(1))
            if p.startswith("/phone/"):   # Side 2 receiver embedded for the split-screen demo (same files as :8445)
                return self._phone(p[len("/phone"):])
            if p == "/phone":
                self.send_response(302); self.send_header("Location", "/phone/receive"); self.send_header("Content-Length", "0"); self.end_headers(); return
            return self._err(404, "not found")
        except ApiError as e:
            return self._err(e.status, e.message)

    # ---------------------------------------------------------------- Round 11 (v4) endpoints
    def _v4_get(self, p: str, q: dict):
        if p in ("/api/venue-key", "/phone/api/venue-key"):
            s = SERVICE.get_session(q.get("session_uuid"))
            return self._json(200, {"public_key_b64": SIGNER.public_b64, "alg": "Ed25519", "manifest_sha256": s.sha,
                                    "site_hash": f"0x{s.site_hash:04x}", "site_id": s.manifest["site_id"]})
        if p in ("/api/vapid-public-key", "/phone/api/vapid-public-key"):
            return self._json(200, {"public_key": PUSH.public_b64})
        if p in ("/api/wallet-pass/status", "/phone/api/wallet-pass/status"):
            from app import wallet_pass as WP
            return self._json(200, WP.status())
        if p in ("/api/wallet-pass", "/phone/api/wallet-pass"):
            from app import wallet_pass as WP
            from app.manifest import load_preset
            zone = q.get("zone", "earth_room")
            if not re.fullmatch(r"[a-z][a-z0-9_-]{0,47}", zone):
                raise ApiError(422, "bad zone id")
            url = health().get("receiver_url") or _receiver_url("localhost")
            try:
                data, info = WP.make_pass(zone, load_preset("delta-campus-12"), url, demo=q.get("demo") == "1")
            except PermissionError as e:
                raise ApiError(409, str(e)) from None
            except ValueError as e:
                raise ApiError(422, str(e)) from None
            return self._send(200, data, "application/vnd.apple.pkpass",
                              {"Content-Disposition": 'attachment; filename="delta-campus-safety.pkpass"', "X-Pass-Signed-By": info["signed_by"]})
        if p == "/api/signed-snapshot":
            return self._json(200, FIELD.signed_snapshot(SERVICE, SIGNER, q.get("session_uuid"), frame={"4": 4, "5": 5}.get(q.get("frame"), 3)))
        if p in ("/api/protocol", "/phone/api/protocol"):         # read-only advisory for phones (default / given session)
            s = SERVICE.get_session(q.get("session_uuid"))
            return self._json(200, {"manifest_sha256": s.sha, "site_id": s.manifest["site_id"], "view": SERVICE.protocols.view(s),
                                    "routes": SERVICE.routes(s), "op_rev": s.op_rev})
        m = re.fullmatch(r"/api/sessions/([0-9a-f-]{36})/(inspector|triage)", p)
        if m:
            s = SERVICE.get_session(m.group(1))
            return self._json(200, SERVICE.field.inspector(s) if m.group(2) == "inspector" else {"items": SERVICE.field.triage(s), "now": time.time()})
        return None

    def _v4_post(self, p: str, via_proxy: bool):
        if p in ("/api/occupant-report", "/phone/api/occupant-report"):
            return self._json(200, SERVICE.field.report(self._json_body(), via_proxy=via_proxy or p.startswith("/phone/")))
        if p in ("/api/push/subscribe", "/phone/api/push/subscribe"):
            try:
                return self._json(200, PUSH.subscribe(self._json_body()))
            except ValueError as e:
                raise ApiError(422, str(e)) from None
        if p == "/api/push/fire-alarm":
            b = self._json_body() if int(self.headers.get("Content-Length") or 0) else {}
            s = SERVICE.get_session(b.get("session_uuid") if isinstance(b, dict) else None)
            return self._json(200, PUSH.send_all({"title": "🚨 DELTA CAMPUS ALARM" if s.manifest["site_id"] == "delta-campus-12" else f"🚨 {s.manifest['name']} ALARM",
                                                  "body": "Tap to open your offline escape route", "site_id": s.manifest["site_id"],
                                                  "manifest_sha256": s.sha}))
        if p == "/api/landmarks" or re.fullmatch(r"/api/inbox/[a-z0-9-]{4,40}/(locate|message)", p):   # coordinator-only (loopback is enforced above)
            if self.headers.get("X-Sweep-Proxy"):
                raise ApiError(403, "coordinator-only")
            b = self._json_body()
            if not isinstance(b, dict):
                raise ApiError(400, "JSON object required")
            if p == "/api/landmarks":
                s = SERVICE.get_session(b.get("session_uuid")); z = next((z for z in s.manifest["zones"] if z["slot"] == b.get("slot")), None)
                if z is None:
                    raise ApiError(422, "slot must be a room on this floor")
                return self._json(200, {"slot": z["slot"], "custom": LANDMARKS.save(s.manifest.get("site_id", ""), z["id"], b.get("words"))})
            if p.endswith("/message"):
                return self._json(200, _ib(lambda: SERVICE.inbox.message(p.split("/")[3], b.get("text"))))
            return self._json(200, _ib(lambda: SERVICE.inbox.locate(p.split("/")[3], b.get("slot"))))
        if p == "/api/dispatch-tts":            # spoken rescue dispatch prompt (local Gradium Phonon voice)
            b = self._json_body(); text = b.get("text") if isinstance(b, dict) else None
            if not isinstance(text, str) or not (1 <= len(text) <= 200):
                raise ApiError(422, "text must be 1..200 chars")
            if TTS is None:
                raise ApiError(503, "TTS disabled")
            import hashlib
            rid = "dispatch-" + hashlib.sha256(text.encode()).hexdigest()[:16]
            TTS.enqueue(rid, text)
            return self._json(200, {"tts_url": f"/api/tts/{rid}.wav"})
        m = re.fullmatch(r"/api/sessions/([0-9a-f-]{36})/protocol(/check)?", p)
        if m:
            s = SERVICE.get_session(m.group(1)); b = self._json_body()
            if not isinstance(b, dict):
                raise ApiError(400, "body must be a JSON object")
            if b.get("expected_op_rev") is not None and b["expected_op_rev"] != s.op_rev:      # revision-checked policy changes
                raise ApiError(409, f"stale: incident is at op_rev {s.op_rev}")
            if m.group(2):
                return self._json(200, SERVICE.protocols.check(s, b.get("item"), bool(b.get("done"))))
            return self._json(200, {"view": SERVICE.protocols.set(s, b.get("protocol"), b.get("phase")), "routes": SERVICE.routes(s), "op_rev": s.op_rev}
                              if b.get("v9") else SERVICE.protocols.set(s, b.get("protocol"), b.get("phase")))
        m = re.fullmatch(r"/api/sessions/([0-9a-f-]{36})/responder-report(?:/([a-z0-9-]{1,24})/(confirm|dismiss))?", p)
        if m:
            s = SERVICE.get_session(m.group(1))
            if m.group(2):
                raw = self._body(limit=1024).decode("utf-8", "replace").strip()
                try:
                    db = json.loads(raw) if raw else {}
                except json.JSONDecodeError:
                    raise ApiError(400, "body must be JSON") from None
                if not isinstance(db, dict) or not set(db) <= {"reviewed_op_rev"}:
                    raise ApiError(400, 'body must be {} or {"reviewed_op_rev": n}')
                rv = db.get("reviewed_op_rev")
                if rv is not None and (not isinstance(rv, int) or isinstance(rv, bool)):
                    raise ApiError(422, "reviewed_op_rev must be an integer")
                return self._json(200, SERVICE.field.responder_decide(s, m.group(2), m.group(3), rv))
            return self._json(200, SERVICE.field.responder_report(s, self._json_body()))
        if p == "/api/compare":
            b = self._json_body()
            return self._json(200, SERVICE.field.compare(SERVICE.get_session(b.get("session_uuid")), b.get("transcript")))
        m = re.fullmatch(r"/api/sessions/([0-9a-f-]{36})/triage/([a-z0-9-]{1,24})/evacuated", p)
        if m:
            self._body(limit=1024)
            return self._json(200, SERVICE.field.evacuated(SERVICE.get_session(m.group(1)), m.group(2)))
        return None

    def _profile(self, name: str):
        from app import operational_profiles as OP
        return self._file(ROOT / "operational_profiles" / f"{name}.json")   # policy.json = canonical bytes of OP.POLICY (tested)

    def _phone(self, sub: str):
        from app.manifest import PRESET_IDS, RECEIVER_IDS
        from app.receiver_server import FILES
        m = re.fullmatch(r"/profiles/([a-z0-9-]+)\.json", sub)
        if m:
            return self._profile(m.group(1))
        if sub == "/manifests/index.json":
            return self._send(200, json.dumps({"presets": RECEIVER_IDS}).encode(), "application/json", )
        m = re.fullmatch(r"/manifests/([a-z0-9-]+)\.json", sub)
        if m and m.group(1) in RECEIVER_IDS:
            return self._file(ROOT / "manifests" / f"{m.group(1)}.json")
        path = FILES.get(sub)
        if path is None or sub == "/sweep-ca.cer":
            return self._err(404, "not found")
        if path.suffix == ".html":
            return self._send(200, path.read_bytes(), "text/html; charset=utf-8")
        return self._file(path)

    def _tts(self, rid: str):
        if rid not in SERVICE.reports and not rid.startswith("dispatch-"):
            return self._err(404, "unknown report")
        if TTS is None:
            return self._err(503, "TTS disabled")
        st = TTS.lookup(rid)
        if st is None:
            return self._err(404, "no briefing for this report")
        state, detail, path = st
        if state == "pending":
            return self._json(202, {"state": "pending", "detail": detail}, {"Retry-After": "1"})
        if state == "error":
            return self._err(503, f"TTS failed: {detail}")
        return self._send(200, path.read_bytes(), "audio/wav")

    def do_POST(self):
        p = urlparse(self.path).path
        try:
            if self.client_address[0] not in ("127.0.0.1", "::1"):
                raise ApiError(403, "mutations only via loopback console")
            revoking = re.fullmatch(r"/api/field/visitor-links/([a-f0-9]{16})/revoke", p)
            if p in ("/api/field/visitor-join", "/api/field/visitor-links") or revoking:
                if p != "/api/field/visitor-join" and self.headers.get("X-Sweep-Proxy"):
                    raise ApiError(403, "coordinator-only")
                if self.headers.get_content_type() != "application/json":
                    raise ApiError(415, "visitor requests require application/json")
                try:
                    b = json.loads(self._body(limit=1024))
                except (UnicodeDecodeError, ValueError):
                    raise ApiError(400, "invalid visitor request") from None
                if not isinstance(b, dict):
                    raise ApiError(400, "expected visitor request object")
                if p == "/api/field/visitor-join" and set(b) == {"entry_token", "client_nonce"}:
                    result = _ib(lambda: SERVICE.inbox.join_visitor(b["entry_token"], b["client_nonce"]))
                elif p == "/api/field/visitor-links" and set(b) in ({"session_uuid"}, {"session_uuid", "ttl_s"}):
                    result = _ib(lambda: SERVICE.inbox.issue_visitor_link(b["session_uuid"], b.get("ttl_s", 3600)))
                elif revoking and set(b) in ({"session_uuid"}, {"session_uuid", "device_id"}):
                    result = _ib(lambda: SERVICE.inbox.revoke_visitor_link(b["session_uuid"], revoking[1], b.get("device_id")))
                else:
                    raise ApiError(422, "unexpected visitor request fields")
                return self._json(200, result, {"Cache-Control": "no-store"})
            if p == "/api/optical/intake":
                if self.headers.get("X-Sweep-Proxy"):
                    raise ApiError(403, "coordinator-only")
                from .optical import intake
                try:
                    optical_body = json.loads(self._body(limit=2048))
                except (ValueError, UnicodeError):
                    raise ApiError(400, "malformed JSON") from None
                return self._json(200, _ib(lambda: intake(SERVICE, optical_body)), {"Cache-Control": "no-store"})
            if p == "/api/field/door-sign":
                from . import door_sign
                auth = _ib(lambda: SERVICE.inbox.auth(self.headers.get("X-Field-Token")))
                session = SERVICE._existing(auth["session_uuid"])
                size = self.headers.get("Content-Length", "")
                if not size.isdecimal() or not 0 < int(size) <= door_sign.MAX_BYTES:
                    raise ApiError(413, "Invalid door-sign photo size")
                image = self._body(limit=door_sign.MAX_BYTES)
                result = _pi(lambda: door_sign.recognize(image, self.headers.get_content_type(), session))
                return self._json(200, result, {"Cache-Control": "no-store"})
            if p == "/api/field/guidance":                     # "Where can I move right now?" (token-scoped, deterministic, approved state only)
                auth = _ib(lambda: SERVICE.inbox.auth(self.headers.get("X-Field-Token")))
                try:
                    b = json.loads(self._body(limit=256))
                except (UnicodeDecodeError, ValueError):
                    raise ApiError(400, "malformed JSON") from None
                if not isinstance(b, dict) or not set(b) <= {"slot", "lang"} or type(b.get("slot")) is not int or b.get("lang", "en") not in ("en", "de", "ru"):
                    raise ApiError(400, 'body must be {"slot": <int>, "lang": "en"|"de"|"ru"}')
                sess = SERVICE.get_session(auth["session_uuid"])
                try:
                    return self._json(200, GUIDE.build(SERVICE, sess, b["slot"], b.get("lang", "en"), auth.get("role", "occupant")), {"Cache-Control": "no-store"})
                except ValueError as e:
                    raise ApiError(422, str(e)) from None
            if p == "/api/field/photo":            # the speaker's own room photo for the coordinator (JPEG re-encoded on the phone, ≤ 600 KB)
                auth = _ib(lambda: SERVICE.inbox.auth(self.headers.get("X-Field-Token")))
                if self.headers.get_content_type() != "image/jpeg":
                    raise ApiError(415, "photo must be image/jpeg")
                data = self._body(limit=620_000)
                return self._json(200, _ib(lambda: SERVICE.inbox.attach_photo(auth, self.headers.get("X-Report-Id"), data)), {"Cache-Control": "no-store"})
            if p == "/api/field/readback-audio":   # the read-back question spoken by the local Phonon voice, for the speaker's own report only
                auth = _ib(lambda: SERVICE.inbox.auth(self.headers.get("X-Field-Token")))
                try:
                    b = json.loads(self._body(limit=512))
                except (UnicodeDecodeError, ValueError):
                    raise ApiError(400, "malformed JSON") from None
                if not isinstance(b, dict) or not isinstance(b.get("report_id"), str):
                    raise ApiError(400, "report_id required")
                mine = _ib(lambda: SERVICE.inbox.mine(auth, b["report_id"]))          # same token + same device check as /api/field/mine
                if b.get("what") == "coordinator":                                      # the coordinator's fixed message for this report
                    text = (mine.get("coordinator") or {}).get("text") or ""
                else:
                    text = (((mine.get("speaker") or {}).get("readback") or {}).get("text") or "") if mine.get("ready") else ""
                if not text:
                    raise ApiError(409, "nothing to speak for this report yet")
                if TTS is None or re.search(r"[\u0400-\u04FF]", text):                      # English-only Phonon: Cyrillic stays as clear on-screen text
                    return self._json(200, {"state": "off"}, {"Cache-Control": "no-store"})
                import base64, hashlib
                spoken = text[:240]
                key = "rb-" + hashlib.sha256(spoken.encode()).hexdigest()[:20]
                TTS.enqueue(key, spoken)
                state, _detail, wav = TTS.lookup(key)
                if state == "ready" and wav.is_file() and wav.stat().st_size <= 1_500_000:
                    return self._json(200, {"state": "ready", "wav_b64": base64.b64encode(wav.read_bytes()).decode("ascii")}, {"Cache-Control": "no-store"})
                return self._json(200, {"state": "pending" if state == "pending" else "off"}, {"Cache-Control": "no-store"})
            if p in ("/api/field/mine", "/api/field/answer"):   # the speaker's own read-back (token + same device only)
                auth = _ib(lambda: SERVICE.inbox.auth(self.headers.get("X-Field-Token")))
                try:
                    b = json.loads(self._body(limit=4096))
                except (UnicodeDecodeError, ValueError):
                    raise ApiError(400, "malformed JSON") from None
                if not isinstance(b, dict) or not isinstance(b.get("report_id"), str):
                    raise ApiError(400, "report_id required")
                rid = b.pop("report_id")
                if p == "/api/field/mine":
                    return self._json(200, _ib(lambda: SERVICE.inbox.mine(auth, rid)), {"Cache-Control": "no-store"})
                return self._json(200, _ib(lambda: SERVICE.inbox.answer(auth, rid, b)), {"Cache-Control": "no-store"})
            if p == "/api/field/checkins":
                auth = _ib(lambda: SERVICE.inbox.auth(self.headers.get("X-Field-Token")))
                try:
                    b = json.loads(self._body(limit=2048))
                except (UnicodeDecodeError, ValueError):
                    raise ApiError(400, "malformed JSON") from None
                session = SERVICE._existing(auth["session_uuid"])
                return self._json(200, _ib(lambda: SERVICE.checkins.record(session, auth, b)), {"Cache-Control": "no-store"})
            if p == "/api/field/upload":                      # participant: token-scoped, bounded; stores + acknowledges, never changes the map
                auth = _ib(lambda: SERVICE.inbox.auth(self.headers.get("X-Field-Token")))
                n = int(self.headers.get("Content-Length") or 0)
                if n <= 0 or n > 1_600_000:
                    raise ApiError(413, "body must be 1..1.6 MB")
                raw = self.rfile.read(n); ct = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
                idem = self.headers.get("X-Idem-Key") or ""
                observed = self.headers.get("X-Field-Observed-Ms")
                hint_raw = self.headers.get("X-Field-Room-Slot")
                if hint_raw is not None and not re.fullmatch(r"\d{1,3}", hint_raw):
                    raise ApiError(422, "X-Field-Room-Slot must be a room number")
                hint = int(hint_raw) if hint_raw is not None else None
                src = self.headers.get("X-Field-Room-Source")
                src = src if src in ("door", "list") else None
                lang = "ru" if self.headers.get("X-Field-Lang") == "ru" else "en"
                if ct in ("audio/wav", "audio/x-wav", "audio/wave"):
                    return self._json(200, _ib(lambda: SERVICE.inbox.submit(auth, idem, raw, None, observed_ms=observed, room_hint=hint, room_source=src, lang=lang)))
                if ct == "application/json":
                    try:
                        body = json.loads(raw.decode("utf-8"))
                    except (ValueError, UnicodeDecodeError):
                        raise ApiError(400, "malformed JSON") from None
                    if isinstance(body, dict) and set(body) in ({"signal"}, {"signal", "room_slot"}):
                        if not isinstance(body["signal"], str):
                            raise ApiError(422, "invalid field signal")
                        return self._json(200, _ib(lambda: SERVICE.inbox.submit(auth, idem, None, None,
                            signal=body["signal"], slot=body.get("room_slot"), observed_ms=observed)))
                    if not isinstance(body, dict) or set(body) != {"text"}:
                        raise ApiError(400, 'body must be {"text": "..."}')
                    return self._json(200, _ib(lambda: SERVICE.inbox.submit(auth, idem, None, body["text"], observed_ms=observed, room_hint=hint, room_source=src)))
                raise ApiError(415, "Content-Type must be audio/wav or application/json")
            if p == "/api/field/tokens" or re.fullmatch(r"/api/inbox/[a-z0-9-]{4,40}/(apply|keep|clarify|dismiss|retranscribe)", p):
                if self.headers.get("X-Sweep-Proxy"):
                    raise ApiError(403, "coordinator-only")
                b = self._json_body()
                if p == "/api/field/tokens":
                    return self._json(200, _ib(lambda: SERVICE.inbox.issue_token(b.get("session_uuid"), b.get("role", "occupant"), b.get("callsign"), int(b.get("ttl_s", 3600)))))
                rid, act = p.split("/")[3], p.split("/")[4]
                if act == "apply":
                    return self._json(200, _ib(lambda: SERVICE.inbox.apply(rid, b.get("expected_op_rev"), b.get("request_id") or ("ap" + rid[-10:]))))
                if act == "retranscribe":
                    return self._json(200, _ib(lambda: SERVICE.inbox.retranscribe(rid)))
                return self._json(200, _ib(lambda: SERVICE.inbox.decide(rid, act, b.get("note"))))
            if p == "/api/plan/phone-upload":                 # phone in preparation mode: token-scoped photo upload, no incident data
                n = int(self.headers.get("Content-Length") or 0)
                if n <= 0 or n > PI.MAX_BYTES:
                    raise ApiError(413, "photo must be 1 byte .. 25 MB")
                raw = self.rfile.read(n)
                return self._json(200, _pi(lambda: PLANS.phone_upload(self.headers.get("X-Plan-Token"), raw, self.headers.get("X-Idem-Key"),
                                                                        self.headers.get("X-Filename") or "phone-photo")))
            if p.startswith("/api/demo/"):                  # ▶ 60-second demo: loopback coordinator only; acts only on rehearsal sessions it created
                if self.headers.get("X-Sweep-Proxy"):
                    raise ApiError(403, "coordinator-only")
                if p == "/api/demo/prepare":
                    b = self._json_body() if int(self.headers.get("Content-Length") or 0) else {}
                    try:
                        return self._json(200, DEMO.prepare(force=bool(isinstance(b, dict) and b.get("fresh"))), {"Cache-Control": "no-store"})
                    except DEMOM.DemoError as e:
                        raise ApiError(e.status, e.message) from None
                if p == "/api/demo/radio-link":
                    b = self._json_body()
                    u = b.get("session_uuid") if isinstance(b, dict) else None
                    if not isinstance(u, str) or not DEMO.owns(u):
                        raise ApiError(403, "the demo can only issue links for its own rehearsal incident")
                    return self._json(200, _ib(lambda: SERVICE.inbox.issue_token(u, "warden", "Judge", 1800)), {"Cache-Control": "no-store"})
                raise ApiError(404, "unknown demo action")
            if p.startswith("/api/plan") or p == "/api/drill":
                if self.headers.get("X-Sweep-Proxy"):
                    raise ApiError(403, "coordinator-only")
                if p == "/api/drill":
                    from app import drill as DR
                    return self._json(200, _ib(lambda: DR.open_drill(SERVICE, DATA)))
                if p == "/api/plan/drafts":
                    n = int(self.headers.get("Content-Length") or 0)
                    if n <= 0 or n > PI.MAX_BYTES:
                        raise ApiError(413, "photo must be 1 byte .. 25 MB")
                    raw = self.rfile.read(n)
                    return self._json(200, _pi(lambda: PLANS.create(raw, self.headers.get("X-Filename") or "photo", "mac")))
                if p == "/api/plan/phone-link":
                    t = PLANS.mint_phone_token()
                    base = (setup_status().get("receiver_url") or "").rsplit("/", 1)[0]
                    return self._json(200, {**t, "url": (base + "/prep#t=" + t["token"]) if base else None, "receiver_base": base or None})
                if p == "/api/plan/align":
                    b = self._json_body()
                    if not isinstance(b, dict) or not isinstance(b.get("pairs"), list):
                        raise ApiError(400, 'body must be {"pairs": [{"a":[x,y],"b":[x,y],"name":..}], "checks": [...]}')
                    for q in b["pairs"] + list(b.get("checks") or []):
                        if not (isinstance(q, dict) and all(isinstance(q.get(k), list) and len(q[k]) == 2 and all(isinstance(v, (int, float)) for v in q[k]) for k in ("a", "b"))):
                            raise ApiError(400, "each pair needs a:[x,y] and b:[x,y]")
                    return self._json(200, _pi(lambda: PI.register(b["pairs"], list(b.get("checks") or []))))
                m = re.fullmatch(r"/api/plan/drafts/([0-9a-f]{12})/align", p)
                if m:
                    b = self._json_body()
                    if not isinstance(b, dict) or not isinstance(b.get("pairs"), list) or not isinstance(b.get("other"), str):
                        raise ApiError(400, 'body must be {"other": draft_id, "pairs": [...], "checks": [...], "review": "proposed"}')
                    for q in b["pairs"] + list(b.get("checks") or []):
                        if not (isinstance(q, dict) and all(isinstance(q.get(k), list) and len(q[k]) == 2 and all(isinstance(v, (int, float)) for v in q[k]) for k in ("a", "b"))):
                            raise ApiError(400, "each pair needs a:[x,y] and b:[x,y]")
                    return self._json(200, _pi(lambda: PLANS.align(m.group(1), b["other"], b["pairs"][:40], list(b.get("checks") or [])[:40], b.get("review", "proposed"))))
                m = re.fullmatch(r"/api/plan/drafts/([0-9a-f]{12})/(rectify|edit|approve)", p)
                if m:
                    b = self._json_body() if int(self.headers.get("Content-Length") or 0) else {}
                    if not isinstance(b, dict):
                        raise ApiError(400, "body must be a JSON object")
                    if m.group(2) == "rectify":
                        return self._json(200, _pi(lambda: PLANS.rectify(m.group(1), b.get("corners"), b.get("rotation"))))
                    if m.group(2) == "edit":
                        return self._json(200, _pi(lambda: PLANS.update(m.group(1), b)))
                    return self._json(200, _pi(lambda: PLANS.approve(m.group(1), b.get("reviewer"), b.get("venue_name"))))
                return self._err(404, "not found")
            if p == "/api/sessions":
                b = self._json_body()
                if isinstance(b, dict) and set(b) <= {"plan", "simulation"} and "plan" in b:          # an operator-approved floor model version
                    m_ = _pi(lambda: PLANS.plan_manifest(b["plan"]))
                    b = {"manifest": m_, **({"simulation": True} if b.get("simulation") is True else {})}
                return self._json(200, SERVICE.create_session(b))
            if p == "/api/reports":
                return self._json(200, SERVICE.submit_report(self._json_body()))
            if p == "/api/reports/analyze":                 # proposal only — no incident mutation
                return self._json(200, SERVICE.analyze_report(self._json_body()))
            if p == "/api/reports/commit":                  # server rechecks the held proposal and commits it atomically
                return self._json(200, SERVICE.commit_report(self._json_body()))
            m = re.fullmatch(r"/api/sessions/([0-9a-f-]{36})/(assignments|transfer|responder-return)", p)
            if m:
                b = self._json_body() if int(self.headers.get("Content-Length") or 0) else {}
                if not isinstance(b, dict):
                    raise ApiError(400, "body must be a JSON object")
                from app import transfer as TR
                if m.group(2) == "assignments":
                    return self._json(200, SERVICE.assign(m.group(1), b))
                if m.group(2) == "transfer":
                    if not set(b) <= {"expected_op_rev"}:
                        raise ApiError(400, 'body must be {} or {"expected_op_rev": n}')
                    return self._json(200, TR.build(SERVICE, SIGNER, m.group(1), b.get("expected_op_rev")))
                if set(b) != {"code"}:
                    raise ApiError(400, 'body must be {"code": "SRR1...."}')
                return self._json(200, TR.accept_return(SERVICE, m.group(1), b["code"]))
            if p == "/api/assistant":                       # read-only offline assistant (loopback only, not proxied to phones)
                try:
                    b = json.loads(self._body(limit=16_384).decode("utf-8") or "{}")
                except ValueError:
                    raise ApiError(400, "invalid JSON body") from None
                from app import assistant as AS
                if isinstance(b, dict) and (b.get("page") in AS.PAGES) and (b["page"] == "evidence" or b.get("intent") is not None or not isinstance(b.get("session_uuid"), str)):
                    q = b.get("question")                            # page-aware copilot: fixed intents, or a platform question without an incident
                    if b.get("intent") is None and (not isinstance(q, str) or not 1 <= len(q.strip()) <= 600):
                        raise ApiError(422, "question must be 1..600 chars")
                    if b.get("intent") is not None and not isinstance(b["intent"], str):
                        raise ApiError(422, "intent must be a string")
                    return self._json(200, AS.page_answer(SERVICE, b.get("session_uuid"), b["page"], b.get("intent"), q, health(), lang=b.get("lang", "en")), {"Cache-Control": "no-store"})
                if not isinstance(b, dict) or not isinstance(b.get("session_uuid"), str):
                    raise ApiError(400, "session_uuid is required")
                at = b.get("at")
                if at is not None and not (isinstance(at, int) and not isinstance(at, bool) and at >= 0):
                    raise ApiError(400, "at must be a non-negative op_rev integer")
                return self._json(200, AS.answer(SERVICE, b["session_uuid"], b.get("question"), b.get("lang", "en"), use_model=QWEN is not None, at=at))
            m = re.fullmatch(r"/api/sessions/([0-9a-f-]{36})/signoff", p)
            if m:
                raw = self._body(limit=2048).decode("utf-8", "replace").strip()
                try:
                    sb = json.loads(raw) if raw else {}
                except json.JSONDecodeError:
                    raise ApiError(400, "body must be JSON") from None
                if not isinstance(sb, dict) or not set(sb) <= {"reason"}:
                    raise ApiError(400, 'body must be {} or {"reason": "..."}')
                code, doc = SV.signoff(SERVICE, SIGNER, m.group(1), sb.get("reason"))
                return self._json(code, doc)
            r = self._v4_post(p, via_proxy=self.headers.get("X-Sweep-Proxy") == "receiver")
            if r is not None:
                return r
            if p == "/api/manifests/from-image":
                body = json.loads(self._body(limit=8_000_000).decode("utf-8") or "{}")
                try:
                    man, src = FP.from_request(body)
                except FP.EgressBlocked as e:
                    raise ApiError(409, str(e)) from None
                except FP.PlanError as e:
                    raise ApiError(503 if "GEMINI_API_KEY" in str(e) else 422, str(e)) from None
                except OSError as e:
                    raise ApiError(502, f"Gemini unreachable: {e.__class__.__name__}") from None
                return self._json(200, {"manifest": man, "source": src, "zones": len(man["zones"])})
            if p == "/api/cloud/clickhouse/sync":
                b = self._json_body()
                sess = SERVICE.get_session(b.get("session_uuid"))
                require_egress(b)
                try:
                    return self._json(200, CH_CLOUD.sync(STORE.session_events_full(sess.uuid), sess.uuid))
                except OSError as e:
                    raise ApiError(502, f"ClickHouse Cloud unreachable: {e.__class__.__name__}") from None
            if p == "/api/cloud/gemini/drill-analysis":       # after the drill, connected: anonymised revision summary → Gemini review
                b = self._json_body()
                if not isinstance(b, dict) or not set(b) <= {"session_uuid", "allow_egress"}:
                    raise ApiError(400, 'body must be {"session_uuid": "...", "allow_egress": true}')
                require_egress(b)
                st = SERVICE.state(b.get("session_uuid"))
                summary, local_map = GDRILL.build_summary(st, SERVICE.inbox.coordinator_view(st["session_uuid"])["items"])
                try:
                    res = GDRILL.analyze(summary)
                    return self._json(200, {**res, "review": GDRILL.localise(res["review"], local_map), "sent": summary})
                except FP.PlanError as e:
                    raise ApiError(503, str(e)) from None
                except (OSError, KeyError, ValueError) as e:
                    raise ApiError(502, f"Gemini unavailable: {e.__class__.__name__}") from None
            if p == "/api/cloud/gradium/briefing":           # optional after-action briefing, connected mode only
                b = self._json_body()
                sess = SERVICE.get_session(b.get("session_uuid"))
                require_egress(b)
                if not GRADIUM.configured:
                    raise ApiError(503, "GRADIUM_API_KEY is not set: the connected Gradium briefing is unavailable (local Phonon read-back is unaffected)")
                text = after_action_text(sess)
                wav = GRADIUM.synthesize(text)
                if not wav:
                    raise ApiError(502, "Gradium returned no audio")
                return self._send(200, wav, "audio/wav")
            if p == "/api/transcribe":
                if WHISPER is None:
                    raise ApiError(503, "Whisper disabled")
                ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip()
                if ctype != "audio/wav":
                    raise ApiError(415, "Content-Type must be audio/wav")
                data = self._body(limit=45 * 16000 * 2 + 1024)
                try:
                    return self._json(200, WHISPER.transcribe_wav(data))
                except ValueError as e:
                    raise ApiError(422, str(e)) from None
                except RuntimeError as e:
                    raise ApiError(503, str(e)) from None
            return self._err(404, "not found")
        except ApiError as e:
            return self._err(e.status, e.message)


class ConsoleHTTPServer(ThreadingHTTPServer):
    request_queue_size = 256


def warm_demo_voices():
    """Synthesize the 60-second demo's spoken lines once, in the background, when the local voice is ready — so pressing the demo
    plays at once instead of waiting for synthesis. Same cache key as /api/dispatch-tts. Lines are read from the demo script itself."""
    if TTS is None:
        return
    def run():
        import hashlib, time as _t
        for _ in range(600):                                   # up to 10 minutes for Phonon to load
            if TTS.state != "loading":
                break
            _t.sleep(1)
        if TTS.state != "ready":
            return
        try:
            src = (WEB / "atlas" / "demo.js").read_text(encoding="utf-8")
        except OSError:
            return
        lines = re.findall(r"^\s*[a-z][a-z0-9]*: \[\d+, '[a-z]+', '((?:[^'\\]|\\.)+)'\]", src, flags=re.M)
        lines += re.findall(r"^const OPEN_LINE = '((?:[^'\\]|\\.)+)';", src, flags=re.M)
        from app import drill as DR
        lines += [DR.PENDING, DR.PENDING_DISPLAY, "I understood: Babylon A.1: door locked, could not enter, needs a recheck. Is that right?"]
        for text in dict.fromkeys(x.replace("\\'", "'") for x in lines):
            if 1 <= len(text) <= 200:
                TTS.enqueue("dispatch-" + hashlib.sha256(text.encode()).hexdigest()[:16], text)
    threading.Thread(target=run, name="demo-voices", daemon=True).start()


def main():
    warm_static()
    warm_demo_voices()
    srv = ConsoleHTTPServer(("127.0.0.1", PORT), Handler)
    srv.daemon_threads = True
    print(f"SWEEP console on http://127.0.0.1:{PORT}  data={DATA}  ml={'off' if NO_ML else 'on'}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
