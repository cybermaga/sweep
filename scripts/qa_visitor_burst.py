"""Check one visitor entrance and 300 structured signals through the actual HTTPS receiver.

Uses temporary test credentials, ports and storage; never touches a running incident or model.
Run from the repository root: python3 scripts/qa_visitor_burst.py
"""

import contextlib
import json
import os
import socket
import ssl
import statistics
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def run():
    with tempfile.TemporaryDirectory(prefix="sweep-visitor-qa-") as tmp, contextlib.ExitStack() as cleanup:
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            receiver_port = probe.getsockname()[1]
        os.environ.update(SWEEP_DATA=tmp, SWEEP_NO_ML="1", SWEEP_VISION_WARMUP="0",
                          SWEEP_RECEIVER_PORT=str(receiver_port), SWEEP_TLS_DIR=tmp)
        from app import server

        class QuietHandler(server.Handler):
            def log_message(self, *_):
                pass

        console = server.ConsoleHTTPServer(("127.0.0.1", 0), QuietHandler)
        threading.Thread(target=console.serve_forever, daemon=True).start()
        cleanup.callback(server.STORE.close)
        cleanup.callback(console.server_close)
        cleanup.callback(console.shutdown)
        os.environ["SWEEP_CONSOLE_PORT"] = str(console.server_port)
        cert = str(Path(tmp) / "server.pem")
        subprocess.run(["openssl", "req", "-x509", "-days", "1", "-newkey", "rsa:2048", "-nodes",
                        "-subj", "/CN=localhost", "-keyout", str(Path(tmp) / "server.key"), "-out", cert],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
        proc = subprocess.Popen([sys.executable, "-m", "app.receiver_server"], cwd=ROOT,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cleanup.callback(proc.wait, 5)
        cleanup.callback(proc.terminate)
        ctx = ssl.create_default_context(cafile=cert)
        receiver = f"https://localhost:{receiver_port}"
        base = f"http://127.0.0.1:{console.server_port}"

        def post(host, path, data, headers=None):
            req = urllib.request.Request(host + path, data=json.dumps(data).encode(),
                                         headers={"Content-Type": "application/json", **(headers or {})})
            with urllib.request.urlopen(req, context=ctx, timeout=20) as response:
                return json.load(response)

        for _ in range(100):
            try:
                with urllib.request.urlopen(receiver + "/receive", context=ctx, timeout=1):
                    break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError("temporary receiver did not start")
        session = post(base, "/api/sessions", {"preset": "kalle-code-1og-full"})["session_uuid"]
        link = post(base, "/api/field/visitor-links", {"session_uuid": session})

        def join(i):
            return post(receiver, "/api/field/visitor-join", {"entry_token": link["entry_token"], "client_nonce": f"{i:032x}"})

        def submit(i):
            guest = join(i)
            if not (guest["role"] == "occupant"):
                raise RuntimeError('check failed: guest["role"] == "occupant"')
            signal = ("help", "smoke", "locked", "outside")[i % 4]
            data = {"signal": signal, "room_slot": None if signal == "outside" else i % 39}
            headers = {"X-Field-Token": guest["token"], "X-Idem-Key": f"signal-{i:04d}"}
            start = time.monotonic()
            receipt = post(receiver, "/api/field/upload", data, headers)
            elapsed = time.monotonic() - start
            if not (receipt["received"]):
                raise RuntimeError('check failed: receipt["received"]')
            if i == 0:
                if not (join(i)["token"] == guest["token"]):
                    raise RuntimeError('check failed: join(i)["token"] == guest["token"]')
                retry = post(receiver, "/api/field/upload", data, headers)
                if not (retry["duplicate"] and retry["report_id"] == receipt["report_id"]):
                    raise RuntimeError('check failed: retry["duplicate"] and retry["report_id"] == receipt["report_id"]')
            return signal, elapsed, receipt["report_id"], guest["token"]

        start = time.monotonic()
        with ThreadPoolExecutor(max_workers=32) as pool:
            rows = list(pool.map(submit, range(300)))
        elapsed = time.monotonic() - start
        if not (len({r[2] for r in rows}) == len({r[3] for r in rows}) == 300):
            raise RuntimeError('check failed: len({r[2] for r in rows}) == len({r[3] for r in rows}) == 300')
        stored = len(list((Path(tmp) / "inbox" / session).glob("*.json")))
        revision = server.SERVICE.sessions[session].op_rev
        if not (stored == 300 and revision == 0):
            raise RuntimeError('check failed: stored == 300 and revision == 0')
        post(base, "/api/field/visitor-links/" + link["entry_id"] + "/revoke", {"session_uuid": session})
        try:
            join(0)
        except urllib.error.HTTPError as refused:
            if not (refused.code == 401):
                raise RuntimeError('check failed: refused.code == 401')
        else:
            raise AssertionError("revoked invitation accepted a join")

        times = [r[1] for r in rows]
        urgent = sorted(r[1] for r in rows if r[0] == "help")
        return {"http_clients": 32, "shared_links": 1, "occupant_credentials": 300, "persisted": stored,
                "elapsed_seconds": round(elapsed, 2), "post_p50_ms": round(statistics.median(times) * 1000),
                "post_p95_ms": round(sorted(times)[284] * 1000), "help_post_p95_ms": round(urgent[71] * 1000),
                "op_revision": revision, "retry_same_receipt": True, "closed_to_new_joins": True,
                "network": "localhost TLS only; synthetic structured reports; ML disabled"}


if __name__ == "__main__":
    print(json.dumps(run(), indent=2))
