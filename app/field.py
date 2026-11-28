"""Round 11 · field reports from wardens and building occupants, AI inspector feed, triage queue, signed broadcast.

Three buckets for an unverified occupant (any person with the phone app):
  1. panic / hearsay / rumour / question / area-wide "all clear"  -> FILTERED_PANIC_OR_HEARSAY (never published)
  2. a hazard in a named room ("smoke in the elevator lobby")     -> PENDING_VERIFICATION until a 2nd independent
     device reports the same room (or a warden confirms)           -> CONFIRMED: published through the normal verified pipeline
  3. a personal rescue request ("I'm trapped in Mars Room")         -> RESCUE_QUEUED at the top of the triage queue
     (does not change anybody's escape route)
A verified warden (console, or phone with the warden PIN) is published at once through the normal pipeline.
Occupants can never mark a room clear.
"""
from __future__ import annotations

import hmac
import json
import os
import secrets
import re
import threading
import time
import uuid

from . import codec, lexicon as L, pipeline as P, topology as T

# Legacy warden path only. Set SWEEP_WARDEN_PIN to share a PIN; otherwise a random one is drawn per process and never logged.
WARDEN_PIN = os.environ.get("SWEEP_WARDEN_PIN") or f"{secrets.randbelow(10**6):06d}"
DEVICE_RE = re.compile(r"[A-Za-z0-9_-]{1,64}")
PANIC_RE = re.compile(
    r"\b(someone said|somebody said|they say|they said|people say|people are saying|rumou?rs?|i heard|heard that|i think|"
    r"apparently|supposedly|everybody panic|everyone panic|panic|we(?:'re| are) all going to die|everyone run|run for your lives|"
    r"all exits are (?:burning|blocked|on fire)|whole building is (?:burning|on fire))\b", re.I)
SOS_RE = re.compile(r"\b(help|sos|trapped|stuck|can't get out|cannot get out|injured|hurt|bleeding|need (?:a )?(?:medic|doctor|help)|"
                    r"i'?m (?:trapped|stuck|injured|hurt)|broken (?:leg|arm))\b", re.I)
CONDITION_WORDS = ["unconscious", "conscious", "not breathing", "breathing", "trapped", "injured", "bleeding", "smoke",
                   "collapsed", "unresponsive", "wounded", "hurt", "leg", "arm", "burn"]
QUORUM = 2


def now_iso() -> str:
    from .service import now_iso as n
    return n()


class Field:
    """Per-service state for field reports (in memory, journaled to chDB field_reports)."""

    def __init__(self, svc):
        self.svc = svc
        self.lock = threading.RLock()
        self.feed: dict[str, list] = {}          # session_uuid -> inspector entries (newest last)
        self.pending: dict[str, dict] = {}       # session_uuid -> {slot: {"devices": set, "entries": [...], "status": ...}}
        self.rescue: dict[str, list] = {}        # session_uuid -> SOS entries
        self.seen_rate: dict[str, list] = {}     # device_id -> timestamps (anti-flood)
        self.responders: dict[str, list] = {}    # session_uuid -> responder return reports awaiting the coordinator
        self.return_ids: dict[str, dict] = {}    # v10: session_uuid -> {return request_id: responder item id} (dedup of bound returns)

    # ------------------------------------------------------------------ helpers
    def _log(self, s, role, device, transcript, outcome, bucket, detail: dict, caller: str):
        entry = {"id": uuid.uuid4().hex[:12], "ts": now_iso(), "t": time.time(), "role": role, "caller": caller, "device_id": device,
                 "transcript": transcript, "phases": phases_view(transcript), "outcome": outcome, "bucket": bucket, **detail}
        with self.lock:
            self.feed.setdefault(s.uuid, []).append(entry)
            self.feed[s.uuid] = self.feed[s.uuid][-60:]
        try:
            self.svc.store.insert_field_report({"session_uuid": s.uuid, "created_at": entry["ts"], "role": role, "device_id": device,
                                                "transcript": transcript, "outcome": outcome, "bucket": bucket,
                                                "detail": json.dumps(detail, ensure_ascii=False, default=list)})
        except AttributeError:
            pass                                             # evaluation MemStore has no field journal
        return entry

    def log_console_report(self, s, res: dict, transcript: str, callsign: str | None):
        """Every report published through the console (demo buttons, mic, typed) also appears in the AI inspector."""
        changes = [{"slot": c["slot"], "name": s.manifest["zones"][c["slot"]]["name"], "after": c["after"], "reason": c["reason"]}
                   for f in res.get("frames", []) for c in f["changes"] if c["before"] != c["after"]]
        verdict = {"ACCEPTED": "PUBLISHED", "NO_CHANGE": "NO_CHANGE", "NEEDS_REVIEW": "NEEDS_REVIEW"}.get(res["outcome"], res["outcome"])
        return self._log(s, "warden", "console", transcript, verdict, "warden",
                         {"engine": res.get("engine"), "issue": res.get("issue"), "changes": changes}, callsign or "WARDEN ALPHA")

    def _rate_ok(self, device: str) -> bool:
        t = time.time()
        with self.lock:
            xs = [x for x in self.seen_rate.get(device, []) if t - x < 60]
            if len(xs) >= 12:
                return False
            xs.append(t); self.seen_rate[device] = xs
        return True

    def _zones_named(self, s, transcript: str) -> list[int]:
        lex = self.svc.lexicon(s)
        toks = L.tokenize(transcript)
        floors, _ = lex.floor_qualifiers(toks)
        out = []
        for m in lex.mentions(toks, floors, []):
            if not m.landmark and len(m.slots) == 1 and m.via in ("name", "coord") and m.slots[0] not in out:
                out.append(m.slots[0])
        return out

    # ------------------------------------------------------------------ main entry
    def report(self, body: dict, via_proxy: bool = False) -> dict:
        from .service import ApiError
        if not isinstance(body, dict):
            raise ApiError(400, "body must be a JSON object")
        allowed = {"session_uuid", "manifest_sha256", "role", "device_id", "transcript", "pin", "callsign", "engine"}
        if not set(body) <= allowed:
            raise ApiError(400, f"unknown fields: {sorted(set(body) - allowed)}")
        role, device, tr = body.get("role"), body.get("device_id"), body.get("transcript")
        if role not in ("warden", "occupant"):
            raise ApiError(422, "role must be warden|occupant")
        if not isinstance(device, str) or not DEVICE_RE.fullmatch(device):
            raise ApiError(422, "device_id must be 1..64 chars [A-Za-z0-9_-]")
        if not isinstance(tr, str) or not tr.strip() or len(tr) > 500:
            raise ApiError(422, "transcript must be 1..500 chars")
        s = self._session(body)
        if not self._rate_ok(device):
            raise ApiError(429, "too many reports from this device; wait a minute")
        engine = body.get("engine") or ("qwen" if self.svc.qwen_extract is not None else "rules")
        if engine not in ("qwen", "rules"):
            raise ApiError(422, "engine must be qwen|rules")
        if role == "warden":
            if via_proxy and not hmac.compare_digest(str(body.get("pin", "")).encode(), WARDEN_PIN.encode()):
                raise ApiError(403, "warden PIN required")
            cs = body.get("callsign") or "WARDEN"
            # Variant B: a warden (PIN or not) cannot change the official map. The message goes to the coordinator inbox for explicit Apply.
            ack = self._to_inbox(s, device, "warden", cs, tr, "legacy-warden")
            entry = self._log(s, "warden", device, tr, "NEEDS_COORDINATOR_REVIEW", "warden", {"inbox_id": ack["report_id"]}, f"🔑 {cs.upper()}")
            return {"outcome": "NEEDS_COORDINATOR_REVIEW", "bucket": "warden", "issue": None, "report_id": ack["report_id"], "entry": entry,
                    "confirmed_pending": [], "note": "queued for the coordinator; nothing was applied to the map"}
        return self._occupant(s, device, tr, engine)

    def _session(self, body):
        from .service import ApiError
        if body.get("session_uuid"):
            return self.svc.get_session(body["session_uuid"])
        sha = body.get("manifest_sha256")
        if isinstance(sha, str):
            with self.svc.lock:
                for u in reversed(self.svc.order):
                    if self.svc.sessions[u].sha == sha:
                        return self.svc.sessions[u]
            raise ApiError(404, "no live session for this venue")
        return self.svc.get_session(None)

    def _to_inbox(self, s, device: str, role: str, callsign: str, tr: str, via: str) -> dict:
        import re as _re
        dev = _re.sub(r"[^A-Za-z0-9_-]", "-", device)[:60] or "legacy"
        auth = {"session_uuid": s.uuid, "role": role, "callsign": _re.sub(r"[^A-Za-z0-9 _-]", "", callsign)[:24] or role.upper(), "device_id": dev}
        return self.svc.inbox.submit(auth, uuid.uuid4().hex[:24], None, tr[:1000], via=via)

    def _occupant(self, s, device, tr, engine) -> dict:
        ack = self._to_inbox(s, device, "occupant", f"OCCUPANT {device[-4:].upper()}", tr, "legacy-occupant")      # never dropped: P1/P2/P3 in the coordinator inbox
        res = self._occupant_legacy(s, device, tr, engine)
        res["inbox_id"] = ack["report_id"]
        return res

    def _occupant_legacy(self, s, device, tr, engine) -> dict:
        caller = f"👤 OCCUPANT #{device[-4:].upper()}"
        zones0 = self._zones_named(s, tr)
        toks0 = L.tokenize(tr); c0 = L.cues(toks0, tr)
        # v4.2: a rescue request is checked FIRST — "Someone trapped in Mars Room, can anyone help?" is never dropped as hearsay
        if SOS_RE.search(tr) or (c0.person and not PANIC_RE.search(tr)):
            return self._sos(s, device, tr, zones0, caller)
        # bucket 1 · panic, hearsay, rumour, questions, area-wide "all clear"
        general = P.GENERAL_RE.search(tr) and re.search(r"\b(clear|empty|safe|fine|ok|okay|good)\b", tr, re.I) and not self._zones_named(s, tr)
        m = PANIC_RE.search(tr)
        if m or "?" in tr or general:
            why = (f"hearsay / panic marker “{m.group(0)}”" if m else "question, not a report" if "?" in tr
                   else "area-wide “all clear” names no room")
            e = self._log(s, "occupant", device, tr, "FILTERED_PANIC_OR_HEARSAY", "panic", {"why": why}, caller)
            return {"outcome": "FILTERED_PANIC_OR_HEARSAY", "bucket": "panic", "why": why, "entry": e}
        zones = self._zones_named(s, tr)
        toks = L.tokenize(tr); c = L.cues(toks, tr)
        # bucket 2 · hazard in a named room -> quorum  (bucket 3 · rescue requests were handled above)
        return self._hazard_or_note(s, device, tr, zones, c, caller)

    def _sos(self, s, device, tr, zones, caller) -> dict:
        if True:
            slot = zones[0] if len(zones) == 1 else None
            item = {"id": "sos-" + uuid.uuid4().hex[:8], "kind": "SOS", "slot": slot,
                    "name": s.manifest["zones"][slot]["name"] if slot is not None else "location not stated",
                    "transcript": tr, "device_id": device, "since": time.time(), "since_iso": now_iso(), "status": "WAITING",
                    "condition": condition_of(tr)}
            with self.lock:
                self.rescue.setdefault(s.uuid, []).insert(0, item)
            e = self._log(s, "occupant", device, tr, "RESCUE_QUEUED", "rescue", {"slot": slot, "triage_id": item["id"]}, caller)
            return {"outcome": "RESCUE_QUEUED", "bucket": "rescue", "item": item, "entry": e}

    def _hazard_or_note(self, s, device, tr, zones, c, caller) -> dict:
        if c.lock and zones:
            out = []
            for slot in zones:
                with self.lock:
                    p = self.pending.setdefault(s.uuid, {}).setdefault(slot, {"devices": [], "transcripts": [], "status": "PENDING_VERIFICATION"})
                    if p["status"] == "CONFIRMED":
                        out.append({"slot": slot, "status": "CONFIRMED", "count": len(p["devices"])}); continue
                    if device not in p["devices"]:
                        p["devices"].append(device); p["transcripts"].append(tr)
                    n = len(p["devices"])
                if n >= QUORUM:
                    # Variant B: two distinct device ids are corroboration, NOT proof and NOT authority. Never auto-applied: the coordinator decides.
                    with self.lock:
                        p["status"] = "CORROBORATED_PENDING_REVIEW"
                    out.append({"slot": slot, "status": "CORROBORATED_PENDING_REVIEW", "count": n, "publish": "NOT_APPLIED"})
                else:
                    out.append({"slot": slot, "status": "PENDING_VERIFICATION", "count": n})
            corroborated = any(o["status"] == "CORROBORATED_PENDING_REVIEW" for o in out)
            outcome = "PENDING_COORDINATOR_REVIEW" if corroborated else "PENDING_VERIFICATION"
            e = self._log(s, "occupant", device, tr, outcome, "quorum",
                          {"hazards": [{**o, "name": s.manifest["zones"][o["slot"]]["name"]} for o in out]}, caller)
            return {"outcome": outcome, "bucket": "quorum", "hazards": out, "entry": e}
        why = "occupants cannot mark rooms clear" if c.positive else "no named room with a hazard or a rescue request"
        e = self._log(s, "occupant", device, tr, "NOTED_NOT_PUBLISHED", "noted", {"why": why}, caller)
        return {"outcome": "NOTED_NOT_PUBLISHED", "bucket": "noted", "why": why, "entry": e}

    # ------------------------------------------------------------------ v4.2 · responder return reports (reverse audio, unsigned)
    def responder_report(self, s, body: dict) -> dict:
        """A field responder's phone has no console key: its acoustic report is only a REQUEST. It never changes the map
        or unlocks the sign-off until the human coordinator confirms it on the console."""
        from .service import ApiError
        if not isinstance(body, dict) or not set(body) <= {"device_id", "transcript", "slot"}:
            raise ApiError(400, "body must be {device_id, transcript, slot?}")
        device, tr, slot = body.get("device_id"), body.get("transcript"), body.get("slot")
        if not isinstance(device, str) or not DEVICE_RE.fullmatch(device):
            raise ApiError(422, "device_id must be 1..64 chars [A-Za-z0-9_-]")
        if not isinstance(tr, str) or not tr.strip() or len(tr) > 160:
            raise ApiError(422, "transcript must be 1..160 chars")
        if slot is None:
            zs = self._zones_named(s, tr); slot = zs[0] if len(zs) == 1 else None
        if slot is not None and (not isinstance(slot, int) or not (0 <= slot < s.n)):
            raise ApiError(422, "unknown slot")
        if not self._rate_ok("resp-" + device):
            raise ApiError(429, "too many reports from this device; wait a minute")
        return self._add_pending(s, device, tr, slot, None)

    def _add_pending(self, s, device: str, tr: str, slot, binding: dict | None) -> dict:
        item = {"id": "rsp-" + uuid.uuid4().hex[:8], "slot": slot, "name": s.manifest["zones"][slot]["name"] if slot is not None else "room not stated",
                "transcript": tr, "device_id": device, "since": time.time(), "since_iso": now_iso(), "status": "PENDING"}
        if binding:
            item["binding"] = binding
        with self.svc.lock:
            with self.lock:
                self.responders.setdefault(s.uuid, []).insert(0, item)
                if binding:
                    self.return_ids.setdefault(s.uuid, {})[binding["request_id"]] = item["id"]
            self.svc.bump_op(s)                      # v10: a pending return is part of the operational snapshot
            item["received_op_rev"] = s.op_rev
        e = self._log(s, "responder", device, tr, "RESPONDER_REPORT_PENDING", "responder",
                      {"slot": slot, "responder_id": item["id"], **({"binding": binding} if binding else {})},
                      f"📥 FIELD RESPONDER #{device[-4:].upper()}")
        with self.svc.lock:
            self.svc.checkpoint(s, "responder_report_pending", f"Responder return pending: {tr[:60]}", e["ts"])
        return {"outcome": "RESPONDER_REPORT_PENDING", "item": item, "entry": e}

    def responder_decide(self, s, item_id: str, decision: str, reviewed_op_rev: int | None = None) -> dict:
        from .service import ApiError
        with self.lock:
            item = next((x for x in self.responders.get(s.uuid, []) if x["id"] == item_id), None)
        if item is None:
            raise ApiError(404, "unknown responder report")
        if item["status"] != "PENDING":
            raise ApiError(409, f"already {item['status'].lower()}")
        if reviewed_op_rev is not None and reviewed_op_rev != s.op_rev:        # v10: the decision binds the revision actually reviewed
            raise ApiError(409, f"stale review: the incident is now at op_rev {s.op_rev} (you reviewed {reviewed_op_rev}); review again")
        if decision == "dismiss":
            with self.svc.lock:
                item["status"] = "DISMISSED"
                self.svc.bump_op(s)
            e = self._log(s, "coordinator", "console", f"Dismissed: {item['transcript']}", "RESPONDER_REPORT_DISMISSED", "responder", {"responder_id": item_id}, "🔑 COORDINATOR")
            with self.svc.lock:
                self.svc.checkpoint(s, "responder_report_dismissed", f"Return dismissed: {item['name']}", e["ts"])
            return {"ok": True, "item": item}
        slot = item["slot"]
        if slot is None:
            raise ApiError(422, "the report names no room: dismiss it and ask the responder to repeat")
        # v10: an old evacuation return never downgrades a newer person report (re-review required)
        ref = (item.get("binding") or {}).get("op_rev", item.get("received_op_rev"))
        if ref is not None and s.person_op_rev.get(slot, -1) > ref and s.state[slot]["inspection_status"] == "PERSON_INSIDE":
            raise ApiError(409, f"newer person report in {item['name']} (op_rev {s.person_op_rev[slot]}) arrived after this return (op_rev {ref}): "
                                "it cannot be confirmed; dismiss it and request a new return")
        result = None
        if s.state[slot]["inspection_status"] == "PERSON_INSIDE":
            result = self.evacuated(s, f"zone-{slot}", callsign="COORDINATOR", on_scene=True)
            if not result["ok"]:
                raise ApiError(409, f"not applied: {result['result'].get('issue')}")
        with self.svc.lock:
            item["status"] = "CONFIRMED"; item["confirmed_iso"] = now_iso()
            self.svc.bump_op(s)
        e = self._log(s, "coordinator", "console", f"Confirmed: {item['transcript']}", "RESPONDER_REPORT_CONFIRMED", "responder",
                      {"responder_id": item_id, "slot": slot}, "🔑 COORDINATOR")
        with self.svc.lock:
            self.svc.checkpoint(s, "responder_report_confirmed", f"Return confirmed → recheck: {item['name']}", e["ts"])
        return {"ok": True, "item": item, "result": (result or {}).get("result")}

    def _warden_confirms(self, s) -> list[int]:
        """Disabled (Variant B): a warden message is a proposal for the coordinator, it confirms nothing by itself."""
        return []

    # ------------------------------------------------------------------ views
    def inspector(self, s) -> dict:
        with self.lock:
            feed = list(self.feed.get(s.uuid, []))[-30:]
            pend = [{"slot": k, "name": s.manifest["zones"][k]["name"], "status": v["status"], "count": len(v["devices"]),
                     "quorum": QUORUM, "confirmed_by": v.get("confirmed_by")} for k, v in self.pending.get(s.uuid, {}).items()]
            resp = [dict(x) for x in self.responders.get(s.uuid, [])]
        return {"feed": feed[::-1], "pending": pend, "quorum": QUORUM, "responders": resp}

    def triage(self, s) -> list[dict]:
        items = []
        h_cache = {}
        for slot in sorted(s.state):
            if s.state[slot]["inspection_status"] != "PERSON_INSIDE":
                continue
            h = h_cache.setdefault(slot, self.svc.zone_history(s.uuid, slot))
            found = next((e for e in reversed(h["entries"]) if e["after"]["inspection_status"] == "PERSON_INSIDE"), None)
            quote = found["quote"] if found else ""
            items.append({"id": f"zone-{slot}", "kind": "PERSON_INSIDE", "slot": slot, "name": h["name"], "floor": h["floor"],
                          "door_access": h["door_access"], "condition": condition_of(quote), "transcript": quote,
                          "since_iso": found["created_at"] if found else None, "status": "WAITING", "callsign": (found or {}).get("callsign")})
        with self.lock:
            items += [dict(x) for x in self.rescue.get(s.uuid, [])]
        for it in items:
            it["dispatch"] = (f"Rescue team to {it['name']}" + (f", {', '.join(it['condition'])}" if it.get("condition") else "")
                              + (". Door locked, bring the key." if it.get("door_access") == "LOCKED" else "."))
        return sorted(items, key=lambda x: (x["status"] != "WAITING", x["kind"] != "SOS"))

    def evacuated(self, s, item_id: str, callsign: str = "TRIAGE", on_scene: bool = False) -> dict:
        from .service import ApiError
        if item_id.startswith("sos-"):
            with self.lock:
                for x in self.rescue.get(s.uuid, []):
                    if x["id"] == item_id:
                        x["status"] = "EVACUATED"; x["evacuated_iso"] = now_iso()
                        self._log(s, "warden", "console", f"Marked evacuated: {x['name']}", "EVACUATED", "rescue", {"triage_id": item_id}, "🔑 TRIAGE")
                        return {"ok": True, "item": x}
            raise ApiError(404, "unknown triage item")
        m = re.fullmatch(r"zone-(\d+)", item_id)
        if not m or int(m.group(1)) not in s.state or s.state[int(m.group(1))]["inspection_status"] != "PERSON_INSIDE":
            raise ApiError(404, "unknown triage item")
        slot = int(m.group(1)); name = s.manifest["zones"][slot]["name"]
        locked = s.state[slot]["door_access"] == "LOCKED"
        if locked and not on_scene:
            raise ApiError(409, f"{name} is locked: report the door open first, then evacuate")
        # v5.1 Gate 1: journal exactly what was reported — an evacuation, not a search. The room goes to RECHECK
        # (UNCONFIRMED) and keeps its door state; green needs a separate "searched and empty" report.
        tr = f"Person evacuated from {name}; room not yet searched."
        res = self.svc.submit_report({"session_uuid": s.uuid, "report_id": uuid.uuid4().hex, "source": "triage",
                                      "engine": "rules", "transcript": tr, "callsign": callsign})
        return {"ok": res["outcome"] == "ACCEPTED", "result": res}

    def compare(self, s, transcript: str) -> dict:
        """Dry run on the current state with both engines: nothing is published or journaled."""
        from .service import ApiError
        if not isinstance(transcript, str) or not transcript.strip() or len(transcript) > 500:
            raise ApiError(422, "transcript must be 1..500 chars")
        out = {}
        for eng in ("rules", "qwen"):
            if eng == "qwen" and self.svc.qwen_extract is None:
                out[eng] = {"outcome": "UNAVAILABLE"}; continue
            t0 = time.time()
            with self.svc.lock:
                res = self.svc._process(s, "dry-" + uuid.uuid4().hex, "typed", eng, transcript)
            changes = [{"name": s.manifest["zones"][c["slot"]]["name"], "after": c["after"]}
                       for f in res["frames"] for c in f["changes"] if c["before"] != c["after"]]
            final = {}                       # v5: what this engine reads from the words (last statement per room), even when the room already shows it
            for f in res["frames"]:
                for c in f["changes"]:
                    final[c["slot"]] = {"slot": c["slot"], "name": s.manifest["zones"][c["slot"]]["name"], "after": c["after"], "quote": c.get("quote")}
            out[eng] = {"outcome": res["outcome"], "issue": res.get("issue"), "changes": changes, "final": list(final.values()), "latency_s": round(time.time() - t0, 2)}
        return out


def phases_view(transcript: str) -> list[dict]:
    """Phases of a report; a phase followed by an explicit correction is shown crossed out."""
    ph = P.segment(transcript) if transcript.strip() else []
    return [{"text": p.text.strip(), "struck": i + 1 < len(ph) and ph[i + 1].is_correction} for i, p in enumerate(ph)]


def condition_of(text: str) -> list[str]:
    q = " " + re.sub(r"[^a-z' ]", " ", (text or "").lower()) + " "
    hits = [w for w in CONDITION_WORDS if f" {w} " in q]
    return [w for w in hits if not any(o != w and w in o for o in hits)]


def signed_snapshot(svc, signer, session_uuid: str | None, frame: int = 3) -> dict:
    """0x03 Signed Warden Escape Broadcast of the current state (venues up to 21 zones) + the escape routes it implies."""
    from .service import ApiError
    s = svc.get_session(session_uuid)
    with svc.lock:
        codes = svc.protocols.overlay(s, [codec.axes_code(s.state[i]["inspection_status"], s.state[i]["door_access"]) for i in range(s.n)])
        rseq, sid = s.revision_seq, s.session_id
    if frame == 5 and s.n > codec.INC_MAX_ZONES:              # v9: honest limit, rooms are never truncated
        raise ApiError(422, f"Acoustic 0x05 snapshot supports up to {codec.INC_MAX_ZONES} zones (this plan has {s.n})")
    if s.n > codec.SIGNED_MAX_ZONES:
        raise ApiError(422, f"signed broadcast carries up to {codec.SIGNED_MAX_ZONES} zones; use the 33-byte frame for this venue")
    if frame == 5:
        if s.n > codec.INC_MAX_ZONES:
            raise ApiError(422, f"Acoustic 0x05 snapshot supports up to {codec.INC_MAX_ZONES} zones (this plan has {s.n})")
        if s.op_rev > 0xFFFF:
            raise ApiError(409, "operational revision exceeds 65535: start a new incident session")
        now = time.time()
        obs = [now - svc_ts for slot, svc_ts in s.slot_observed_ts.items() if s.state[slot]["inspection_status"] != "NO_REPORT" or s.state[slot]["door_access"] != "UNKNOWN"]
        obs_age = min(255, max(0, int(max(obs) if obs else 0)) // 10)
        payload = codec.encode_inc(s.site_hash, codec.incident_id_of(s.uuid), s.op_rev, int(now), obs_age, codes, signer.key)   # v9: op_rev
    elif frame == 4:
        if s.n > codec.TS_MAX_ZONES:
            raise ApiError(422, f"timestamped frame carries up to {codec.TS_MAX_ZONES} zones")
        payload = codec.encode_ts(s.site_hash, rseq, int(time.time()), codes, signer.key)
    else:
        payload = codec.encode_signed(s.site_hash, sid, rseq, codes, signer.key)
    exits = T.exit_slots(s.manifest)
    return {"payload": payload, "frame": frame, "bytes": {5: codec.INC_LEN, 4: codec.TS_LEN}.get(frame, codec.SIGNED_LEN),
            "incident_id": f"0x{codec.incident_id_of(s.uuid):08x}", "revision": s.revision, "op_rev": s.op_rev, "chars": len(payload), "codes": codes, "revision_seq": rseq,
            "session_id": sid, "site_hash": f"0x{s.site_hash:04x}", "manifest_sha256": s.sha, "public_key_b64": signer.public_b64,
            "exits": exits, "routes": {str(z["slot"]): T.safe_escape_route(s.manifest, codes, z["slot"]) for z in s.manifest["zones"]}}
