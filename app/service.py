"""Session + report service: the only path that mutates state.

transcript -> phases -> extractor (rules | qwen) -> verifier -> reducer -> chDB -> frames.
State in memory is a cache rebuilt from the chDB journal at start-up.
"""
from __future__ import annotations

import copy
import datetime as dt
import hashlib
import json
import threading
import time
import uuid
from dataclasses import dataclass, field

import re

from . import codec, lexicon as L, pipeline as P, topology as T
from . import operational_profiles as OP, opstate as OS
from .hazards import hazard_of
from .manifest import PRESET_IDS, SUPERSEDED_PRESETS, ManifestError, fingerprint, load_preset, validate

NUM_WORDS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
             "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen",
             "Nineteen", "Twenty"]
SOURCES = {"mic", "demo", "typed", "warden", "occupant", "triage"}
CALLSIGN_RE = re.compile(r"[A-Za-z0-9 _-]{1,24}")
CTRL_RE = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")
ENGINES = {"qwen", "rules"}


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


class UnresolvedHelpError(ApiError):
    pending_help = True


def _iso_ts(v) -> float | None:
    """Journal timestamp -> unix seconds (naive values are UTC, as written by now_iso)."""
    import datetime as _dt
    try:
        d = _dt.datetime.fromisoformat(str(v).replace("Z", "+00:00").replace(" ", "T"))
        return (d if d.tzinfo else d.replace(tzinfo=_dt.timezone.utc)).timestamp()
    except (TypeError, ValueError):
        return None


def norm_iso(v) -> str | None:
    """chDB 'YYYY-MM-DD HH:MM:SS.fff' or ISO -> the console's canonical '...T...Z' (identical before and after a restart)."""
    t = _iso_ts(v)
    if t is None:
        return v
    return dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def blank_axes() -> dict:
    return {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"}


@dataclass
class Session:
    uuid: str
    session_id: int
    manifest: dict
    sha: str
    site_hash: int
    origin: str
    created_at: str
    state: dict = field(default_factory=dict)
    revision: int = 0
    revision_seq: int = 0
    seq: int = 0                      # events written
    group: list = field(default_factory=list)
    last_frame: dict | None = None
    last_rev_of_slot: dict = field(default_factory=dict)
    clear_by: dict = field(default_factory=dict)      # slot -> callsign that last reported it clear
    confidence: dict = field(default_factory=dict)    # slot -> last model confidence
    slot_observed_ts: dict = field(default_factory=dict)  # v5.1: slot -> unix time of the last state change (observation age in 0x05)
    n_ops: int = 0                    # v9: accepted non-report mutations (protocol, phase, checklist, responder decisions)
    hazards: dict = field(default_factory=dict)       # v9: slot -> "SMOKE" (compat view of facts[slot]["smoke"])
    facts: dict = field(default_factory=dict)         # v10: slot -> independent smoke / door facts with evidence (opstate)
    history: list = field(default_factory=list)       # v10: committed operational snapshots (replay source)
    assignments: dict = field(default_factory=dict)   # v10: assignment id -> manual coordination record
    slot_op_rev: dict = field(default_factory=dict)   # v10: slot -> op_rev of its last committed observation change
    person_op_rev: dict = field(default_factory=dict) # v10: slot -> op_rev of its latest person-inside statement
    profile: dict | None = None                       # v10: explicit operational profile bound to this manifest hash

    @property
    def op_rev(self) -> int:
        """Monotonic operational revision: every accepted report frame and every operational mutation advances it."""
        return self.revision + self.n_ops

    @property
    def n(self) -> int:
        return len(self.manifest["zones"])

    def no_report(self, state: dict | None = None) -> int:
        st = state if state is not None else self.state
        return sum(1 for s in st.values() if s["inspection_status"] == "NO_REPORT")

    def zones_list(self, state: dict | None = None) -> list[dict]:
        st = state if state is not None else self.state
        return [{"slot": s, **st[s]} for s in sorted(st)]


def _num(n: int) -> str:
    return NUM_WORDS[n] if 0 <= n < len(NUM_WORDS) else str(n)


class Service:
    def __init__(self, store, qwen_extract=None, tts=None, transcribe_wav=None):
        self.store = store
        self.qwen_extract = qwen_extract
        self.tts = tts
        self.lock = threading.RLock()
        self.sessions: dict[str, Session] = {}
        self.order: list[str] = []
        self.reports: dict[str, tuple[str, dict]] = {}   # report_id -> (content_hash, result)
        self._lex: dict[str, L.Lexicon] = {}
        from pathlib import Path as _P
        from .inbox import Inbox
        self.transcribe_wav = transcribe_wav
        import tempfile as _tf
        self.inbox = Inbox(self, (_P(store.path).parent / "inbox") if getattr(store, "path", None) else _P(_tf.mkdtemp(prefix="sweep-inbox-")), resume=False)
        from .checkins import Checkins
        self.checkins = Checkins(self.inbox.base)
        self.signer = None                       # set by the server: Ed25519 key for audits and 0x03 broadcasts
        from .field import Field
        from .protocols import Protocols
        self.field = Field(self)
        self.protocols = Protocols(self)
        self.proposals: dict[str, dict] = {}            # v10: server-held report proposals (token -> proposal)
        self.assignment_requests: dict[str, tuple] = {} # v10: request_id -> (assignment id, state) for idempotent retries
        self.transfers: dict[str, dict] = {}            # v10: session -> {0x05 frame sha256: {op_rev, issued}} issued by this console
        self._rebuild()
        self.inbox.resume_pending()

    # ------------------------------------------------------------ rebuild
    def _rebuild(self):
        for row in self.store.all_sessions():
            m = validate(json.loads(row["manifest_json"]))
            s = Session(row["session_uuid"], int(row["session_id"]), m, row["manifest_sha256"],
                        int(row["site_hash"]), row["origin"], row["created_at"])
            s.state = {z["slot"]: blank_axes() for z in m["zones"]}
            self.sessions[s.uuid] = s
            self.order.append(s.uuid)
        for s in self.sessions.values():
            s.profile = OP.load_for(s.manifest, s.sha)
            self.checkpoint(s, "start", "Simulation incident opened" if s.origin == "simulation" else "Incident opened", norm_iso(s.created_at))
        # v10: one chronological replay of report events and operational field events -> identical op_rev + history after restart
        items = []
        for k, ev in enumerate(self.store.all_events()):
            items.append((_iso_ts(ev.get("created_at")) or 0.0, 0, k, ev))
        try:
            frs = self.store.all_field_reports()
        except AttributeError:
            frs = []
        for k, r in enumerate(frs):
            items.append((_iso_ts(r.get("created_at")) or 0.0, 1, k, r))
        items.sort(key=lambda x: (x[0], x[1], x[2]))
        for _, kind, _, row in items:
            s = self.sessions.get(row["session_uuid"])
            if s is None:
                continue
            if kind == 0:
                res = json.loads(row["result_json"])
                self._apply_result(s, res, int(row["seq"]), at=_iso_ts(row.get("created_at")), report_id=row["report_id"], at_iso=norm_iso(row.get("created_at")))
                self.reports[row["report_id"]] = (row["content_hash"], res)
                self.checkpoint(s, "report", (row.get("transcript") or "")[:80] or "Report", norm_iso(row.get("created_at")))
            else:
                self._replay_field(s, row)
        for r in self.store.all_rejected_keys():
            self.reports[r["report_id"]] = (r["content_hash"], json.loads(r["result_json"]))

    def _replay_field(self, s: "Session", r: dict):
        """v9/v10: replay protocol / phase / checklist / responder / assignment events (chDB field_reports)."""
        if True:
            try:
                d = json.loads(r["detail"] or "{}")
            except ValueError:
                d = {}
            o = r["outcome"]
            label = (r.get("transcript") or o)[:80]
            if o == "PROTOCOL_SET":
                self.protocols.restore_set(s, d.get("protocol"), d.get("phase")); s.n_ops += 1
            elif o == "PREVENTION_CHECK":
                self.protocols.restore_check(s, d.get("item"), bool(d.get("done"))); s.n_ops += 1
            elif o == "RESPONDER_REPORT_PENDING" and d.get("responder_id"):
                slot = d.get("slot")
                self.field.responders.setdefault(s.uuid, []).insert(0, {
                    "id": d["responder_id"], "slot": slot, "name": s.manifest["zones"][slot]["name"] if isinstance(slot, int) and 0 <= slot < s.n else "room not stated",
                    "transcript": r["transcript"], "device_id": r["device_id"], "since": _iso_ts(r["created_at"]) or 0, "since_iso": r["created_at"], "status": "PENDING",
                    **({"binding": d["binding"]} if d.get("binding") else {}), "received_op_rev": s.op_rev})
                if d.get("binding") and d["binding"].get("request_id"):
                    self.field.return_ids.setdefault(s.uuid, {})[d["binding"]["request_id"]] = d["responder_id"]
                s.n_ops += 1
            elif o in ("RESPONDER_REPORT_CONFIRMED", "RESPONDER_REPORT_DISMISSED"):
                for it in self.field.responders.get(s.uuid, []):
                    if it["id"] == d.get("responder_id"):
                        it["status"] = "CONFIRMED" if o.endswith("CONFIRMED") else "DISMISSED"
                        if it["status"] == "CONFIRMED":
                            it["confirmed_iso"] = r["created_at"]
                s.n_ops += 1
            elif o == "TRANSFER_PREPARED" and d.get("frame_sha256"):
                self.transfers.setdefault(s.uuid, {})[d["frame_sha256"]] = {"op_rev": d.get("op_rev"), "issued": d.get("issued")}
                return
            elif o == "ASSIGNMENT_SET" and isinstance(d.get("assignment"), dict):
                a = d["assignment"]
                s.assignments[a["id"]] = a
                if d.get("request_id"):
                    self.assignment_requests[d["request_id"]] = (a["id"], a["state"])
                s.n_ops += 1
            else:
                return
            self.checkpoint(s, o.lower(), label, norm_iso(r.get("created_at")))

    def bump_op(self, s: Session):
        s.n_ops += 1

    def checkpoint(self, s: Session, kind: str, label: str, at: str | None = None):
        """v10: store the complete committed operational snapshot at this op_rev (replay reads exactly this)."""
        st = self.protocols.get(s)
        mode, phase = self.protocols.mode(s)
        pending = [{"id": r["id"], "slot": r["slot"], "name": r["name"], "transcript": r["transcript"], "since_iso": r["since_iso"],
                    "binding": r.get("binding"), "received_op_rev": r.get("received_op_rev")}
                   for r in self.field.responders.get(s.uuid, []) if r["status"] == "PENDING"]
        snap = OS.make_snapshot(s, mode, phase, set(st["done"]) if st else set(), s.assignments, pending, kind, label, at or now_iso())
        if s.history and s.history[-1]["op_rev"] == snap["op_rev"]:
            s.history[-1] = snap
        else:
            s.history.append(snap)
        del s.history[:-4000]

    def _apply_result(self, s: Session, res: dict, seq: int, at: float | None = None, report_id: str | None = None, at_iso: str | None = None):
        touched, persons = set(), set()
        for fr in res["frames"]:
            for z in fr["zones"]:
                s.state[z["slot"]] = {"inspection_status": z["inspection_status"], "door_access": z["door_access"]}
            for ch in fr["changes"]:
                if ch["before"] != ch["after"]:
                    s.last_rev_of_slot[ch["slot"]] = fr["revision"]
                    s.slot_observed_ts[ch["slot"]] = at if at is not None else time.time()
                if ch["after"]["inspection_status"] == "REPORTED_CLEAR":
                    s.clear_by[ch["slot"]] = ch.get("callsign")
                else:
                    s.clear_by.pop(ch["slot"], None)
                if ch.get("confidence"):
                    s.confidence[ch["slot"]] = ch["confidence"]
                OS.apply_change_facts(s.facts, ch, report_id, at_iso, ch.get("callsign"))     # v10: independent smoke / door facts
                touched.add(ch["slot"])
                if ch["after"]["inspection_status"] == "PERSON_INSIDE":
                    persons.add(ch["slot"])
            s.revision, s.revision_seq, s.session_id = fr["revision"], fr["revision_seq"], fr["session_id"]
            s.last_frame = fr
        s.group = res.get("_focus_group", s.group)
        s.seq = seq
        s.hazards = {k: "SMOKE" for k, f in s.facts.items() if f.get("smoke")}           # compat view: a generic clear never erases smoke
        for sl in touched:
            s.slot_op_rev[sl] = s.op_rev
        for sl in persons:
            s.person_op_rev[sl] = s.op_rev

    def lexicon(self, s: Session) -> L.Lexicon:
        if s.sha not in self._lex:
            self._lex[s.sha] = L.Lexicon(s.manifest)
        return self._lex[s.sha]

    # ------------------------------------------------------------ venues / sessions
    def venues(self) -> list[dict]:
        out, seen = [], set()
        for pid in PRESET_IDS:
            m = load_preset(pid)
            sha, sh = fingerprint(m)
            seen.add(sha)
            if pid in SUPERSEDED_PRESETS:
                continue
            out.append({"kind": "preset", "id": pid, "name": m["name"], "manifest_sha256": sha,
                        "site_hash": f"0x{sh:04x}", "zones": len(m["zones"])})
        for u in self.order:
            s = self.sessions[u]
            if s.sha not in seen:
                seen.add(s.sha)
                out.append({"kind": "import", "id": s.manifest["site_id"], "name": s.manifest["name"],
                            "manifest_sha256": s.sha, "site_hash": f"0x{s.site_hash:04x}", "zones": s.n})
        return out

    def create_session(self, body: dict) -> dict:
        sim = isinstance(body, dict) and body.get("simulation") is True           # v10: an armed rehearsal incident (labelled simulation)
        if sim:
            body = {k: v for k, v in body.items() if k != "simulation"}
        if not isinstance(body, dict) or len(body) != 1 or not ({"preset"} == set(body) or {"manifest"} == set(body)):
            raise ApiError(400, 'body must be exactly {"preset": id} or {"manifest": {...}} (+ optional "simulation": true)')
        if "preset" in body:
            if body["preset"] not in PRESET_IDS:
                raise ApiError(404, f"unknown preset {body['preset']!r}")
            m, origin = load_preset(body["preset"]), "preset"
        else:
            try:
                m, origin = validate(body["manifest"]), "import"
            except ManifestError as e:
                raise ApiError(422, str(e)) from None
        with self.lock:
            sha, sh = fingerprint(m)
            sid = (42 + len(self.order)) % 256
            if sim:
                origin = "simulation"
            s = Session(str(uuid.uuid4()), sid, m, sha, sh, origin, now_iso())
            s.state = {z["slot"]: blank_axes() for z in m["zones"]}
            s.profile = OP.load_for(m, sha)
            try:
                self.store.insert_session({"session_uuid": s.uuid, "session_id": sid, "manifest_sha256": sha,
                                           "site_hash": sh, "manifest_json": json.dumps(m, ensure_ascii=False),
                                           "created_at": s.created_at, "origin": origin})
            except Exception as e:  # noqa: BLE001
                raise ApiError(503, f"chDB write failed: {e.__class__.__name__}") from None
            self.sessions[s.uuid] = s
            self.order.append(s.uuid)
            self.checkpoint(s, "start", "Simulation incident opened" if sim else "Incident opened", s.created_at)
            return self._session_summary(s)

    def _session_summary(self, s: Session) -> dict:
        return {"session_uuid": s.uuid, "session_id": s.session_id, "manifest_sha256": s.sha,
                "revision": s.revision, "revision_seq": s.revision_seq, "zones": s.n, "no_report": s.no_report()}

    def get_session(self, session_uuid: str | None) -> Session:
        with self.lock:
            if not session_uuid:
                if not self.order:
                    self.create_session({"preset": PRESET_IDS[0]})      # Round 11: Delta Campus is the initial venue
                return self.sessions[self.order[-1]]
            s = self.sessions.get(session_uuid)
            if s is None:
                raise ApiError(404, "unknown session")
            return s

    def routes(self, s: Session) -> dict:
        with self.lock:
            return T.evaluate_routes(s.manifest, s.state, dict(s.hazards), self.protocols.view(s), s.op_rev)

    def state(self, session_uuid: str | None) -> dict:
        s = self.get_session(session_uuid)
        with self.lock:
            zl = [{**z, "hazard": s.hazards.get(z["slot"])} for z in s.zones_list()]
            mode, phase = self.protocols.mode(s)
            return {**self._session_summary(s), "manifest": s.manifest, "site_hash": f"0x{s.site_hash:04x}",
                    "op_rev": s.op_rev, "mode": mode, "phase": phase, "routes": self.routes(s),
                    "hazards": {str(k): v for k, v in s.hazards.items()},
                    "pending_responders": [{"id": r["id"], "slot": r["slot"], "name": r["name"], "transcript": r["transcript"], "since_iso": r["since_iso"]}
                                           for r in self.field.responders.get(s.uuid, []) if r["status"] == "PENDING"],
                    "zones_state": zl, "last_frame": s.last_frame, "focus_group": s.group,
                    "created_at": s.created_at, "origin": s.origin, "topology": T.compute(s.manifest, s.state),
                    "confidence": {str(k): v for k, v in s.confidence.items()},
                    "clear_by": {str(k): v for k, v in s.clear_by.items() if v},
                    "public_key_b64": self.signer.public_b64 if self.signer else None,
                    "protocol": self.protocols.view(s),
                    "exits": T.exit_slots(s.manifest)}

    def snapshot(self, session_uuid: str | None) -> dict:
        s = self.get_session(session_uuid)
        with self.lock:
            codes = [codec.axes_code(s.state[i]["inspection_status"], s.state[i]["door_access"]) for i in range(s.n)]
            delta = tuple(s.last_frame["delta"]) if s.last_frame else (codec.NONE_SLOT, codec.NONE_SLOT)
            payload = codec.encode(s.site_hash, s.session_id, s.revision_seq, codes, delta)
            return {"payload": payload, "manifest_sha256": s.sha, "session_id": s.session_id,
                    "revision_seq": s.revision_seq, "revision": s.revision, "no_report": s.no_report(),
                    "site_hash": f"0x{s.site_hash:04x}", "site_id": s.manifest["site_id"]}

    def zone_history(self, session_uuid: str, slot: int) -> dict:
        s = self.get_session(session_uuid)
        if not (0 <= slot < s.n):
            raise ApiError(404, "unknown zone")
        rows = self.store.session_events(s.uuid)   # live SELECT from chDB on every open
        entries = []
        for row in rows:
            res = json.loads(row["result_json"])
            for fr in res["frames"]:
                for ch in fr["changes"]:
                    if ch["slot"] == slot:
                        entries.append({**ch, "revision": fr["revision"], "revision_seq": fr["revision_seq"],
                                        "report_id": row["report_id"], "source": row["source"],
                                        "engine": row["engine"], "created_at": row["created_at"]})
        z = s.manifest["zones"][slot]
        floor = next(f for f in s.manifest["floors"] if f["id"] == z["floor"])
        topo = T.compute(s.manifest, s.state)
        return {"slot": slot, "id": z["id"], "name": z["name"], "floor": floor["name"],
                **s.state[slot], "revision": s.revision, "entries": entries, "chdb_rows": len(rows),
                "confidence": s.confidence.get(slot), "clearance_stability": topo["clearance_stability"].get(str(slot)),
                "next_optimal_slot": topo["next_optimal_slot"]}

    # ------------------------------------------------------------ reports
    INTENTS = {"clear": "{n}: reported clear (coordinator panel).", "locked": "{n}: door locked.",
               "smoke": "{n}: smoke reported, no passage.", "person": "{n}: person reported inside, someone is trapped.",
               "recheck": "{n}: not inspected, recheck required."}

    def submit_intent(self, body: dict) -> dict:
        """v9: deterministic one-click room report (no model call). A canonical verbatim sentence goes through the same
        rules verifier, chDB journal, quote chain and idempotency as a spoken report."""
        need = {"session_uuid", "report_id", "slot", "intent"}
        if not (need <= set(body) <= need | {"callsign", "expected_op_rev"}):
            raise ApiError(400, f"intent reports need exactly {sorted(need)} plus optional 'callsign', 'expected_op_rev'")
        it, slot = body["intent"], body["slot"]
        if it not in self.INTENTS:
            raise ApiError(422, "intent must be clear|locked|smoke|person|recheck")
        s = self.get_session(body["session_uuid"])
        if not isinstance(slot, int) or isinstance(slot, bool) or not (0 <= slot < s.n):
            raise ApiError(422, "unknown slot")
        name = s.manifest["zones"][slot]["name"]
        with self.lock:
            if body["report_id"] not in self.reports:
                self._expect(s, body.get("expected_op_rev"), strict=False)     # v10: stale panels must reload, retries stay idempotent
            cur = s.state[slot]["inspection_status"]
        if it in ("clear", "recheck") and cur == "PERSON_INSIDE":
            raise ApiError(409, f"Open person-inside report in {name}: confirm evacuation / recheck first before marking clear"
                           if it == "clear" else f"Open person-inside report in {name}: use the responder Confirm or report the evacuation")
        out = self.submit_report({"session_uuid": s.uuid, "report_id": body["report_id"], "source": "typed", "engine": "rules",
                                  "transcript": self.INTENTS[it].format(n=name), **({"callsign": body["callsign"]} if body.get("callsign") else {})})
        if out["outcome"] != "ACCEPTED" and not out.get("duplicate"):
            raise ApiError(409, f"not applied: {out.get('issue') or out['outcome']}")
        return {**out, "intent": it, "slot": slot}

    def submit_report(self, body: dict, _log: bool = True) -> dict:
        if not isinstance(body, dict):
            raise ApiError(400, "body must be a JSON object")
        if "intent" in body:
            return self.submit_intent(body)
        need = {"session_uuid", "report_id", "source", "engine", "transcript"}
        if not (need <= set(body) <= need | {"callsign"}):
            raise ApiError(400, f"fields must be exactly {sorted(need)} plus optional 'callsign'")
        cs = body.get("callsign")
        if cs is not None and (not isinstance(cs, str) or not CALLSIGN_RE.fullmatch(cs)):
            raise ApiError(422, "callsign must be 1..24 chars [A-Za-z0-9 _-] or null")
        rid, src, eng, tr = body["report_id"], body["source"], body["engine"], body["transcript"]
        if not isinstance(rid, str) or not (1 <= len(rid) <= 64):
            raise ApiError(422, "report_id must be a 1..64 char string")
        if src not in SOURCES:
            raise ApiError(422, "source must be mic|demo|typed")
        if eng not in ENGINES:
            raise ApiError(422, "engine must be qwen|rules")
        if not isinstance(tr, str) or len(tr) > 4000:
            raise ApiError(422, "transcript must be a string up to 4000 chars")
        key = [body["session_uuid"], src, eng, tr] + ([cs] if cs else [])   # unchanged hash when no callsign
        chash = hashlib.sha256(json.dumps(key, ensure_ascii=False).encode()).hexdigest()
        with self.lock:   # serializes all reports: one publication at a time
            if rid in self.reports:
                h, res = self.reports[rid]
                if h != chash:
                    raise ApiError(409, "report_id already used with different content")
                return {**self._public(res), "duplicate": True}
            s = self.sessions.get(body["session_uuid"])
            if s is None:
                raise ApiError(404, "unknown session")
            res = self._process(s, rid, src, eng, tr, cs)
            self._commit_result(s, rid, src, eng, tr, chash, res)
        out = {**self._public(res), "duplicate": False}
        if _log:
            self.field.log_console_report(s, res, tr, cs)
        if res["outcome"] == "ACCEPTED" and self.tts is not None and res["summary_text"]:
            self.tts.enqueue(rid, res["summary_text"])
        return out

    def _commit_result(self, s: Session, rid: str, src: str, eng: str, tr: str, chash: str, res: dict):
        """The single commit boundary for reports: persist the complete accepted event first, then publish derived state.
        Caller holds self.lock. A failed write publishes nothing."""
        final = {ch["slot"]: ch["after"]["inspection_status"]
                 for frame in res.get("frames", []) for ch in frame["changes"]}
        clear = {slot for slot, inspection in final.items() if inspection == "REPORTED_CLEAR"}
        if clear:
            # Receipt and commit are ordered: an already received request for help wins over a proposed clear.
            with self.inbox.lock:
                conflicts = self.inbox.help_conflicts(s.uuid, clear)
                if conflicts:
                    rooms = ", ".join(s.manifest["zones"][slot]["name"] for slot in sorted(conflicts))
                    raise UnresolvedHelpError(409, f"Open help request in {rooms}. Review it and record the outcome before marking this room clear.")
                return self._persist_result(s, rid, src, eng, tr, chash, res)
        return self._persist_result(s, rid, src, eng, tr, chash, res)

    def _persist_result(self, s: Session, rid: str, src: str, eng: str, tr: str, chash: str, res: dict):
        row_res = json.dumps(res, ensure_ascii=False)
        at = now_iso()
        try:
            if res["outcome"] == "ACCEPTED":
                self.store.insert_event({"session_uuid": s.uuid, "seq": s.seq + 1, "report_id": rid,
                                         "created_at": at, "source": src, "engine": eng,
                                         "outcome": "ACCEPTED", "content_hash": chash, "transcript": tr,
                                         "result_json": row_res})
            else:
                self.store.insert_rejected({"session_uuid": s.uuid, "report_id": rid, "created_at": at,
                                            "source": src, "engine": eng, "outcome": res["outcome"],
                                            "content_hash": chash, "transcript": tr, "issue": res["issue"],
                                            "result_json": row_res})
        except Exception as e:  # noqa: BLE001
            raise ApiError(503, f"chDB write failed, nothing published: {e.__class__.__name__}") from None
        if res["outcome"] == "ACCEPTED":
            self._apply_result(s, res, s.seq + 1, report_id=rid, at_iso=at)
            self.checkpoint(s, "report", tr[:80], at)
        self.reports[rid] = (chash, res)

    @staticmethod
    def _public(res: dict) -> dict:
        return {k: v for k, v in res.items() if not k.startswith("_")}

    def _process(self, s: Session, rid: str, src: str, eng: str, tr: str, callsign: str | None = None, focus: list | None = None) -> dict:
        lex = self.lexicon(s)
        base = {"report_id": rid, "engine": eng, "frames": [], "latest_revision": s.revision,
                "no_report": s.no_report(), "summary_text": None, "tts_url": None, "issue": None}
        phases = P.segment(tr) if tr.strip() else []
        if not phases:
            return {**base, "outcome": "NO_CHANGE", "issue": "empty report"}
        if eng == "qwen" and self.qwen_extract is None:
            return {**base, "outcome": "NEEDS_REVIEW", "issue": "Qwen engine is not available"}
        extractor = P.rules_extract if eng == "rules" else self.qwen_extract
        work = copy.deepcopy(s.state)
        group = list(focus) if focus else list(s.group)
        prior_cleared: list[int] = []
        revision, rseq, sid = s.revision, s.revision_seq, s.session_id
        last_rev = dict(s.last_rev_of_slot)
        clear_by = dict(s.clear_by)
        frames = []
        try:
            for pi, ph in enumerate(phases):
                if not transcript_has_words(tr[ph.marker_end:ph.end]) and not P.SCRATCH_RE.match(ph.text):
                    continue
                raw = extractor(tr, ph, lex, work, group, prior_cleared)
                meta = raw.pop("_meta", None) if isinstance(raw, dict) else None
                conf = (meta or {}).get("confidence")
                ops = P.verify(tr, ph, lex, work, group, raw, s.n, model_binding=(eng == "qwen"),
                               superseded=pi + 1 < len(phases) and phases[pi + 1].is_correction)
                if not ops:
                    continue
                changes, new_state = [], dict(work)
                for op in ops:
                    before = new_state[op.slot]
                    after, reason = P.apply_op(before, op.inspection, op.door)
                    new_state[op.slot] = after
                    ch = {"slot": op.slot, "before": before, "after": after, "quote": op.quote,
                          "start_cp": op.start_cp, "end_cp": op.end_cp, "reason": reason,
                          "prev_revision": last_rev.get(op.slot)}
                    if op.context_ref:
                        ch["context_ref"] = op.context_ref
                    if callsign:
                        ch["callsign"] = callsign
                    if conf:
                        ch["confidence"] = conf
                    # Belnap-style cross-steward conflict: A said clear, B (a different callsign) now says
                    # the opposite without any correction marker -> both claims kept, zone safely UNCONFIRMED
                    prev_by = clear_by.get(op.slot)
                    if (callsign and prev_by and prev_by != callsign and not ph.is_correction
                            and before["inspection_status"] == "REPORTED_CLEAR" and after["inspection_status"] != "REPORTED_CLEAR"):
                        ch["reason"] = "CROSS_STEWARD_CONFLICT"
                        ch["conflict"] = {"first": prev_by, "second": callsign,
                                          "label": f"{prev_by.upper()} \u22a5 {callsign.upper()}",
                                          "prior_reason": reason}
                    if after["inspection_status"] == "REPORTED_CLEAR":
                        clear_by[op.slot] = callsign
                    else:
                        clear_by.pop(op.slot, None)
                    changes.append(ch)
                revision += 1
                rseq += 1
                if rseq > 255:   # wire rollover: new short session id, series restarts
                    sid, rseq = (sid + 1) % 256, 1
                moved = sorted([c for c in changes if c["before"] != c["after"]],
                               key=lambda c: (c["start_cp"], c["slot"]))
                for c in moved:
                    last_rev[c["slot"]] = revision
                delta = [moved[-1]["slot"] if moved else 255, moved[-2]["slot"] if len(moved) > 1 else 255]
                frames.append({"revision": revision, "revision_seq": rseq, "session_id": sid,
                               "zones": [{"slot": i, **new_state[i]} for i in sorted(new_state)],
                               "changes": changes, "no_report": s.no_report(new_state), "delta": delta,
                               "topology": T.compute(s.manifest, new_state)})
                work = new_state
                named = [op.slot for op in ops if op.via in ("name", "coord", "model")]
                if named and (len(named) >= 2 or not group or not set(named) <= set(group)):
                    group = named
                prior_cleared = [op.slot for op in ops if op.inspection == "REPORTED_CLEAR"]
        except P.UnnamedAllClear:
            return {**base, "outcome": "NO_CHANGE", "issue": P.GENERAL_ALL_CLEAR}
        except P.ReviewNeeded as e:
            issue = e.issue + (f": “{e.fragment}”" if e.fragment else "")
            return {**base, "outcome": "NEEDS_REVIEW", "issue": issue}
        if not frames:
            general = P.GENERAL_RE.search(tr) and re.search(r"\b(clear|empty|good|done|checked|swept|out|чист\w*|пуст\w*|проверен\w*)\b", tr, re.I)
            return {**base, "outcome": "NO_CHANGE",
                    "issue": P.GENERAL_ALL_CLEAR if general else "no zone-specific facts in this report"}
        was_clear = {sl for sl, ax in s.state.items() if ax["inspection_status"] == "REPORTED_CLEAR"}
        for fr in frames[:-1]:
            was_clear |= {z["slot"] for z in fr["zones"] if z["inspection_status"] == "REPORTED_CLEAR"}
        summary = self._summary(s, s.state, work, was_clear)
        nxt = T.compute(s.manifest, work).get("next_optimal_slot")       # tactical voice hint (Gradium/Phonon readback)
        if nxt is not None and s.no_report(work) > 0:
            summary += f" Sweep {s.manifest['zones'][nxt]['name']} next."
        return {**base, "outcome": "ACCEPTED", "frames": frames, "latest_revision": revision,
                "no_report": frames[-1]["no_report"], "summary_text": summary,
                "tts_url": f"/api/tts/{rid}.wav" if self.tts is not None else None,
                "issue": None if self.tts is not None else "TTS unavailable",
                "_focus_group": group}

    # ------------------------------------------------------------ v10 · analysis -> commit (no mutation before Apply)
    PROPOSAL_TTL = 300
    ASSIGN_STATES = ("assigned", "acknowledged", "reported", "closed", "cancelled")
    ASSIGN_NEXT = {"assigned": {"acknowledged", "reported", "closed", "cancelled"}, "acknowledged": {"reported", "closed", "cancelled"},
                   "reported": {"closed", "cancelled"}, "closed": set(), "cancelled": set()}
    TASKS = ("inspect", "recheck", "check_access", "check_power", "escort")

    def _existing(self, uuid_: str | None) -> Session:
        if not isinstance(uuid_, str):
            raise ApiError(400, "session_uuid is required")
        s = self.sessions.get(uuid_)
        if s is None:
            raise ApiError(404, "unknown session")
        return s

    @staticmethod
    def _rid(v, name="request_id") -> str:
        if not isinstance(v, str) or not re.fullmatch(r"[A-Za-z0-9_.:-]{6,64}", v):
            raise ApiError(422, f"{name} must be 6..64 chars [A-Za-z0-9_.:-]")
        return v

    @staticmethod
    def _expect(s: Session, v, strict: bool = True):
        if v is None and not strict:
            return
        if not isinstance(v, int) or isinstance(v, bool):
            raise ApiError(422, "expected_op_rev must be an integer")
        if v != s.op_rev:
            raise ApiError(409, f"stale: incident is at op_rev {s.op_rev}, request was prepared at {v}")

    def _facts_preview(self, s: Session, res: dict) -> dict:
        f = copy.deepcopy(s.facts)
        for fr in res.get("frames", []):
            for ch in fr["changes"]:
                OS.apply_change_facts(f, ch, None, None, ch.get("callsign"))
        return f

    def _proposal_view(self, s: Session, p: dict) -> dict:
        res = p["res"]
        outcome = {"ACCEPTED": "READY_TO_APPLY", "NEEDS_REVIEW": "NEEDS_CLARIFICATION", "NO_CHANGE": "REJECTED"}[res["outcome"]]
        after_facts = self._facts_preview(s, res) if res["outcome"] == "ACCEPTED" else s.facts
        items, seen = [], {}
        for fr in res.get("frames", []):
            for ch in fr["changes"]:
                sl = ch["slot"]
                b4 = p["base_state"][sl]
                bf = p["base_facts"].get(sl) or OS.blank_fact()
                af = after_facts.get(sl) or OS.blank_fact()
                it = {"slot": sl, "name": s.manifest["zones"][sl]["name"], "quote": ch.get("quote"), "start_cp": ch.get("start_cp"), "end_cp": ch.get("end_cp"),
                      "reason": ch.get("reason"), "correction": ch.get("reason") in ("REVOKED", "REVOKED_LOCKED") or bool(ch.get("context_ref")),
                      "before": {"inspection": b4["inspection_status"], "smoke": bf["smoke"], "door": bf["door"]},
                      "after": {"inspection": ch["after"]["inspection_status"], "smoke": af["smoke"], "door": af["door"]}}
                if sl in seen:                       # one row per room: final state after every phase of the report
                    index = seen[sl]
                    quotes = items[index]["quotes"]
                    quotes.append(it["quote"])
                    it["quotes"] = quotes
                    it["correction"] = True
                    items[index] = it
                else:
                    seen[sl] = len(items); it["quotes"] = [it["quote"]]; items.append(it)
        return {"proposal_id": p["id"], "status": outcome, "issue": None if res["outcome"] == "ACCEPTED" else res.get("issue"), "transcript": p["transcript"], "callsign": p["callsign"],
                "source": p["source"], "engine": p["engine"], "base_op_rev": p["base_op_rev"], "base_revision": p["base_revision"],
                "mode": p["mode"], "expires_in_s": max(0, int(p["expires"] - time.time())), "items": items,
                "frames": len(res.get("frames", [])), "model_meta": [c.get("confidence") for fr in res.get("frames", []) for c in fr["changes"] if c.get("confidence")][:1]}

    def analyze_report(self, body: dict) -> dict:
        need = {"session_uuid", "request_id", "source", "transcript", "expected_op_rev"}
        if not isinstance(body, dict) or not (need <= set(body) <= need | {"engine", "callsign", "focus"}):
            raise ApiError(400, f"fields must be {sorted(need)} plus optional engine, callsign, focus")
        s = self._existing(body["session_uuid"])
        rid = self._rid(body["request_id"])
        src, tr, eng, cs = body["source"], body["transcript"], body.get("engine", "qwen"), body.get("callsign")
        if src not in SOURCES:
            raise ApiError(422, "source must be mic|typed|demo")
        if eng not in ENGINES:
            raise ApiError(422, "engine must be qwen|rules")
        if cs is not None and (not isinstance(cs, str) or not CALLSIGN_RE.fullmatch(cs)):
            raise ApiError(422, "callsign must be 1..24 chars [A-Za-z0-9 _-] or null")
        if not isinstance(tr, str) or not tr.strip() or len(tr) > 4000 or CTRL_RE.search(tr.replace("\n", " ")):
            raise ApiError(422, "transcript must be 1..4000 chars of plain text")
        focus = body.get("focus")                   # the room the phone says the report is about (door QR / room list): narrows the analysis only
        if focus is not None and not (isinstance(focus, list) and 1 <= len(focus) <= 3 and all(isinstance(x, int) and not isinstance(x, bool) and 0 <= x < s.n for x in focus)):
            raise ApiError(422, "focus must be 1..3 slots of this plan")
        with self.lock:
            self._expect(s, body["expected_op_rev"])
            for k in [k for k, v in self.proposals.items() if v["expires"] < time.time()]:
                self.proposals.pop(k, None)
            if rid in self.proposals and self.proposals[rid]["session"] == s.uuid:
                return self._proposal_view(s, self.proposals[rid])          # same analysis request -> same proposal
            if eng == "qwen" and self.qwen_extract is None:
                eng = "rules"
            res = self._process(s, rid, src, eng, tr, cs, focus=focus)                   # read-only: works on a deep copy, no journal write
            mode, phase = self.protocols.mode(s)
            p = {"id": rid, "session": s.uuid, "transcript": tr, "callsign": cs, "source": src, "engine": eng, "res": res,
                 "base_op_rev": s.op_rev, "base_revision": s.revision, "mode": [mode, phase], "base_state": copy.deepcopy(s.state),
                 "base_facts": copy.deepcopy(s.facts), "expires": time.time() + self.PROPOSAL_TTL,
                 "chash": hashlib.sha256(json.dumps([s.uuid, src, eng, tr] + ([cs] if cs else []) + ([focus] if focus else []), ensure_ascii=False).encode()).hexdigest()}
            self.proposals[rid] = p
            return self._proposal_view(s, p)

    def commit_report(self, body: dict) -> dict:
        need = {"session_uuid", "proposal_id", "expected_op_rev", "request_id"}
        if not isinstance(body, dict) or set(body) != need:
            raise ApiError(400, f"fields must be exactly {sorted(need)}")
        s = self._existing(body["session_uuid"])
        rid = self._rid(body["request_id"])
        with self.lock:
            if rid in self.reports:                                         # idempotent retry: same outcome, no second effect
                h, res = self.reports[rid]
                return {**self._public(res), "duplicate": True, "op_rev": s.op_rev, "committed_op_rev": s.op_rev}
            p = self.proposals.get(body["proposal_id"])
            if p is None or p["session"] != s.uuid:
                raise ApiError(404, "unknown or expired proposal: analyze again")
            if p.get("disputed"):                                       # the speaker said "No — not right" to this exact reading (every entry point)
                raise ApiError(409, p["disputed"])
            if p["expires"] < time.time():
                self.proposals.pop(body["proposal_id"], None)
                raise ApiError(409, "proposal expired: analyze again")
            mode, phase = self.protocols.mode(s)
            if s.revision != p["base_revision"] or [mode, phase] != p["mode"]:
                raise ApiError(409, f"stale proposal: room facts or mode changed since analysis (op_rev {p['base_op_rev']} → {s.op_rev}); analyze again")
            if not isinstance(body["expected_op_rev"], int):
                raise ApiError(422, "expected_op_rev must be an integer")
            revalidated = s.op_rev != p["base_op_rev"]                       # only unrelated operational events in between
            before_routes = self._policy(s)
            res = {**p["res"], "report_id": rid, "tts_url": f"/api/tts/{rid}.wav" if self.tts is not None else None}
            self._commit_result(s, rid, p["source"], p["engine"], p["transcript"], p["chash"], res)
            self.proposals.pop(body["proposal_id"], None)
            after_routes = self._policy(s)
            inv = OP.invalidations(s.manifest, before_routes, after_routes, {k: v for k, v in s.facts.items()})
            cs = p["callsign"]
        out = {**self._public(res), "duplicate": False, "op_rev": s.op_rev, "revalidated": revalidated, "invalidated_paths": inv}
        self.field.log_console_report(s, res, p["transcript"], cs)
        if res["outcome"] == "ACCEPTED" and self.tts is not None and res["summary_text"]:
            self.tts.enqueue(rid, res["summary_text"])
        return out

    # ------------------------------------------------------------ v10 · manual assignments (local coordination records)
    def assign(self, session_uuid: str, body: dict) -> dict:
        s = self._existing(session_uuid)
        if not isinstance(body, dict):
            raise ApiError(400, "body must be a JSON object")
        rid = self._rid(body.get("request_id"))
        with self.lock:
            if rid in self.assignment_requests:
                aid, st = self.assignment_requests[rid]
                return {"assignment": s.assignments.get(aid), "duplicate": True, "op_rev": s.op_rev}
            self._expect(s, body.get("expected_op_rev"))
            if body.get("assignment_id"):
                if set(body) != {"request_id", "expected_op_rev", "assignment_id", "state"}:
                    raise ApiError(400, "update needs exactly request_id, expected_op_rev, assignment_id, state")
                a = s.assignments.get(body["assignment_id"])
                if a is None:
                    raise ApiError(404, "unknown assignment")
                if body["state"] not in self.ASSIGN_NEXT[a["state"]]:
                    raise ApiError(409, f"assignment is {a['state']}; cannot become {body['state']}")
                a = {**a, "state": body["state"], "updated_at": now_iso(), "op_rev": s.op_rev + 1}
            else:
                if set(body) != {"request_id", "expected_op_rev", "slot", "task", "assignee"}:
                    raise ApiError(400, "create needs exactly request_id, expected_op_rev, slot, task, assignee")
                slot, task, who = body["slot"], body["task"], body["assignee"]
                if not isinstance(slot, int) or isinstance(slot, bool) or not (0 <= slot < s.n):
                    raise ApiError(422, "unknown slot")
                if task not in self.TASKS:
                    raise ApiError(422, f"task must be one of {list(self.TASKS)}")
                if not isinstance(who, str) or not CALLSIGN_RE.fullmatch(who):
                    raise ApiError(422, "assignee must be a callsign of 1..24 chars [A-Za-z0-9 _-]")
                a = {"id": "asg-" + uuid.uuid4().hex[:8], "slot": slot, "zone_id": s.manifest["zones"][slot]["id"], "task": task, "assignee": who,
                     "created_by": "Coordinator console (local, not an authenticated identity)", "incident": s.uuid,
                     "created_at": now_iso(), "updated_at": now_iso(), "state": "assigned", "op_rev": s.op_rev + 1}
            s.assignments[a["id"]] = a
            s.n_ops += 1
            self.assignment_requests[rid] = (a["id"], a["state"])
        e = self.field._log(s, "coordinator", "console", f"Assignment {a['state']}: {a['task']} {s.manifest['zones'][a['slot']]['name']} → {a['assignee']}",
                            "ASSIGNMENT_SET", "assignment", {"assignment": a, "request_id": rid}, "COORDINATOR")
        with self.lock:
            self.checkpoint(s, "assignment_set", f"{a['assignee']}: {a['task']} {s.manifest['zones'][a['slot']]['name']} ({a['state']})", e["ts"])
        return {"assignment": a, "duplicate": False, "op_rev": s.op_rev}

    # ------------------------------------------------------------ v10 · one projection for every surface
    def _ages(self, s: Session, observed: dict, now: float) -> dict:
        return {sl: max(0.0, now - t) for sl, t in observed.items()}

    def _policy(self, s: Session, snap: dict | None = None) -> dict:
        if snap is None:
            mode, phase = self.protocols.mode(s)
            return OP.evaluate(s.manifest, s.profile, s.state, s.facts, mode, phase, self._ages(s, s.slot_observed_ts, time.time()))
        return OP.evaluate(s.manifest, s.profile, snap["state"], snap["facts"], snap["mode"], snap["phase"], self._ages(s, snap["observed"], snap["t"]))

    def projection(self, s: Session, snap: dict) -> dict:
        now = time.time()
        st, facts = snap["state"], snap["facts"]
        asg = [a for a in snap["assignments"].values() if a["state"] not in ("closed", "cancelled")]
        zones = []
        for z in s.manifest["zones"]:
            i = z["slot"]
            f = facts.get(i) or OS.blank_fact()
            obs = snap["observed"].get(i)
            zones.append({"slot": i, "inspection": st[i]["inspection_status"], "door_access_legacy": st[i]["door_access"],
                          "smoke": bool(f["smoke"]), "door": f["door"], "access_label": OS.access_label(st[i], f),
                          "evidence": f["evidence"], "observed_age_s": None if obs is None else round(now - obs, 1),
                          "assigned": [{"id": a["id"], "assignee": a["assignee"], "task": a["task"], "state": a["state"]} for a in asg if a["slot"] == i]})
        c = OS.counts(st)
        mode, phase = snap["mode"], snap["phase"]
        v = None
        if mode != "none":
            from .protocols import resolve
            r = resolve(s.manifest, mode, phase)
            v = [{**ci, "done": ci["id"] in snap["done"]} for ci in r["checklist"]]
        return {"op_rev": snap["op_rev"], "revision": snap["revision"], "at": snap["at"], "kind": snap["kind"], "label": snap["label"],
                "mode": mode, "phase": phase, "n": s.n, "counts": c, "counts_sum": sum(c.values()),
                "restricted": OS.restricted(facts), "zones": zones, "policy": self._policy(s, snap), "checklist": v,
                "assignments": list(snap["assignments"].values()), "pending": snap["pending"],
                "profile": None if s.profile is None else {"provenance": s.profile["provenance"], "review": s.profile["review"]["status"],
                                                           "version": s.profile["profile_version"], "sha256": s.profile["_sha256"],
                                                           "note": s.profile["authoring_note"], "exits": s.profile["exits"], "connectors": s.profile["connectors"],
                                                           "scenario_rooms": s.profile.get("scenario_rooms"), "architecture": s.profile.get("architecture"), "designated": OP.slots(s.profile, "shelter", "designated"),
                                                           "blackout_priority": OP.slots(s.profile, "blackout", "priority")}}

    def view(self, session_uuid: str, at: int | None = None) -> dict:
        s = self._existing(session_uuid)
        with self.lock:
            if at is None:
                snap = s.history[-1] if s.history and s.history[-1]["op_rev"] == s.op_rev else None
                if snap is None:
                    self.checkpoint(s, "sync", "current state", now_iso()); snap = s.history[-1]
                return {**self.projection(s, snap), "replay": False, "live_op_rev": s.op_rev}
            cand = [h for h in s.history if h["op_rev"] <= at]
            if not cand:
                raise ApiError(404, "no snapshot at or before that op_rev")
            return {**self.projection(s, cand[-1]), "replay": True, "live_op_rev": s.op_rev, "history_complete": s.history[0]["kind"] == "start"}

    def timeline(self, session_uuid: str) -> list[dict]:
        s = self._existing(session_uuid)
        with self.lock:
            return [{"op_rev": h["op_rev"], "at": h["at"], "kind": h["kind"], "label": h["label"], "mode": h["mode"]} for h in s.history]

    def incidents(self) -> list[dict]:
        with self.lock:
            return [{"session_uuid": u, "site_id": self.sessions[u].manifest["site_id"], "name": self.sessions[u].manifest["name"],
                     "origin": self.sessions[u].origin, "created_at": self.sessions[u].created_at, "op_rev": self.sessions[u].op_rev,
                     "mode": self.protocols.mode(self.sessions[u])[0]} for u in reversed(self.order[-40:])]

    def _summary(self, s: Session, before: dict, after: dict, was_clear: set) -> str:
        parts = []
        persons = [s.manifest["zones"][sl]["name"] for sl in sorted(after)
                   if after[sl]["inspection_status"] == "PERSON_INSIDE" and before[sl] != after[sl]]
        if persons:      # the rescue call goes first in the spoken readback
            parts.append(f"Person inside: {', '.join(persons)}. Rescue needed.")
        for slot in sorted(after):
            b, a = before[slot], after[slot]
            if a == b or a["inspection_status"] == "PERSON_INSIDE":
                continue
            name = s.manifest["zones"][slot]["name"]
            if b["inspection_status"] == "PERSON_INSIDE" and a["inspection_status"] == "REPORTED_CLEAR":
                parts.append(f"{name}: person evacuated, reported clear.")
            elif b["inspection_status"] == "PERSON_INSIDE" and a["inspection_status"] == "UNCONFIRMED":
                parts.append(f"{name}: person evacuated, room recheck required.")
            elif b["inspection_status"] == "PERSON_INSIDE":
                parts.append(f"{name}: person report withdrawn, not confirmed.")
            elif a["door_access"] == "LOCKED" and slot in was_clear:
                parts.append(f"{name}: clear report revoked. Door locked.")
            elif a["door_access"] == "LOCKED":
                parts.append(f"{name}: door locked, not confirmed.")
            elif a["inspection_status"] == "REPORTED_CLEAR":
                parts.append(f"{name} reported clear.")
            elif a["inspection_status"] == "UNCONFIRMED" and slot in was_clear:
                parts.append(f"{name}: clear report revoked.")
            elif a["door_access"] == "ACCESSIBLE":
                parts.append(f"{name}: door accessible, not confirmed.")
            else:
                parts.append(f"{name} not confirmed.")
        n = s.no_report(after)
        parts.append(f"{_num(n)} {'zone has' if n == 1 else 'zones have'} no report.")
        return " ".join(parts)


def transcript_has_words(text: str) -> bool:
    return bool(L.tokenize(text))


# ---------------------------------------------------------------- partner features (analytics, audit, ALL CLEAR interlock)
def _zone_lists(s: Session) -> dict:
    nm = lambda i: s.manifest["zones"][i]["name"]   # noqa: E731
    st = s.state
    return {"unchecked": [{"slot": i, "name": nm(i)} for i in sorted(st) if st[i]["inspection_status"] == "NO_REPORT"],
            "locked": [{"slot": i, "name": nm(i), "status": "LOCKED"} for i in sorted(st)
                       if st[i]["door_access"] == "LOCKED" and st[i]["inspection_status"] != "PERSON_INSIDE"],
            "person_inside": [{"slot": i, "name": nm(i), "floor": s.manifest["zones"][i]["floor"], "door_access": st[i]["door_access"]}
                              for i in sorted(st) if st[i]["inspection_status"] == "PERSON_INSIDE"],
            "unconfirmed": [{"slot": i, "name": nm(i), "status": st[i]["inspection_status"]} for i in sorted(st)
                            if st[i]["inspection_status"] == "UNCONFIRMED" and st[i]["door_access"] != "LOCKED"]}


def analytics(svc: "Service", session_uuid: str) -> dict:
    s = svc.get_session(session_uuid)
    a = svc.store.analytics(s.uuid)
    with svc.lock:
        n = s.n
        clear = sum(1 for v in s.state.values() if v["inspection_status"] == "REPORTED_CLEAR")
        reported = n - s.no_report()
        lists = _zone_lists(s)
    so = svc.store.signoff_counts(s.uuid)
    return {"session_uuid": s.uuid, "site": s.manifest["name"], "zones": n, "coverage_pct": round(100 * reported / n, 1),
            "verified_clear_pct": round(100 * clear / n, 1), "no_report": n - reported, **a,
            "false_clears_prevented": a["revocations_caught"], "unsafe_reports_blocked": a["rejected_unsafe"],
            "signoffs_blocked": int(so["blocked"]), "signoffs_certified": int(so["certified"]),
            "signoffs_override": int(so["override"]), "person_inside": lists["person_inside"],
            "locked": lists["locked"], "engine": "ClickHouse chDB (embedded MergeTree, typed {param:Type} SQL)"}


def audit_document(svc: "Service", signer, session_uuid: str, kind: str = "INCIDENT_AUDIT") -> dict:
    from . import audit as AU
    s = svc.get_session(session_uuid)
    rows = svc.store.session_events_full(s.uuid)
    chain, head = AU.quote_chain(rows)
    snap = svc.snapshot(s.uuid)
    with svc.lock:
        zones = [{"slot": i, "name": s.manifest["zones"][i]["name"], **s.state[i]} for i in sorted(s.state)]
    body = {"type": kind, "generated_at": now_iso(), "site_id": s.manifest["site_id"], "site": s.manifest["name"],
            "session_uuid": s.uuid, "session_id": s.session_id, "manifest_sha256": s.sha, "site_hash": f"0x{s.site_hash:04x}",
            "revision": s.revision, "snapshot": AU.snapshot_block(snap, s.n), "zones": zones,
            "quote_chain": chain, "chain_sha256": head, "source": "ClickHouse chDB events (live SELECT)"}
    return signer.sign(body)


REASON_MIN = 6
REASON_MAX = 280


SCOPE_NOTICE = "Operational sweep session record only; not a building safety or regulatory certificate."


def closure_preview(svc: "Service", session_uuid: str) -> dict:
    """v10: read-only view of what blocks a completed sweep (no journal row, no signature)."""
    s = svc._existing(session_uuid)
    with svc.lock:
        lists = _zone_lists(s)
    ex = {k: lists[k] for k in ("unchecked", "locked", "person_inside", "unconfirmed")}
    ex["prevention"] = svc.protocols.unverified(s)
    ex["pending_responders"] = [{"id": r["id"], "slot": r["slot"], "name": r["name"]} for r in svc.field.responders.get(s.uuid, []) if r["status"] == "PENDING"]
    return {"clean": not any(ex.values()), "op_rev": s.op_rev, **ex, "scope_notice": SCOPE_NOTICE}


def signoff(svc: "Service", signer, session_uuid: str, reason: str | None = None) -> tuple[int, dict]:
    """Human-centred sign-off of the sweep. The commander always decides; SWEEP makes the risk visible.

    * 0 unchecked, 0 locked, 0 person-inside, 0 unconfirmed -> CLEARANCE_CERTIFIED (signed, quote chain from chDB).
    * otherwise, without a reason -> 409 INCOMPLETE_SWEEP_WARNING (exact list of exceptions; nothing is certified).
    * otherwise, with a written reason (>= 6 chars) -> OVERRIDE_WITH_EXCEPTIONS: a separate, signed, immutable chDB row
      that names every exception and the commander's reason. It is never shown as a clean clearance.
    """
    s = svc.get_session(session_uuid)
    if reason is not None:
        if not isinstance(reason, str) or CTRL_RE.search(reason):
            raise ApiError(422, "reason must be plain text")
        reason = " ".join(reason.split())
        if len(reason) < REASON_MIN:
            raise ApiError(422, f"override reason must be at least {REASON_MIN} characters")
        if len(reason) > REASON_MAX:
            raise ApiError(422, f"override reason must be at most {REASON_MAX} characters")
    with svc.lock:
        lists = _zone_lists(s)
        topo = T.compute(s.manifest, s.state)
        nxt = topo.get("next_optimal_slot")
    exceptions = {k: lists[k] for k in ("unchecked", "locked", "person_inside", "unconfirmed")}
    exceptions["prevention"] = svc.protocols.unverified(s)        # v4.2: mandatory prevention tasks (e.g. post-quake kitchen shutoff)
    # v5.1 Gate 1: an unconfirmed responder report is an open exception — never a clean completion
    exceptions["pending_responders"] = [{"id": r["id"], "slot": r["slot"], "name": r["name"], "transcript": r["transcript"], "since_iso": r["since_iso"]}
                                        for r in svc.field.responders.get(s.uuid, []) if r["status"] == "PENDING"]
    clean = not any(exceptions.values())
    if clean:
        cert = audit_document(svc, signer, s.uuid, kind="SIGNED_CLEARANCE_CERTIFICATE")
        svc.store.insert_signoff({"session_uuid": s.uuid, "created_at": now_iso(), "decision": "CLEARANCE_CERTIFIED",
                                  "chain_sha256": cert["chain_sha256"], "document": json.dumps(cert, ensure_ascii=False)})
        return 200, {"decision": "CLEARANCE_CERTIFIED", "title": "ALL ZONES REPORTED CLEAR", "certificate": cert, "scope_notice": SCOPE_NOTICE}
    summary = {"no_report": len(lists["unchecked"]), **exceptions,
               "next_optimal": None if nxt is None else {"slot": nxt, "name": s.manifest["zones"][nxt]["name"]}}
    if reason is None:
        doc = {"decision": "INCOMPLETE_SWEEP_WARNING", "title": "Incomplete Sweep Warning", **summary,
               "default_action": "KEEP_SWEEP_OPEN", "override_requires": f"a written reason of at least {REASON_MIN} characters",
               "reason": "Unchecked rooms, locked doors or people inside remain. Keep the sweep open, or sign off with a written reason."}
        svc.store.insert_signoff({"session_uuid": s.uuid, "created_at": now_iso(), "decision": "INCOMPLETE_SWEEP_WARNING",
                                  "chain_sha256": "", "document": json.dumps(doc, ensure_ascii=False)})
        return 409, doc
    rec = audit_document(svc, signer, s.uuid, kind="OVERRIDE_WITH_EXCEPTIONS")
    # the commander's reason and the exceptions are part of the signed body
    body = {k: v for k, v in rec.items() if k != "signature"}
    body.update({"override_reason": reason, "exceptions": exceptions, "not_a_clearance": True})
    rec = signer.sign(body)
    svc.store.insert_signoff({"session_uuid": s.uuid, "created_at": now_iso(), "decision": "OVERRIDE_WITH_EXCEPTIONS",
                              "chain_sha256": rec["chain_sha256"], "document": json.dumps(rec, ensure_ascii=False)})
    return 200, {"decision": "OVERRIDE_WITH_EXCEPTIONS", "title": "SIGNED OFF WITH EXCEPTIONS", **summary,
                 "override_reason": reason, "record": rec}


# ---------------------------------------------------------------- v5.1 Gate 5 · signed Sweep Session Record
RECORD_SCOPE = ("Authenticates session record bytes relative to a pinned coordinator key; not a qualified electronic signature, "
                "regulatory compliance certificate, or re-entry authorisation.")


def session_record(svc: "Service", signer, session_uuid: str, model_label: str = "", egress_policy: str = "LOCAL_ONLY") -> dict:
    from . import audit as AU
    from . import codec as CD
    s = svc.get_session(session_uuid)
    rows = svc.store.session_events_full(s.uuid)
    chain, head = AU.quote_chain(rows)
    rejected = svc.store.rejected_for(s.uuid)
    signoffs = svc.store.signoffs_for(s.uuid)
    chdb = svc.store.session_record_sql(s.uuid)
    last_quote = {}
    for e in chain:
        for c in e["changes"]:
            last_quote[c["slot"]] = {"quote": c.get("quote"), "observed_at": e["created_at"]}
    with svc.lock:
        rooms = [{"slot": i, "name": s.manifest["zones"][i]["name"], **s.state[i],
                  "observed_at": (last_quote.get(i) or {}).get("observed_at"), "last_quote": (last_quote.get(i) or {}).get("quote")}
                 for i in sorted(s.state)]
        lists = _zone_lists(s)
        responders = [dict(r) for r in svc.field.responders.get(s.uuid, [])]
    resp = []
    for r in responders:
        lat = None
        if r.get("confirmed_iso"):
            a, b = _iso_ts(r.get("since_iso")), _iso_ts(r.get("confirmed_iso"))
            lat = round(b - a, 3) if a is not None and b is not None else None
        resp.append({"id": r["id"], "slot": r["slot"], "name": r["name"], "transcript": r["transcript"], "status": r["status"],
                     "since_iso": r.get("since_iso"), "confirmed_iso": r.get("confirmed_iso"), "decision_latency_s": lat})
    pending = [r for r in resp if r["status"] == "PENDING"]
    exceptions = {k: lists[k] for k in ("unchecked", "locked", "person_inside", "unconfirmed")}
    exceptions["pending_responders"] = [{"id": r["id"], "name": r["name"]} for r in pending]
    unresolved = sum(len(v) for v in exceptions.values())
    last = signoffs[-1] if signoffs else None
    override_reason = None
    if last and last["decision"] == "OVERRIDE_WITH_EXCEPTIONS":
        try:
            override_reason = json.loads(last["document"]).get("override_reason")
        except ValueError:
            override_reason = None
    status = ("CLOSED_WITH_EXCEPTIONS" if last and last["decision"] == "OVERRIDE_WITH_EXCEPTIONS"
              else "ALL_ZONES_REPORTED_CLEAR" if unresolved == 0 else "OPEN")
    key_id = hashlib.sha256(bytes.fromhex(signer.public_hex)).hexdigest()
    body = {
        "type": "SWEEP_SESSION_RECORD", "schema_version": 1, "generated_at": now_iso(),
        "incident_id": f"0x{CD.incident_id_of(s.uuid):08x}", "session_uuid": s.uuid,
        "venue": {"site_id": s.manifest["site_id"], "name": s.manifest["name"], "manifest_sha256": s.sha, "site_hash": f"0x{s.site_hash:04x}",
                  "plan_status": "rehearsal_layout_pending_venue_rep_signoff"},
        "egress_policy": egress_policy, "software": {"name": "SWEEP", "version": "v5.1", "model": model_label},
        "revision": s.revision, "rooms": rooms,
        "quote_chain": chain, "rejected_reports": rejected,
        "responder_reports": resp,
        "completion": {"status": status, "unresolved_exceptions": exceptions, "unresolved_count": unresolved,
                       "override_reason": override_reason, "not_a_safety_certificate": True},
        "chdb_summary": chdb,
        "verification": {"chain_sha256": head, "key_id_sha256": key_id,
                         "offline_verify_cmd": "python3 scripts/verify_record.py <file.json> --pubkey <trusted_public_key_b64>",
                         "scope_disclaimer": RECORD_SCOPE},
        "lifecycle": {"retention_days": 30, "contains_personal_health_analytics": False, "cloud_egress_performed": False},
        "operational_revision": s.op_rev,
        "active_protocol": {"mode": svc.protocols.mode(s)[0], "phase": svc.protocols.mode(s)[1]},
        "unresolved_prevention_tasks": svc.protocols.unverified(s),
        "topology_provenance": "SIMULATED_REHEARSAL_TOPOLOGY",
    }
    return signer.sign(body)
