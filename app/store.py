"""ClickHouse chDB journal with a single owner thread.

All reads and writes go through one worker thread and one chdb Session, so the
database has exactly one owner inside the process. Every value is passed as a
typed query parameter ({name:Type}); report text never becomes SQL.
"""
from __future__ import annotations

import json
import queue
import threading
from concurrent.futures import Future

from chdb import session as chs

SCHEMA = [
    """CREATE TABLE IF NOT EXISTS sessions (
        session_uuid String, session_id UInt8, manifest_sha256 String, site_hash UInt16,
        manifest_json String, created_at DateTime64(3, 'UTC'), origin String
    ) ENGINE = MergeTree ORDER BY (created_at, session_uuid)""",
    """CREATE TABLE IF NOT EXISTS events (
        session_uuid String, seq UInt64, report_id String, created_at DateTime64(3, 'UTC'),
        source String, engine String, outcome String, content_hash String,
        transcript String, result_json String
    ) ENGINE = MergeTree ORDER BY (session_uuid, seq)""",
    """CREATE TABLE IF NOT EXISTS rejected_reports (
        session_uuid String, report_id String, created_at DateTime64(3, 'UTC'),
        source String, engine String, outcome String, content_hash String,
        transcript String, issue String, result_json String
    ) ENGINE = MergeTree ORDER BY (created_at, report_id)""",
    """CREATE TABLE IF NOT EXISTS signoffs (
        session_uuid String, created_at DateTime64(3, 'UTC'), decision String, chain_sha256 String, document String
    ) ENGINE = MergeTree ORDER BY (session_uuid, created_at)""",
    """CREATE TABLE IF NOT EXISTS field_reports (
        session_uuid String, created_at DateTime64(3, 'UTC'), role String, device_id String, transcript String,
        outcome String, bucket String, detail String
    ) ENGINE = MergeTree ORDER BY (session_uuid, created_at)""",
]
REVOKE_REASONS = "('REVOKED_LOCKED', 'REVOKED', 'CROSS_STEWARD_CONFLICT')"


class Store:
    def __init__(self, path: str):
        self.path = path
        self._q: queue.Queue = queue.Queue()
        self._ready = threading.Event()
        self._err: Exception | None = None
        self._t = threading.Thread(target=self._run, name="chdb-owner", daemon=True)
        self._t.start()
        self._ready.wait(60)
        if self._err:
            raise self._err

    def _run(self):
        try:
            self._s = chs.Session(self.path)
            for ddl in SCHEMA:
                self._s.query(ddl)
        except Exception as e:  # noqa: BLE001
            self._err = e
            self._ready.set()
            return
        self._ready.set()
        while True:
            item = self._q.get()
            if item is None:
                break
            fn, fut = item
            try:
                fut.set_result(fn(self._s))
            except Exception as e:  # noqa: BLE001
                fut.set_exception(e)
        self._s.close()

    def _call(self, fn, timeout: float = 30):
        fut: Future = Future()
        self._q.put((fn, fut))
        return fut.result(timeout)

    def close(self):
        self._q.put(None)
        self._t.join(10)

    # ---------------- primitives ----------------
    def query_rows(self, sql: str, params: dict | None = None) -> list[dict]:
        def fn(s):
            r = s.query(sql, "JSONEachRow", params=params or {})
            text = r.bytes().decode("utf-8") if r is not None else ""
            return [json.loads(line) for line in text.splitlines() if line.strip()]
        return self._call(fn)

    def execute(self, sql: str, params: dict | None = None):
        return self._call(lambda s: s.query(sql, "CSV", params=params or {}))

    def ping(self) -> bool:
        return self.query_rows("SELECT 1 AS ok")[0]["ok"] == 1

    # ---------------- domain ----------------
    def insert_session(self, row: dict):
        self.execute(
            "INSERT INTO sessions SELECT {u:String}, {sid:UInt8}, {sha:String}, {sh:UInt16}, {mj:String}, "
            "parseDateTime64BestEffort({ts:String}, 3, 'UTC'), {origin:String}",
            {"u": row["session_uuid"], "sid": row["session_id"], "sha": row["manifest_sha256"],
             "sh": row["site_hash"], "mj": row["manifest_json"], "ts": row["created_at"], "origin": row["origin"]})

    def insert_event(self, row: dict):
        self.execute(
            "INSERT INTO events SELECT {u:String}, {seq:UInt64}, {rid:String}, "
            "parseDateTime64BestEffort({ts:String}, 3, 'UTC'), {src:String}, {eng:String}, {out:String}, "
            "{h:String}, {tr:String}, {rj:String}",
            {"u": row["session_uuid"], "seq": row["seq"], "rid": row["report_id"], "ts": row["created_at"],
             "src": row["source"], "eng": row["engine"], "out": row["outcome"], "h": row["content_hash"],
             "tr": row["transcript"], "rj": row["result_json"]})

    def insert_rejected(self, row: dict):
        self.execute(
            "INSERT INTO rejected_reports SELECT {u:String}, {rid:String}, "
            "parseDateTime64BestEffort({ts:String}, 3, 'UTC'), {src:String}, {eng:String}, {out:String}, "
            "{h:String}, {tr:String}, {iss:String}, {rj:String}",
            {"u": row["session_uuid"], "rid": row["report_id"], "ts": row["created_at"], "src": row["source"],
             "eng": row["engine"], "out": row["outcome"], "h": row["content_hash"], "tr": row["transcript"],
             "iss": row["issue"] or "", "rj": row["result_json"]})

    def all_sessions(self) -> list[dict]:
        return self.query_rows("SELECT session_uuid, session_id, manifest_sha256, site_hash, manifest_json, "
                               "toString(created_at) AS created_at, origin FROM sessions ORDER BY created_at, session_uuid")

    def all_events(self) -> list[dict]:
        return self.query_rows("SELECT session_uuid, seq, report_id, source, engine, outcome, content_hash, "
                               "transcript, result_json, toString(created_at) AS created_at FROM events ORDER BY session_uuid, seq")

    def all_rejected_keys(self) -> list[dict]:
        return self.query_rows("SELECT report_id, content_hash, result_json FROM rejected_reports")

    def session_events(self, session_uuid: str) -> list[dict]:
        return self.query_rows("SELECT seq, report_id, source, engine, transcript, result_json, "
                               "toString(created_at) AS created_at FROM events WHERE session_uuid = {u:String} "
                               "ORDER BY seq", {"u": session_uuid})

    # ---------------- analytics (OLAP over the MergeTree journal; typed parameters only) ----------------
    def analytics(self, session_uuid: str) -> dict:
        acc = self.query_rows(
            "SELECT count() AS accepted_reports, countIf(engine = 'qwen') AS qwen_reports, countIf(engine = 'rules') AS rules_reports, "
            "sum(arraySum(arrayMap(f -> length(arrayFilter(c -> JSONExtractString(c, 'reason') IN " + REVOKE_REASONS + ", "
            "JSONExtractArrayRaw(f, 'changes'))), JSONExtractArrayRaw(result_json, 'frames')))) AS revocations_caught, "
            "sum(arraySum(arrayMap(f -> length(JSONExtractArrayRaw(f, 'changes')), JSONExtractArrayRaw(result_json, 'frames')))) AS zone_changes, "
            "toString(min(created_at)) AS first_at, toString(max(created_at)) AS last_at "
            "FROM events WHERE session_uuid = {u:String}", {"u": session_uuid})[0]
        rej = self.query_rows(
            "SELECT count() AS rejected_total, countIf(outcome = 'NEEDS_REVIEW') AS rejected_unsafe, countIf(outcome = 'NO_CHANGE') AS no_change "
            "FROM rejected_reports WHERE session_uuid = {u:String}", {"u": session_uuid})[0]
        timeline = self.query_rows(
            "SELECT seq, engine, source, transcript, toString(created_at) AS created_at FROM events "
            "WHERE session_uuid = {u:String} ORDER BY seq DESC LIMIT 12", {"u": session_uuid})
        blocked = self.query_rows(
            "SELECT outcome, issue, transcript, toString(created_at) AS created_at FROM rejected_reports "
            "WHERE session_uuid = {u:String} ORDER BY created_at DESC LIMIT 6", {"u": session_uuid})
        return {**{k: int(v) if str(v).isdigit() else v for k, v in acc.items()}, **{k: int(v) for k, v in rej.items()},
                "timeline": timeline, "blocked": blocked}

    def insert_signoff(self, row: dict):
        self.execute("INSERT INTO signoffs SELECT {u:String}, parseDateTime64BestEffort({ts:String}, 3, 'UTC'), {d:String}, {h:String}, {doc:String}",
                     {"u": row["session_uuid"], "ts": row["created_at"], "d": row["decision"], "h": row["chain_sha256"], "doc": row["document"]})

    def signoff_counts(self, session_uuid: str) -> dict:
        return self.query_rows("SELECT countIf(decision IN ('BLOCKED', 'INCOMPLETE_SWEEP_WARNING')) AS blocked, "
                               "countIf(decision IN ('CERTIFIED', 'CLEARANCE_CERTIFIED')) AS certified, "
                               "countIf(decision = 'OVERRIDE_WITH_EXCEPTIONS') AS override "
                               "FROM signoffs WHERE session_uuid = {u:String}", {"u": session_uuid})[0]

    def session_events_full(self, session_uuid: str) -> list[dict]:
        return self.query_rows("SELECT seq, report_id, source, engine, transcript, result_json, toString(created_at) AS created_at "
                               "FROM events WHERE session_uuid = {u:String} ORDER BY seq", {"u": session_uuid})

    def rejected_for(self, session_uuid: str) -> list[dict]:
        return self.query_rows("SELECT report_id, outcome, issue, transcript, toString(created_at) AS created_at FROM rejected_reports "
                               "WHERE session_uuid = {u:String} ORDER BY created_at", {"u": session_uuid})

    def signoffs_for(self, session_uuid: str) -> list[dict]:
        return self.query_rows("SELECT decision, document, toString(created_at) AS created_at FROM signoffs "
                               "WHERE session_uuid = {u:String} ORDER BY created_at", {"u": session_uuid})

    # ---------------- v5.1 Gate 5 · session record rollup (real chDB SQL; constant strings + typed parameters only)
    def session_record_sql(self, session_uuid: str) -> dict:
        acc = self.query_rows(
            "SELECT count() AS accepted_reports, "
            "sum(arraySum(arrayMap(f -> length(arrayFilter(c -> JSONExtractString(c, 'reason') IN " + REVOKE_REASONS + ", "
            "JSONExtractArrayRaw(f, 'changes'))), JSONExtractArrayRaw(result_json, 'frames')))) AS revocations, "
            "sum(arraySum(arrayMap(f -> length(JSONExtractArrayRaw(f, 'changes')), JSONExtractArrayRaw(result_json, 'frames')))) AS zone_changes "
            "FROM events WHERE session_uuid = {u:String}", {"u": session_uuid})[0]
        rej = self.query_rows(
            "SELECT count() AS rejected_total, countIf(outcome = 'NEEDS_REVIEW') AS needs_review, countIf(outcome = 'NO_CHANGE') AS no_change "
            "FROM rejected_reports WHERE session_uuid = {u:String}", {"u": session_uuid})[0]
        rsp = self.query_rows(
            "SELECT countIf(outcome = 'RESPONDER_REPORT_PENDING') AS responder_reports, countIf(outcome = 'RESPONDER_REPORT_CONFIRMED') AS confirmed, "
            "countIf(outcome = 'RESPONDER_REPORT_DISMISSED') AS dismissed FROM field_reports WHERE session_uuid = {u:String}", {"u": session_uuid})[0]
        decisions = self.query_rows(
            "SELECT p.rid AS responder_id, toString(p.t) AS pending_at, toString(d.t) AS decided_at, d.o AS decision, "
            "dateDiff('millisecond', p.t, d.t) / 1000 AS latency_s FROM "
            "(SELECT JSONExtractString(detail, 'responder_id') AS rid, min(created_at) AS t FROM field_reports "
            " WHERE session_uuid = {u:String} AND outcome = 'RESPONDER_REPORT_PENDING' GROUP BY rid) AS p "
            "INNER JOIN (SELECT JSONExtractString(detail, 'responder_id') AS rid, min(created_at) AS t, any(outcome) AS o FROM field_reports "
            " WHERE session_uuid = {u:String} AND outcome IN ('RESPONDER_REPORT_CONFIRMED', 'RESPONDER_REPORT_DISMISSED') GROUP BY rid) AS d "
            "ON p.rid = d.rid ORDER BY pending_at", {"u": session_uuid})
        lat = [float(d["latency_s"]) for d in decisions if d["decision"] == "RESPONDER_REPORT_CONFIRMED"]
        n = lambda r: {k: int(v) for k, v in r.items()}                                                    # noqa: E731
        return {**n(acc), **n(rej), "responders": {**n(rsp), "pending": int(rsp["responder_reports"]) - int(rsp["confirmed"]) - int(rsp["dismissed"])},
                "avg_confirm_latency_s": round(sum(lat) / len(lat), 3) if lat else None,
                "responder_decisions": [{**d, "latency_s": round(float(d["latency_s"]), 3)} for d in decisions]}

    # ---------------- Round 11 · occupant / warden field reports (anti-panic filter, quorum, triage)
    def insert_field_report(self, row: dict):
        self.execute("INSERT INTO field_reports SELECT {u:String}, parseDateTime64BestEffort({ts:String}, 3, 'UTC'), {r:String}, {d:String}, "
                     "{t:String}, {o:String}, {b:String}, {x:String}",
                     {"u": row["session_uuid"], "ts": row["created_at"], "r": row["role"], "d": row["device_id"], "t": row["transcript"],
                      "o": row["outcome"], "b": row["bucket"], "x": row["detail"]})

    def all_field_reports(self) -> list[dict]:
        """v9: chronological replay source for protocol / phase / checklist / responder state after a restart."""
        return self.query_rows("SELECT session_uuid, role, device_id, transcript, outcome, bucket, detail, toString(created_at) AS created_at "
                               "FROM field_reports WHERE outcome IN ('PROTOCOL_SET', 'PREVENTION_CHECK', 'RESPONDER_REPORT_PENDING', 'ASSIGNMENT_SET', 'TRANSFER_PREPARED', "
                               "'RESPONDER_REPORT_CONFIRMED', 'RESPONDER_REPORT_DISMISSED') ORDER BY created_at, session_uuid")

    def field_reports(self, session_uuid: str) -> list[dict]:
        return self.query_rows("SELECT role, device_id, transcript, outcome, bucket, detail, toString(created_at) AS created_at "
                               "FROM field_reports WHERE session_uuid = {u:String} ORDER BY created_at", {"u": session_uuid})
