"""Serve SWEEP's token-free visitor form and optical encoder on its own LAN port."""
import argparse
import base64
from collections import deque
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from urllib.parse import parse_qsl
from pathlib import Path
import sys
import re
from threading import Lock
import time
from urllib.parse import urlsplit
from uuid import UUID

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app import manifest

SITE = "kalle-code-1og-full"
TEMPLATES = ROOT / "web/door"


def resources(incident, room_ids, relay_enabled=False, *, full_floor=False, radio_url=None):
    plan = manifest.load_preset(SITE)
    fingerprint, _ = manifest.fingerprint(plan)
    if full_floor:
        if room_ids:
            raise ValueError("Select either explicitly named doors or the complete KALLE floor")
        room_ids = [zone["id"] for zone in plan["zones"]]
    allowed = {z["id"]: {"name": z["name"], "slot": z["slot"]} for z in plan["zones"] if z["id"] in room_ids}
    if set(allowed) != set(room_ids):
        raise ValueError("All door room identifiers must be present in the chosen KALLE floor")
    public = {"manifest": fingerprint, "incident": str(UUID(str(incident))), "rooms": allowed, "relay": relay_enabled}
    if radio_url:                                   # the HTTPS voice-first radio (shared visitor entrance only — never a personal token)
        parts = urlsplit(radio_url)
        frag = dict(parse_qsl(parts.fragment))
        if parts.scheme != "https" or not parts.path.endswith("/ptt") or set(frag) - {"join"} or ("join" in frag and not re.fullmatch(r"[a-f0-9]{16}\.[A-Za-z0-9_-]{32}", frag["join"])):
            raise ValueError("--radio-url must be https://<receiver>/ptt, optionally with #join=<visitor entrance>")
        public["radio"] = radio_url
    assets = {
        "/door": ("text/html; charset=utf-8", (TEMPLATES / "index.html").read_bytes()),
        "/door.css": ("text/css; charset=utf-8", (TEMPLATES / "door.css").read_bytes()),
        "/door.js": ("text/javascript; charset=utf-8", (TEMPLATES / "door.js").read_bytes()),
        "/door-codec.js": ("text/javascript; charset=utf-8", (TEMPLATES / "codec.js").read_bytes()),
        "/qr.js": ("text/javascript; charset=utf-8", (ROOT / "node_modules/qrcode-generator/dist/qrcode.js").read_bytes()),
        "/door-data.json": ("application/json; charset=utf-8", json.dumps(public,ensure_ascii=False).encode()),
    }
    return public, assets


class RelayError(Exception):
    def __init__(self, code):
        self.code = code


class RehearsalRelay:
    def __init__(self, port, config):
        self.port = port
        self.config = config
        self.lock = Lock()
        self.arrivals = deque()
        state = self.request("GET", "/api/state?session_uuid=" + config["incident"])
        if (state.get("origin") != "simulation" or state.get("session_uuid") != config["incident"]
                or state.get("manifest_sha256") != config["manifest"]):
            raise ValueError("Anonymous Wi-Fi drill signals require this exact active simulation incident and KALLE manifest")

    def request(self, method, path, data=None):
        connection = HTTPConnection("127.0.0.1", self.port, timeout=4)
        try:
            connection.request(method, path, json.dumps(data).encode() if data else None,
                               {"Content-Type": "application/json", "Accept": "application/json"})
            response = connection.getresponse()
            if response.status != 200:
                raise RelayError(response.status if response.status in (409, 422, 429) else 503)
            result = json.load(response)
            if not isinstance(result, dict):
                raise RelayError(503)
            return result
        except (HTTPException, OSError, ValueError):
            raise RelayError(503) from None
        finally:
            connection.close()

    def submit(self, item):
        if not isinstance(item, dict) or set(item) != {"id", "room", "signal", "issued_ms"}:
            raise RelayError(422)
        room, signal, client_id, issued = (item[k] for k in ("room", "signal", "id", "issued_ms"))
        if (not isinstance(room, str) or room not in self.config["rooms"] or not isinstance(signal, str)
                or signal not in ("help", "person", "smoke", "locked") or type(issued) is not int):
            raise RelayError(422)
        try:
            parsed = UUID(client_id)
            if parsed.version != 4 or str(parsed) != client_id:
                raise ValueError()
        except (ValueError, TypeError, AttributeError):
            raise RelayError(422) from None
        if not -60_000 <= int(time.time()*1000)-issued <= 900_000:
            raise RelayError(409)
        with self.lock:
            now = time.monotonic()
            while self.arrivals and now-self.arrivals[0] >= 60:
                self.arrivals.popleft()
            if len(self.arrivals) >= 600:
                raise RelayError(429)
            self.arrivals.append(now)
        data = {"v": 1, "id": client_id, "incident": self.config["incident"], "manifest": self.config["manifest"],
                "room_slot": self.config["rooms"][room]["slot"], "signal": signal, "issued_ms": issued}
        compact = json.dumps(data, separators=(",", ":")).encode()
        envelope = "SWFR1." + base64.urlsafe_b64encode(compact).decode().rstrip("=")
        recorded = self.request("POST", "/api/optical/intake",
                                {"session_uuid": self.config["incident"], "envelope": envelope, "record": True})
        receipt = recorded.get("receipt", {})
        if (recorded.get("status") != "RECEIVED" or receipt.get("received") is not True
                or not re.fullmatch(r"fr-[a-f0-9]{16}", str(receipt.get("report_id")))):
            raise RelayError(503)
        return {"id": client_id, "received": True, "receipt": receipt["report_id"]}


def handler(assets, relay=None):
    class DoorHandler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            return

        def serve(self, include_body):
            item = assets.get(urlsplit(self.path).path)
            if not item:
                self.send_error(404)
                return
            kind, body = item
            self.send_response(200)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
            self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
            self.end_headers()
            if include_body:
                self.wfile.write(body)

        def do_GET(self):
            self.serve(True)

        def do_HEAD(self):
            self.serve(False)

        def do_POST(self):
            if not relay or self.path != "/drill/signal":
                self.send_error(405)
                return
            if (self.headers.get("Origin") != "http://" + str(self.headers.get("Host"))
                    or self.headers.get("X-Sweep-Drill") != "1"):
                self.send_error(403)
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 256 or self.headers.get_content_type() != "application/json" or self.headers.get("Transfer-Encoding"):
                    raise RelayError(422)
                self.connection.settimeout(3)
                result = json.dumps(relay.submit(json.loads(self.rfile.read(length)))).encode()
            except (ValueError, RecursionError):
                self.send_error(422)
                return
            except RelayError as error:
                self.send_error(error.code)
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(result)))
            self.end_headers()
            self.wfile.write(result)

        def reject(self):
            self.send_error(405)

        do_PUT = reject
        do_PATCH = reject
        do_DELETE = reject

    return DoorHandler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--incident", type=UUID, required=True)
    rooms = parser.add_mutually_exclusive_group()
    rooms.add_argument("--room", action="append", help="Stable room ID; default babylon_a1.")
    rooms.add_argument("--full-floor", action="store_true", help="Serve all 39 canonical KALLE doors from the manifest.")
    parser.add_argument("--bind", default="127.0.0.1", help="Set 0.0.0.0 explicitly for LAN sharing.")
    parser.add_argument("--port", type=int, default=18916)
    parser.add_argument("--radio-url", help="HTTPS voice-first radio shown as a link on the door page: https://<receiver>/ptt[#join=<visitor entrance>].")
    parser.add_argument("--drill-coordinator-port", type=int, help="Opt in to four anonymous training signals to a verified simulation on loopback only.")
    args = parser.parse_args()
    try:
        room_ids = args.room or ([] if args.full_floor else ["babylon_a1"])
        public, files = resources(args.incident, room_ids, args.drill_coordinator_port is not None, full_floor=args.full_floor, radio_url=args.radio_url)
        relay = RehearsalRelay(args.drill_coordinator_port, public) if args.drill_coordinator_port is not None else None
        with ThreadingHTTPServer((args.bind,args.port),handler(files, relay)) as server:
            print(f"Door landing {args.bind}:{server.server_port}. Anonymous training signal bridge: {bool(relay)}", flush=True)
            for room in public["rooms"]:
                print(f"/door#v={public['manifest']}&r={room}", flush=True)
            server.serve_forever()
    except RelayError as error:
        parser.exit(1, f"Coordinator unavailable (HTTP {error.code}). Run without --drill-coordinator-port for optical-only use.\n")
    except (OSError,ValueError) as error:
        parser.exit(1,f"Door setup: {error}\n")
    except KeyboardInterrupt:
        pass

if __name__ == "__main__":
    main()
