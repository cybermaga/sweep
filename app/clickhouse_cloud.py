"""Optional one-way sync of the local chDB journal to ClickHouse Cloud (HTTP interface, after leaving the basement).

Configured only by CLICKHOUSE_HOST (+ CLICKHOUSE_USER / CLICKHOUSE_PASSWORD, CLICKHOUSE_PORT default 8443).
Without it the console reports 'Local Embedded chDB Mode (100% Offline)' and never opens a socket.
Rows are sent as JSONEachRow bodies; the SQL text is constant (no row value ever becomes SQL).
"""
from __future__ import annotations

from . import safehttp

import base64
import json
import os
import urllib.parse
import urllib.error  # noqa: F401  (HTTPError raised by safehttp)
import urllib.parse  # noqa: F401

DDL = ("CREATE TABLE IF NOT EXISTS sweep_events (session_uuid String, seq UInt64, report_id String, created_at String, "
       "source String, engine String, transcript String, result_json String) ENGINE = MergeTree ORDER BY (session_uuid, seq)")
INSERT = "INSERT INTO sweep_events FORMAT JSONEachRow"


class ClickHouseCloud:
    def __init__(self, env=None):
        env = env if env is not None else os.environ
        self.host = env.get("CLICKHOUSE_HOST") or None
        self.port = int(env.get("CLICKHOUSE_PORT") or 8443)
        self.user = env.get("CLICKHOUSE_USER") or "default"
        self.password = env.get("CLICKHOUSE_PASSWORD") or ""
        self.scheme = env.get("CLICKHOUSE_SCHEME") or "https"

    @property
    def configured(self) -> bool:
        return bool(self.host)

    def status(self) -> dict:
        if not self.configured:
            return {"state": "off", "mode": "Local Embedded chDB Mode (100% Offline)"}
        return {"state": "ready", "mode": f"ClickHouse Cloud sync available → {self.host}:{self.port}"}

    def _post(self, query: str, body: bytes = b"") -> bytes:
        url = f"{self.scheme}://{self.host}:{self.port}/?" + urllib.parse.urlencode({"query": query})
        auth = base64.b64encode(f"{self.user}:{self.password}".encode()).decode()
        with safehttp.fetch("POST", url, data=body, headers={"Authorization": f"Basic {auth}"}, timeout=20,
                            allowed_hosts=[self.host] if self.scheme == "https" else None) as r:
            return r.read()

    def sync(self, rows: list[dict], session_uuid: str) -> dict:
        if not self.configured:
            return {"synced": 0, "mode": "Local Embedded chDB Mode (100% Offline)", "detail": "CLICKHOUSE_HOST not set — nothing sent"}
        self._post(DDL)
        payload = "\n".join(json.dumps({"session_uuid": session_uuid, "seq": int(r["seq"]), "report_id": r["report_id"],
                                        "created_at": r["created_at"], "source": r["source"], "engine": r["engine"],
                                        "transcript": r["transcript"], "result_json": r["result_json"]}, ensure_ascii=False) for r in rows)
        if payload:
            self._post(INSERT, payload.encode())
        return {"synced": len(rows), "mode": f"ClickHouse Cloud {self.host}", "detail": "sweep_events"}
