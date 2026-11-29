"""Variant B · field voice, human review. Phone reports (audio or typed) land in a COORDINATOR-ONLY inbox. Nothing here can change the official map:
the only mutation is Inbox.apply(), an explicit coordinator action that commits a non-mutating proposal through the existing commit path.

Privacy: raw audio, original transcripts, classifications and the queue are served only to the loopback coordinator console (requests that arrive
through the receiver proxy carry X-Sweep-Proxy and are refused). Participants get (a) an upload acknowledgement for THEIR OWN report id and
(b) the sanitized approved state — never audio, transcripts, other people's items or source identities. Tokens are short-lived, scoped, in memory.
Audio is stored under <data>/inbox/<session>/ (dir 0700, files 0600), validated as mono PCM16 16 kHz WAV <= 45 s before it is acknowledged."""
from __future__ import annotations

import hashlib
import hmac
import io
import json
import os
import re
import secrets
import threading
import time
import uuid
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import lexicon as L
from . import readback as RB
from . import landmarks as LM

MAX_AUDIO_BYTES = 1_500_000
MAX_AUDIO_S = 45.0
MAX_TEXT = 1000
TOKEN_TTL_MAX_S = 6 * 3600
RATE_PER_MIN = 12
ROLES = ("occupant", "warden")
CALLSIGN_RE = re.compile(r"^[A-Za-z0-9 _-]{1,24}$")
IDEM_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
# lightweight SOS detection runs FIRST and is deliberately broad: a possible call for help is never filtered for panic, hearsay or a missing room
SOS_WORDS = re.compile(r"\b(help|sos|trapped|stuck|can'?t (?:get out|breathe|move|find)|cannot (?:get out|breathe|move)|injur\w*|hurt|bleed\w*|unconscious|"
                       r"collaps\w*|need (?:a )?(?:medic|doctor|ambulance|help)|rescue|screaming|dying|someone (?:is )?(?:in|inside|there)|"
                       r"person (?:is )?(?:in|inside)|man down|woman down)\b", re.I)
HAZ_RE = re.compile(r"\b(smoke|fire|flood\w*|blocked|gas|water|leak\w*|collaps\w*|debris|dark|power|stuck|jammed|locked|bolted|trapped)\b", re.I)
QUICK_SIGNALS = {"help", "person", "smoke", "locked", "outside"}
VISITOR_CAPACITY = 350
PRIORITY_RANK = {"P1": 0, "P2": 1, "P3": 2}



def whisper_prompt(manifest: dict, hint: dict | None, lang: str = "en") -> str:
    """Vocabulary hint for Whisper: this floor's room names (the chosen room last, so it survives truncation) and the status words."""
    names = [z["name"] for z in manifest.get("zones", [])]
    if hint and hint.get("name") in names:
        names.remove(hint["name"]); names.append(hint["name"])
    text = ", ".join(names)[-480:].split(", ", 1)[-1] if len(", ".join(names)) > 480 else ", ".join(names)
    # Natural sentence case: Whisper copies the prompt's style, so a list of capitalised words makes it Title-Case the speech.
    if lang == "ru":                                                # Cyrillic status words keep Russian speech in Cyrillic (the lexicon is Russian-aware)
        return f"Комнаты: {text}. Комната чисто, дверь заперта, дым, человек внутри. Поправка: там заперто."
    return f"Rooms: {text}. The room is clear. Correction, the door is locked and I could not enter. There is smoke, a person is inside."

def _strip_jpeg_metadata(data: bytes) -> bytes | None:
    """A JPEG with every metadata segment removed (APP1…APP15: EXIF/GPS, XMP, ICC, maker notes; COM comments). APP0/JFIF and all
    image segments are kept byte for byte. Returns None when the bytes are not a well-formed baseline/progressive JPEG stream."""
    if len(data) < 4 or data[:2] != b"\xff\xd8":
        return None
    out, i, n = bytearray(b"\xff\xd8"), 2, len(data)
    while i + 4 <= n:
        if data[i] != 0xFF:
            return None
        m = data[i + 1]
        if m == 0xFF:                                   # fill byte
            i += 1; continue
        if m == 0xDA:                                   # start of scan: the compressed image follows to the end marker
            end = data.rfind(b"\xff\xd9")
            if end < i:
                return None
            out += data[i:end + 2]
            return bytes(out)
        if m in (0xD8, 0xD9) or 0xD0 <= m <= 0xD7 or m == 0x01:
            return None
        ln = int.from_bytes(data[i + 2:i + 4], "big")
        if ln < 2 or i + 2 + ln > n:
            return None
        if not (0xE1 <= m <= 0xEF or m == 0xFE):       # drop APP1..APP15 and COM; keep APP0 and every coding segment
            out += data[i:i + 2 + ln]
        i += 2 + ln
    return None


class InboxError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message); self.status, self.message = status, message


def _now() -> float:
    return time.time()


def _iso(t: float) -> str:
    import datetime as dt
    return dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def wav_check(data: bytes) -> dict:
    """Allowlist: RIFF/WAVE PCM16 mono 16 kHz, 0 < duration <= 45 s. Anything else is refused (the phone converts before upload)."""
    if len(data) < 44 or data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise InboxError(415, "not a WAV file (expected RIFF/WAVE mono PCM16 16 kHz; the phone converts before upload)")
    try:
        with wave.open(io.BytesIO(data)) as w:
            sr, ch, sw, n, comp = w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes(), w.getcomptype()
    except (wave.Error, EOFError) as e:
        raise InboxError(415, f"malformed WAV: {e}") from None
    if comp != "NONE" or (sr, ch, sw) != (16000, 1, 2):
        raise InboxError(415, f"expected mono PCM16 16 kHz WAV, got {ch} ch / {sw * 8} bit / {sr} Hz")
    dur = n / sr
    if n == 0 or dur > MAX_AUDIO_S:
        raise InboxError(413, f"audio must be 0 < duration <= {int(MAX_AUDIO_S)} s")
    return {"duration_s": round(dur, 2), "sample_rate": sr, "channels": ch}


class Inbox:
    def __init__(self, svc, base: Path, *, resume=True):
        self.svc, self.base = svc, Path(base)
        self.lock = threading.RLock()
        self.items: dict[str, dict] = {}
        self.idem: dict[tuple, str] = {}
        self.tokens: dict[str, dict] = {}
        self.visitor_entries: dict[str, dict] = {}
        self.rate: dict[str, list] = {}
        # Audio remains on disk while waiting. The local Whisper worker serializes inference.
        self._voices = ThreadPoolExecutor(max_workers=2, thread_name_prefix="inbox-voice")
        self.base.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(self.base, 0o700)
        except OSError:
            pass
        self._recover()
        if resume:
            self.resume_pending()

    # ------------------------------------------------------------------ persistence + crash recovery
    def _dir(self, session: str) -> Path:
        d = self.base / session
        d.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(d, 0o700)
        except OSError:
            pass
        return d

    def _save(self, it: dict, *, durable: bool = False) -> None:
        with self.lock:                                           # one writer at a time; atomic replace so a crash never leaves a half-written record
            d = self._dir(it["session_uuid"]); tmp = d / f".{it['id']}.{secrets.token_hex(3)}.tmp"
            with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as f:
                json.dump(it, f, ensure_ascii=False)
                if durable:
                    f.flush()
                    os.fsync(f.fileno())
            os.replace(tmp, d / f"{it['id']}.json")
            if durable:
                fd = os.open(d, os.O_RDONLY)
                try:
                    os.fsync(fd)
                finally:
                    os.close(fd)

    def _recover(self) -> None:
        """Items persisted before a crash come back; any audio still awaiting transcription is queued again (the original is never deleted)."""
        for f in self.base.glob("*/*.json"):
            try:
                it = json.loads(f.read_text(encoding="utf-8"))
                self.items[it["id"]] = it
                if it.get("idem_key"):
                    self.idem[(it["device_id"], it["idem_key"])] = it["id"]
            except (OSError, ValueError, KeyError):
                continue
    def resume_pending(self):
        for it in list(self.items.values()):
            if it.get("audio") and it["transcription"]["status"] == "PENDING":
                self._audit(it, "recovered", "transcription re-queued after restart")
                self._voices.submit(self._transcribe, it["id"])

    def _audit(self, it: dict, stage: str, detail: str = "") -> None:
        it.setdefault("audit", []).append({"at": _iso(_now()), "stage": stage, "detail": detail})
        self._save(it, durable=stage == "received")

    # ------------------------------------------------------------------ tokens (scoped, short-lived, issued only by the local coordinator)
    def issue_token(self, session_uuid: str, role: str, callsign: str | None, ttl_s: int) -> dict:
        self.svc._existing(session_uuid)
        if role not in ROLES:
            raise InboxError(422, "role must be occupant|warden")
        if callsign is not None and not CALLSIGN_RE.fullmatch(callsign):
            raise InboxError(422, "callsign must be 1..24 chars [A-Za-z0-9 _-]")
        ttl = max(60, min(int(ttl_s), TOKEN_TTL_MAX_S))
        tok = secrets.token_urlsafe(24)
        dev = "dev-" + secrets.token_hex(4)
        rec = {"session_uuid": session_uuid, "role": role, "callsign": callsign or ("WARDEN" if role == "warden" else "OCCUPANT"), "device_id": dev, "exp": _now() + ttl}
        with self.lock:
            self.tokens[hashlib.sha256(tok.encode()).hexdigest()] = rec
        return {"token": tok, "device_id": dev, "role": role, "callsign": rec["callsign"], "expires_at": int(rec["exp"]),
                "note": "Scoped to this incident and role; self-declared labels are NOT authentication; expires; held in memory only."}

    def auth(self, token: str | None) -> dict:
        if not token or len(token) > 80:
            raise InboxError(401, "field token required")
        with self.lock:
            rec = self.tokens.get(hashlib.sha256(token.encode()).hexdigest())
            if rec is None:
                raise InboxError(401, "unknown field token")
            if rec["exp"] < _now():
                self.tokens.pop(hashlib.sha256(token.encode()).hexdigest(), None)
                raise InboxError(401, "field token expired")
        return rec

    def issue_visitor_link(self, session_uuid: str, ttl_s: int = 3600) -> dict:
        """One explicitly opened, short-lived visitor entrance per incident. It cannot issue warden radios."""
        self.svc._existing(session_uuid)
        if type(ttl_s) is not int or not 60 <= ttl_s <= TOKEN_TTL_MAX_S:
            raise InboxError(422, "visitor entrance duration must be 60–21600 seconds")
        with self.lock:
            now = _now()
            for eid, item in list(self.visitor_entries.items()):
                if item["exp"] <= now:
                    self.revoke_visitor_link(item["session"], eid)
            entry = next((item for item in self.visitor_entries.values() if item["session"] == session_uuid), None)
            if entry is None:
                eid = secrets.token_hex(8)
                entry = {"entry_id": eid, "ticket": eid + "." + secrets.token_urlsafe(24),
                         "session": session_uuid, "exp": now + ttl_s, "key": secrets.token_bytes(32), "members": {}}
                self.visitor_entries[eid] = entry
            return {"entry_id": entry["entry_id"], "entry_token": entry["ticket"], "expires_at": int(entry["exp"]),
                    "capacity": VISITOR_CAPACITY, "join_count": len(entry["members"])}

    def join_visitor(self, ticket: str, client_nonce: str) -> dict:
        if not isinstance(ticket, str) or not re.fullmatch(r"[a-f0-9]{16}\.[A-Za-z0-9_-]{32}", ticket):
            raise InboxError(401, "visitor entrance link required")
        if not isinstance(client_nonce, str) or not re.fullmatch(r"[a-f0-9]{32}", client_nonce):
            raise InboxError(422, "invalid browser join identifier")
        with self.lock:
            entry = self.visitor_entries.get(ticket.split(".", 1)[0])
            if not entry or entry["exp"] <= _now() or not hmac.compare_digest(ticket, entry["ticket"]):
                raise InboxError(401, "visitor entrance has closed or expired")
            tok = hmac.new(entry["key"], client_nonce.encode(), hashlib.sha256).hexdigest()
            key = hashlib.sha256(tok.encode()).hexdigest()
            if key not in entry["members"]:
                if len(entry["members"]) >= VISITOR_CAPACITY:
                    raise InboxError(429, "visitor entrance is full; ask the coordinator for an individual radio")
                self.tokens[key] = {"session_uuid": entry["session"], "role": "occupant", "exp": entry["exp"],
                                    "device_id": "dev-" + secrets.token_hex(8), "callsign": f"Visitor {len(entry['members']) + 1}"}
                entry["members"][key] = self.tokens[key]["device_id"]
            rec = self.tokens.get(key)
            if not rec:
                raise InboxError(403, "this visitor radio has been revoked")
            return {"token": tok, "role": "occupant", "callsign": rec["callsign"], "expires_at": int(rec["exp"])}

    def revoke_visitor_link(self, session_uuid: str, entry_id: str, device_id: str | None = None) -> dict:
        with self.lock:
            entry = self.visitor_entries.get(entry_id)
            if not entry or entry["session"] != session_uuid:
                raise InboxError(404, "unknown visitor entrance for this incident")
            keys = [k for k, d in entry["members"].items() if device_id is None or device_id == d]
            if device_id is not None and not keys:
                raise InboxError(404, "unknown visitor radio")
            for key in keys:
                self.tokens.pop(key, None)
            if device_id is None:
                self.visitor_entries.pop(entry_id)
            return {"outcome": "REVOKED", "visitor_radios": len(keys)}

    def _rate_ok(self, device: str) -> bool:
        t = _now()
        with self.lock:
            xs = [x for x in self.rate.get(device, []) if t - x < 60]
            if len(xs) >= RATE_PER_MIN:
                self.rate[device] = xs; return False
            xs.append(t); self.rate[device] = xs
        return True

    # ------------------------------------------------------------------ intake
    def submit(self, auth: dict, idem_key: str, audio: bytes | None, text: str | None, via: str = "field", *, signal: str | None = None, slot: int | None = None, observed_ms: str | None = None, optical: dict | None = None,
               room_hint: int | None = None, room_source: str | None = None, lang: str = "en") -> dict:
        if not isinstance(idem_key, str) or not IDEM_RE.fullmatch(idem_key):
            raise InboxError(422, "X-Idem-Key must be 8..64 chars [A-Za-z0-9_-]")
        s = self.svc._existing(auth["session_uuid"])
        if signal is not None:
            if not isinstance(signal, str) or signal not in QUICK_SIGNALS or audio is not None or text is not None:
                raise InboxError(422, "invalid field signal")
            if slot is not None and (type(slot) is not int or not 0 <= slot < s.n):
                raise InboxError(422, "choose a room on this floor or leave the location unknown")
            if signal == "outside" and slot is not None:
                raise InboxError(422, "outside is a personal status, with no room")
            via = "field quick signal"
            place = s.manifest["zones"][slot]["name"] if slot is not None else None
            if signal == "help":
                text = "I need help." + (f" My location: {place}." if place else " Location not stated.")
            elif signal == "person":
                text = f"A person is in {place}." if place else "Person reported inside. Room unknown."
            elif signal == "outside":
                text = "I am outside."
            elif signal == "smoke":
                text = f"Smoke in {place}." if place else "Smoke reported; room unknown."
            else:
                text = f"{place} is locked." if place else "Door locked; room unknown."
        if (audio is None) == (text is None):
            raise InboxError(422, "send exactly one of audio or text")
        dev = auth["device_id"]
        meta = {}
        if audio is not None:
            if len(audio) > MAX_AUDIO_BYTES:
                raise InboxError(413, f"audio larger than {MAX_AUDIO_BYTES} bytes")
            meta = wav_check(audio)
        else:
            if not isinstance(text, str) or not text.strip() or len(text) > MAX_TEXT or re.search(r"[\x00-\x08\x0b-\x1f\x7f]", text):
                raise InboxError(422, f"text must be 1..{MAX_TEXT} chars of plain text")
        rid = "fr-" + secrets.token_hex(8)                              # server-allocated, unpredictable, incident-bound
        it = {"id": rid, "session_uuid": s.uuid, "device_id": dev, "role": auth["role"], "callsign": auth["callsign"], "idem_key": idem_key, "via": via,
              "identity": "self-declared (not authenticated)", "received_at": _iso(_now()), "received_t": _now(), "base_op_rev": s.op_rev,
              "audio": None, "transcript": None, "transcription": {"status": "NOT_APPLICABLE" if text is not None else "PENDING", "engine": None, "language": "en (worker configured for English only)"},
              "priority": None, "priority_reasons": [], "proposal": None, "status": "RECEIVED", "decision": None, "applied_op_rev": None, "audit": []}
        if optical is not None:
            it["optical"] = optical
            via = it["via"] = "unsigned portable field report"
            it["identity"] = "anonymous portable report, no device identity"
        if observed_ms is not None:
            if not isinstance(observed_ms, str) or not re.fullmatch(r"\d{13}", observed_ms):
                raise InboxError(422, "invalid phone report timestamp")
            it["reported_on_phone_at"] = _iso(int(observed_ms) / 1000)
        it["lang"] = "ru" if lang == "ru" else "en"                       # the phone's interface language: "ru" lets Whisper detect Russian or English
        if room_hint is not None:                                       # room chosen on the phone (door QR or picker) for a voice/typed report
            if signal is not None or type(room_hint) is not int or not 0 <= room_hint < s.n:
                raise InboxError(422, "room hint must be a room on this floor")
            via = {"door": "door label scanned on the phone", "list": "picked from the room list on the phone"}.get(room_source or "", "chosen on the phone (door QR or room list)")
            it["room_hint"] = {"slot": room_hint, "name": s.manifest["zones"][room_hint]["name"], "via": via, "source": room_source if room_source in ("door", "list") else None}
        if signal:
            it["signal"] = {"kind": signal, "room_slot": slot}
            it["rooms_named"] = [slot] if slot is not None else []
            it["priority"] = {"help": "P1", "person": "P1", "smoke": "P2", "locked": "P2", "outside": "P3"}[signal]
            it["priority_reasons"] = [f"explicit {signal} signal"]
            it["status"] = "NEEDS_REVIEW"
        with self.lock:
            prior = self.idem.get((dev, idem_key))
            if prior:
                previous = self.items[prior]
                if previous.get("signal") != it.get("signal") or previous.get("optical") != optical:
                    raise InboxError(409, "this report key was already used for a different signal")
                return self._ack(previous, duplicate=True)
            # A small, independent per-invitation lane keeps ordinary reports from using the SOS allowance.
            rate_key = f"{dev}:{signal}" if signal in ("help", "person") else dev
            if optical is None and not self._rate_ok(rate_key):
                raise InboxError(429, "too many reports from this device; retry shortly")
            if audio is not None:
                d = self._dir(s.uuid); p = d / f"{rid}.wav"
                fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, "wb") as f:
                    f.write(audio)
                    f.flush()
                    os.fsync(f.fileno())
                it["audio"] = {"file": p.name, "bytes": len(audio), "sha256": hashlib.sha256(audio).hexdigest(), "codec": "pcm_s16le 16 kHz mono WAV (phone-converted)", **meta}
            else:
                it["transcript"] = text.strip()
            self._audit(it, "received", via)
            self.items[rid] = it
            self.idem[(dev, idem_key)] = rid
        if audio is not None:
            self._voices.submit(self._transcribe, rid)
        elif not signal or (slot is not None and signal in ("person", "smoke", "locked")):
            self._understand(rid)
        return self._ack(it)

    def submit_drill(self, auth: dict, idem_key: str, audio: bytes | None, script: str, room_hint: int | None = None, room_source: str | None = None) -> dict:
        """Drill only (session origin 'simulation'): a synthesized sample recording of a scripted phrase. Real Whisper transcribes it when
        available; otherwise the script is used as the transcript and labelled as such. Never used for live incidents."""
        s = self.svc._existing(auth["session_uuid"])
        if getattr(s, "origin", None) != "simulation":
            raise InboxError(409, "drill reports are only allowed in a simulation session")
        if audio is None:
            ack = self.submit(auth, idem_key, None, script, via="drill (typed script; voice tools unavailable)", room_hint=room_hint, room_source=room_source)
            return ack
        ack = self.submit(auth, idem_key, audio, None, via="drill (synthesized sample voice)", room_hint=room_hint, room_source=room_source)
        it = self.items[ack["report_id"]]
        it["drill_script"] = script
        if getattr(self.svc, "transcribe_wav", None) is None:
            def _script_fallback(rid=ack["report_id"]):
                import time as _t
                for _ in range(100):
                    if self.items[rid]["transcription"]["status"] != "PENDING":
                        break
                    _t.sleep(0.05)
                x = self.items[rid]
                x["transcription"] = {"status": "SCRIPT", "engine": "drill script (Whisper unavailable in this run)", "language": "en"}
                x["transcript"] = script
                self._audit(x, "transcribed", "SCRIPT · drill script used because local Whisper is not running")
                self._understand(rid)
            threading.Thread(target=_script_fallback, daemon=True).start()
        return ack

    def _ack(self, it: dict, duplicate: bool = False) -> dict:
        """What the SUBMITTER may learn: that the coordinator's machine persisted the report. Not that anyone reviewed it, acted, or is responding."""
        return {"report_id": it["id"], "received": True, "received_at": it["received_at"], "duplicate": duplicate,
                "meaning": "Stored on the coordinator's computer. NOT yet reviewed. No responder is dispatched by this message."}

    # ------------------------------------------------------------------ transcription (local Whisper) -> classification -> non-mutating proposal
    def _transcribe(self, rid: str) -> None:
        it = self.items[rid]
        fn = getattr(self.svc, "transcribe_wav", None)
        try:
            if fn is None:
                raise RuntimeError("local Whisper is not available (SWEEP_NO_ML or model not ready)")
            data = (self.base / it["session_uuid"] / it["audio"]["file"]).read_bytes()
            with self.lock:
                s = self.svc._existing(it["session_uuid"])
            language = None if it.get("lang") == "ru" else "en"         # Russian phone: detect Russian or English; otherwise English
            t0 = _now()
            try:
                r = fn(data, prompt=whisper_prompt(s.manifest, it.get("room_hint"), it.get("lang", "en")), language=language)
            except TypeError:                                           # a recognizer without vocabulary/language options
                r = fn(data)
            tr = (r.get("transcript") or "").strip()
            it["transcription"] = {"status": "SILENCE" if r.get("silence") else ("DONE" if tr else "EMPTY"), "engine": r.get("engine", "mlx_whisper"),
                                   "latency_s": r.get("latency_s", round(_now() - t0, 2)), "rms": r.get("rms"), "gain": r.get("gain"),
                                   "language": r.get("language") or (language or "auto"), "dropped": r.get("dropped")}
            it["transcript"] = tr or None
            self._audit(it, "transcribed", f"{it['transcription']['status']} · {it['transcription']['engine']}")
        except Exception as e:  # noqa: BLE001  — failure is a reviewable state; the original audio is kept
            it["transcription"] = {"status": "FAILED", "engine": None, "error": f"{e.__class__.__name__}: {str(e)[:160]}", "language": None}
            self._audit(it, "transcription_failed", it["transcription"]["error"])
        self._understand(rid)

    def classify(self, s, text: str | None, audio_failed: bool) -> dict:
        reasons, slots = [], []
        if not text:
            return {"priority": "P1", "reasons": ["audio could not be understood or transcribed — LISTEN to the recording (urgent review, not discarded)"] if audio_failed else ["empty message"], "rooms": []}
        lex = self.svc.lexicon(s)
        toks = L.tokenize(text); cues = L.cues(toks, text)
        floors, _ = lex.floor_qualifiers(toks)
        for m in lex.mentions(toks, floors, []):
            if not m.landmark and len(m.slots) == 1 and m.via in ("name", "coord") and m.slots[0] not in slots:
                slots.append(m.slots[0])
        sos = bool(SOS_WORDS.search(text))
        if sos:
            reasons.append("possible call for help / person (SOS wording)")
        if cues.person:
            reasons.append("person mentioned")
        if sos or cues.person:
            if not slots:
                reasons.append("no room named — location unknown")
            return {"priority": "P1", "reasons": reasons, "rooms": slots}
        if slots and (cues.lock or cues.unlock or cues.positive or cues.neg or cues.inspect_neg or HAZ_RE.search(text)):
            return {"priority": "P2", "reasons": ["specific room with a reported condition"], "rooms": slots}
        return {"priority": "P3", "reasons": ["general / unverified call (kept, shown to the coordinator, not sent to participants)"], "rooms": slots}

    def _understand(self, rid: str) -> None:
        it = self.items[rid]
        with self.lock:
            s = self.svc._existing(it["session_uuid"])
        failed = it["transcription"]["status"] in ("FAILED", "SILENCE", "EMPTY")
        sig = it.get("signal")
        c = ({"priority": it["priority"], "rooms": [sig["room_slot"]], "reasons": it["priority_reasons"]}
             if sig else self.classify(s, it["transcript"], failed and it["audio"] is not None))
        named_in_speech = list(c["rooms"])
        it.pop("analysis_text", None)
        picked = "picked by the speaker" in ((it.get("room_hint") or {}).get("via") or "")
        if not sig and it.get("room_hint") and it["transcript"] and (not named_in_speech or picked):
            # The speaker chose the room on the phone (door label / list / read-back pick) and said only the condition
            # ("The door is locked."). Analyse "<room>. <what was said>" and record that the room came from the phone.
            it["analysis_text"] = f"{it['room_hint']['name']}: {it['transcript']}"   # one sentence, so the condition binds to the room
            self._audit(it, "room_from_phone", f"room not spoken; using {it['room_hint']['name']} ({it['room_hint']['via']})")
        if not sig and it.get("room_hint"):
            c["reasons"] = [r for r in c["reasons"] if not r.startswith("no room named")] + [f"room chosen on the phone: {it['room_hint']['name']}"]
            if it["room_hint"]["slot"] not in c["rooms"]:
                c["rooms"] = c["rooms"] + [it["room_hint"]["slot"]]
        it["priority"], it["priority_reasons"] = c["priority"], c["reasons"]
        it["rooms_named"] = c["rooms"]
        if it["transcript"]:
            self._audit(it, "analyzing", "")
            try:
                eng = "qwen" if getattr(self.svc, "qwen_extract", None) is not None else "rules"
                if it.get("signal"):
                    eng = "rules"
                hint = it.get("room_hint")
                p = self.svc.analyze_report({"session_uuid": s.uuid, "request_id": "ib" + secrets.token_hex(8), "source": "mic" if it["audio"] else "typed",
                                             "engine": eng, "transcript": it.get("analysis_text") or it["transcript"], "expected_op_rev": s.op_rev,
                                             "callsign": re.sub(r"[^A-Za-z0-9 _-]", "", it["callsign"])[:24] or "FIELD",
                                             **({"focus": [hint["slot"]]} if hint else {})})
                it["proposal"] = {"proposal_id": p.get("proposal_id"), "status": p.get("status"), "engine": p.get("engine", eng), "items": p.get("items", []),
                                  "issue": p.get("issue") or p.get("reason") or p.get("note"), "base_op_rev": s.op_rev, "analyzed_at": _iso(_now())}
                if it.get("signal") and (not p.get("items") or any(row.get("slot") != it["signal"]["room_slot"] for row in p["items"])):
                    it["proposal"] = {"status": "NEEDS_REVIEW", "engine": eng, "issue": "Room binding needs coordinator review", "items": []}
                    it["rooms_named"] = [it["signal"]["room_slot"]]
                    it["priority"] = "P1" if sig["kind"] == "person" else "P2"
                if not it["decision"]:
                    it["status"] = "PROPOSAL_READY" if it["proposal"].get("status") == "READY_TO_APPLY" else "NEEDS_REVIEW"
                self._audit(it, "proposal", f"{p.get('status')} · engine {it['proposal']['engine']}")
            except Exception as e:  # noqa: BLE001
                it["proposal"] = {"status": "ERROR", "issue": f"{e.__class__.__name__}: {str(e)[:160]}", "items": []}
                if not it["decision"]:
                    it["status"] = "NEEDS_REVIEW"
                self._audit(it, "proposal_error", it["proposal"]["issue"])
        else:
            if not it["decision"]:
                it["status"] = "NEEDS_REVIEW"
        if not sig:                                                     # radio read-back for the speaker: one template sentence or one question
            try:
                prev = it.get("speaker") or {}
                pid = (it.get("proposal") or {}).get("proposal_id")
                same = prev.get("proposal_id") == pid and prev.get("state") in ("confirmed", "rejected")
                it["speaker"] = prev if same else {**{k: v for k, v in prev.items() if k not in ("confirmed_text", "answered_at")},
                                                   "state": "awaiting", "readback": RB.build(s.manifest, it, LM.for_session(s)), "proposal_id": pid, "at": _iso(_now())}
            except Exception as e:  # noqa: BLE001  — a read-back is a convenience; the report itself is already stored
                it["speaker"] = {"state": "awaiting", "readback": {"kind": "repeat", "text": "Please say it again.", "options": []}, "error": str(e)[:120]}
        self._save(it)

    # ------------------------------------------------------------------ the speaker's own read-back (token-scoped; never another device's report)
    def _own(self, auth: dict, rid) -> dict:
        it = self.items.get(rid) if isinstance(rid, str) else None
        if not it or it["device_id"] != auth["device_id"] or it["session_uuid"] != auth["session_uuid"]:
            raise InboxError(404, "no such report of yours")
        return it

    def mine(self, auth: dict, rid: str) -> dict:
        it = self._own(auth, rid)
        sp = it.get("speaker") or {}
        ready = it["status"] != "RECEIVED" and it["transcription"]["status"] != "PENDING" and bool(sp.get("readback"))
        # what the coordinator did with THIS report, as a fixed sentence for its own speaker (no free text, nothing about other reports)
        coord = {"CLARIFICATION_REQUESTED": ("clarify", "Message from the coordinator: your report is not clear enough to act on. "
                                                        "Please say again which room you are in and what you see. If you need help, say “help” and the room."),
                 "APPLIED": ("applied", "The coordinator has put your report on the map. Thank you."),
                 "KEPT_UNVERIFIED": ("kept", "The coordinator has seen your report and keeps it as unverified for now.")}.get(it["status"])
        if it.get("coordinator_messages") and it["status"] != "APPLIED":      # the coordinator's latest own words win over the status sentence
            last = it["coordinator_messages"][-1]
            coord = (f"message-{last['n']}", "Message from the coordinator: " + last["text"])
        if not coord and it.get("coordinator_room"):
            coord = ("located", f"The coordinator confirmed your room: {it['coordinator_room']['name']}. Stay there if it is safe; help knows where you are.")
        return {"report_id": rid, "ready": ready, "heard": it.get("transcript") if ready else None, "speaker": sp if ready else None,
                "applied": it["status"] == "APPLIED", "engines": self._engines(it) if ready else None,
                "coordinator": {"state": coord[0], "text": coord[1]} if coord else None}

    def _engines(self, it: dict) -> dict:
        """Which local engines handled this report — names and timings only, nothing about other reports or the map."""
        out, tx, p = {}, it.get("transcription") or {}, it.get("proposal") or {}
        if tx.get("engine") == "mlx_whisper" and tx.get("status") in ("DONE", "EMPTY", "SILENCE"):
            out["stt"] = f"MLX Whisper · {tx.get('latency_s', '—')} s · on Mac"
        if p.get("engine") == "qwen":
            label = getattr(self.svc, "model_label", None)
            out["slm"] = f"{(label() if callable(label) else None) or 'local language model'} · on Mac"
        elif p.get("engine") == "rules":
            out["slm"] = "rule-based reader · on Mac"
        return out

    def answer(self, auth: dict, rid: str, body: dict) -> dict:
        """The speaker's answer: {"confirm": true|false, "readback": "<sentence shown>"} or {"slot": n} (room picked on the phone).
        Confirmation is the speaker's view only; the map still changes only by the coordinator's Apply."""
        it = self._own(auth, rid)
        if not isinstance(body, dict) or set(body) not in ({"confirm", "readback"}, {"slot"}):
            raise InboxError(400, 'body must be {"confirm": true|false, "readback": "<the sentence shown>"} or {"slot": n}')
        s = self.svc._existing(it["session_uuid"])
        with self.lock:
            sp = it.get("speaker") or {}
            rb = sp.get("readback") or {}
            if "confirm" in body:
                if not isinstance(body["confirm"], bool) or not isinstance(body["readback"], str):
                    raise InboxError(422, "confirm must be true or false")
                if body["readback"] != rb.get("text"):
                    raise InboxError(409, "the sentence changed since it was shown — check it again")
                if sp.get("state") in ("confirmed", "rejected"):
                    raise InboxError(409, f"already answered: {sp['state']}")
                if body["confirm"] and rb.get("kind") != "confirm":
                    raise InboxError(409, "there is nothing to confirm yet")
                pid = (it.get("proposal") or {}).get("proposal_id")
                if sp.get("proposal_id") != pid:
                    raise InboxError(409, "the reading changed since it was shown — check it again")
                it["speaker"] = {**sp, "state": "confirmed" if body["confirm"] else "rejected", "confirmed_text": rb.get("text"), "answered_at": _iso(_now())}
                state = it["speaker"]["state"]
                disputed_pid = pid if not body["confirm"] else None
            else:
                disputed_pid = None
                slot = body["slot"]
                if not isinstance(slot, int) or isinstance(slot, bool) or not 0 <= slot < s.n:
                    raise InboxError(422, "unknown room")
                if it["status"] not in ("NEEDS_REVIEW", "PROPOSAL_READY") or rb.get("kind") != "clarify" or sp.get("state") != "awaiting":
                    raise InboxError(409, "this report is not waiting for a room")
                it["room_hint"] = {"slot": slot, "name": s.manifest["zones"][slot]["name"], "via": "picked by the speaker after the read-back question"}
                it["speaker"] = {**sp, "state": "room_picked", "picked": it["room_hint"]["name"]}
                state = None
        if state:
            if disputed_pid:                                            # "No": this proposal version can no longer be applied by any entry point
                with self.svc.lock:                                     # (taken after the inbox lock is released: same order as apply)
                    prop = self.svc.proposals.get(disputed_pid)
                    if prop is not None:
                        prop["disputed"] = ("The speaker answered “No — not right” to this reading on the phone. This version cannot be "
                                            "applied; ask for a corrected report or keep it unverified.")
            self._audit(it, "speaker_" + state, (rb.get("text") or "")[:160])
            self._save(it)
            return {"report_id": rid, "speaker": it["speaker"]}
        self._audit(it, "speaker_picked_room", it["room_hint"]["name"])
        self._understand(rid)                                           # same words, now analysed with the room the speaker picked
        return self.mine(auth, rid)

    # ------------------------------------------------------------------ coordinator views and decisions (loopback console only)
    def _corroboration(self, items: list[dict]) -> dict:
        """Distinct DEVICE ids reporting the same room+condition. Not independent witnesses, not truth; never auto-applies."""
        seen: dict[tuple, set] = {}
        for it in items:
            if it["status"] in ("APPLIED", "DISMISSED") or not it.get("proposal"):
                continue
            for p in it["proposal"].get("items", []):
                a = p.get("after") or {}
                seen.setdefault((p.get("slot"), a.get("inspection"), a.get("smoke"), a.get("door")), set()).add(it["device_id"])
        return seen

    def coordinator_view(self, session_uuid: str, flt: str = "all") -> dict:
        with self.lock:
            its = [dict(i) for i in self.items.values() if i["session_uuid"] == session_uuid]
        cor = self._corroboration(its)
        out = []
        for it in its:
            n = 0
            for p in (it.get("proposal") or {}).get("items", []):
                a = p.get("after") or {}
                n = max(n, len(cor.get((p.get("slot"), a.get("inspection"), a.get("smoke"), a.get("door")), ())))
            v = {k: it[k] for k in ("id", "device_id", "role", "callsign", "identity", "received_at", "priority", "priority_reasons", "status", "audio", "transcript",
                                    "transcription", "proposal", "decision", "applied_op_rev", "audit", "base_op_rev", "via")}
            if it.get("optical"):
                v["optical"] = it["optical"]
            v["rooms_named"] = it.get("rooms_named", [])
            v["requires_help_resolution"] = self.open_help(it)
            v["resolution_note"] = it.get("resolution_note")
            v["reported_on_phone_at"] = it.get("reported_on_phone_at")
            v["room_hint"] = it.get("room_hint")
            v["speaker"] = it.get("speaker")
            _sp, _pid = it.get("speaker") or {}, (it.get("proposal") or {}).get("proposal_id")
            v["apply_blocked"] = ("speaker_disputed" if _sp.get("state") == "rejected" and _sp.get("proposal_id") == _pid and _pid else None)
            if it.get("signal"):
                v["signal"] = dict(it["signal"])
            v["corroboration"] = f"{n} device reports · not verified (distinct device ids are not independent witnesses)" if n >= 2 else None
            v["has_audio"] = bool(it.get("audio"))
            v["has_photo"] = bool(it.get("photo"))
            if it.get("coordinator_room"):
                v["coordinator_room"] = dict(it["coordinator_room"])
            out.append(v)
        out.sort(key=lambda x: (PRIORITY_RANK.get(x["priority"] or "P3", 2) if x["status"] not in ("APPLIED", "DISMISSED") else 3, -(self.items[x["id"]]["received_t"])))
        def keep(x):
            if flt == "urgent":
                return x["priority"] == "P1" and x["status"] not in ("APPLIED", "DISMISSED")
            if flt == "review":
                return x["status"] in ("NEEDS_REVIEW", "PROPOSAL_READY", "RECEIVED", "CLARIFICATION_REQUESTED", "KEPT_UNVERIFIED")
            if flt == "applied":
                return x["status"] == "APPLIED"
            return True
        view = [x for x in out if keep(x)]
        return {"items": view, "counts": {"urgent": sum(1 for x in out if x["priority"] == "P1" and x["status"] not in ("APPLIED", "DISMISSED")),
                                          "review": sum(1 for x in out if x["status"] in ("NEEDS_REVIEW", "PROPOSAL_READY", "RECEIVED", "CLARIFICATION_REQUESTED", "KEPT_UNVERIFIED")),
                                          "applied": sum(1 for x in out if x["status"] == "APPLIED"), "all": len(out)}, "filter": flt}

    # ---- room photo for the coordinator: the speaker's own report only; a re-encoded JPEG from the phone (no EXIF/GPS survives the
    #      canvas export); kept next to the report on this Mac, served only to the loopback console, never part of any export.
    PHOTO_MAX = 600_000

    def attach_photo(self, auth: dict, rid, data: bytes) -> dict:
        it = self._own(auth, rid)
        if not isinstance(data, (bytes, bytearray)) or not 2_000 <= len(data) <= self.PHOTO_MAX:
            raise InboxError(413 if isinstance(data, (bytes, bytearray)) and len(data) > self.PHOTO_MAX else 422, "photo must be a JPEG of 2 KB to 600 KB")
        data = _strip_jpeg_metadata(bytes(data))                              # phones (iOS Safari) add EXIF even to canvas exports: it is removed here
        if data is None or len(data) < 1_000:
            raise InboxError(422, "photo must be a JPEG image")
        if it["status"] in ("APPLIED", "DISMISSED"):
            raise InboxError(409, "this report is already closed")
        name = f"{it['id']}.photo.jpg"
        with self.lock:
            d = self._dir(it["session_uuid"]); tmp = d / f".{name}.{secrets.token_hex(3)}.tmp"
            with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
                f.write(bytes(data))
            os.replace(tmp, d / name)
            it["photo"] = {"file": name, "bytes": len(data), "at": _iso(_now())}
        self._save(it)
        return {"report_id": it["id"], "stored": True, "bytes": len(data)}

    def photo_bytes(self, rid: str) -> bytes:
        it = self.items.get(rid)
        if not it or not it.get("photo"):
            raise InboxError(404, "no photo for this report")
        p = (self.base / it["session_uuid"] / it["photo"]["file"]).resolve()
        if self.base.resolve() not in p.parents or not p.is_file():
            raise InboxError(404, "no photo for this report")
        return p.read_bytes()

    def locate(self, rid: str, slot) -> dict:
        """The coordinator names the room for a report (for example after looking at its photo). A location hint only: the map
        still changes only through Apply; the speaker is told which room was confirmed."""
        it = self.items.get(rid)
        if not it:
            raise InboxError(404, "no such report")
        s = self.svc._existing(it["session_uuid"])
        if type(slot) is not int or not 0 <= slot < s.n:
            raise InboxError(422, "slot must be a room on this floor")
        if it["status"] in ("APPLIED", "DISMISSED"):
            raise InboxError(409, "this report is already closed")
        name = next(z["name"] for z in s.manifest["zones"] if z["slot"] == slot)
        with self.lock:
            it["room_hint"] = {"slot": slot, "name": name, "via": "chosen by the coordinator" + (" from the room photo" if it.get("photo") else ""), "source": "coordinator"}
            it["rooms_named"] = [slot]
            it["coordinator_room"] = {"slot": slot, "name": name, "at": _iso(_now())}
        self._save(it)
        return {"report_id": rid, "room": {"slot": slot, "name": name}}

    def message(self, rid: str, text) -> dict:
        """A short message or question from the coordinator to the phone that sent this report (shown and spoken there)."""
        it = self.items.get(rid)
        if not it:
            raise InboxError(404, "no such report")
        if not isinstance(text, str):
            raise InboxError(422, "text must be 1..200 characters")
        text = "".join(ch for ch in text if ch.isprintable()).strip()
        if not 1 <= len(text) <= 200:
            raise InboxError(422, "text must be 1..200 characters")
        with self.lock:
            msgs = it.setdefault("coordinator_messages", [])
            if len(msgs) >= 50:
                raise InboxError(429, "too many messages for one report")
            msgs.append({"n": len(msgs) + 1, "text": text, "at": _iso(_now())})
        self._save(it)
        return {"report_id": rid, "n": len(msgs)}

    def audio_bytes(self, rid: str) -> bytes:
        it = self.items.get(rid)
        if not it or not it.get("audio"):
            raise InboxError(404, "no such audio")
        p = (self.base / it["session_uuid"] / it["audio"]["file"]).resolve()
        if self.base.resolve() not in p.parents:
            raise InboxError(404, "no such audio")
        return p.read_bytes()

    def apply(self, rid: str, expected_op_rev: int, request_id: str) -> dict:
        """THE ONLY MUTATION: an explicit coordinator Apply of a valid, current, non-mutating proposal (existing atomic commit + revalidation)."""
        with self.svc.lock, self.lock:
            return self._apply_reviewed(rid, expected_op_rev, request_id)

    def _apply_reviewed(self, rid: str, expected_op_rev: int, request_id: str) -> dict:
        it = self.items.get(rid)
        if not it:
            raise InboxError(404, "no such report")
        if it["status"] == "APPLIED":
            return {"outcome": "ALREADY_APPLIED", "applied_op_rev": it["applied_op_rev"]}
        if it["status"] == "DISMISSED":
            raise InboxError(409, "this report was closed by the coordinator")
        p = it.get("proposal") or {}
        if p.get("status") != "READY_TO_APPLY" or not p.get("proposal_id"):
            raise InboxError(409, "this report has no valid proposal to apply (needs review: edit, clarify or keep unverified)")
        sp = it.get("speaker") or {}
        if sp.get("state") == "rejected" and sp.get("proposal_id") == p["proposal_id"]:
            self._audit(it, "apply_refused", "speaker disputed this reading")
            raise InboxError(409, "The speaker answered “No — not right” to this reading. It cannot be applied; ask for a corrected report or keep it unverified.")
        try:
            r = self.svc.commit_report({"session_uuid": it["session_uuid"], "proposal_id": p["proposal_id"], "expected_op_rev": expected_op_rev, "request_id": request_id})
        except Exception as e:  # noqa: BLE001  — stale / conflicting: stays visible for review, nothing is applied
            self._audit(it, "apply_refused", f"{e.__class__.__name__}: {getattr(e, 'message', str(e))[:140]}")
            if getattr(e, "pending_help", False):
                raise InboxError(409, e.message) from None
            it["status"] = "NEEDS_REVIEW"; self._save(it)
            raise InboxError(409, f"not applied — {getattr(e, 'message', str(e))}. Re-analyse and review again.") from None
        s = self.svc._existing(it["session_uuid"])
        it["status"], it["decision"], it["applied_op_rev"] = "APPLIED", "APPLIED_BY_COORDINATOR", s.op_rev
        self._audit(it, "coordinator_applied", f"op {s.op_rev}")
        return {"outcome": "APPLIED", "applied_op_rev": s.op_rev, "result": r}

    def retranscribe(self, rid: str) -> dict:
        it = self.items.get(rid)
        if not it or not it.get("audio") or it["status"] == "APPLIED":
            raise InboxError(404, "no re-transcribable audio for this report")
        with self.lock:
            if it["transcription"]["status"] != "PENDING":
                it["transcription"] = {**it["transcription"], "status": "PENDING"}
                self._audit(it, "retranscribe_requested", "")
                self._voices.submit(self._transcribe, rid)
        return {"outcome": "REQUEUED"}

    @staticmethod
    def open_help(it: dict) -> bool:
        if it["status"] in ("APPLIED", "DISMISSED"):
            return False
        if (it.get("signal") or {}).get("kind") in ("help", "person"):
            return True
        if it.get("priority") != "P1":
            return False
        if any(row.get("after", {}).get("inspection") == "PERSON_INSIDE"
               for row in (it.get("proposal") or {}).get("items", [])):
            return True
        return bool(SOS_WORDS.search(it.get("transcript") or ""))

    def help_conflicts(self, session_uuid: str, clear_slots: set[int]) -> set[int]:
        conflicts = set()
        for it in self.items.values():
            if it["session_uuid"] != session_uuid or not self.open_help(it):
                continue
            slots = {row["slot"] for row in (it.get("proposal") or {}).get("items", [])
                     if row.get("after", {}).get("inspection") == "PERSON_INSIDE"}
            named = it.get("rooms_named", [])
            if not slots and len(named) == 1:
                slots.add(named[0])
            conflicts.update(slots & clear_slots)
        return conflicts

    def decide(self, rid: str, action: str, note: str | None = None) -> dict:
        with self.lock:
            it = self.items.get(rid)
            if not it:
                raise InboxError(404, "no such report")
            m = {"keep": ("KEPT_UNVERIFIED", "KEPT_UNVERIFIED"), "clarify": ("CLARIFICATION_REQUESTED", "CLARIFICATION_REQUESTED"), "dismiss": ("DISMISSED", "DISMISSED_BY_COORDINATOR")}
            if action not in m or it["status"] in ("APPLIED", "DISMISSED"):
                raise InboxError(422, "choose keep, clarify or dismiss for an open report")
            if note is not None and (not isinstance(note, str) or len(note) > 1000):
                raise InboxError(422, "use a note of at most 1000 characters")
            if action == "dismiss" and self.open_help(it):
                if not note or not note.strip():
                    raise InboxError(422, "record how this request for help was resolved")
                it["resolution_note"] = note.strip()
            it["status"], it["decision"] = m[action]
            self._audit(it, "coordinator_" + action, (note or "")[:1000])
            return {"outcome": it["status"]}

    # ------------------------------------------------------------------ participants: sanitized approved state only
    def approved_state(self, auth: dict) -> dict:
        s = self.svc._existing(auth["session_uuid"])
        with self.svc.lock:
            # only wardens see where a person was reported; visitors see that room as "not confirmed" (smoke and doors stay true)
            warden = auth.get("role") == "warden"
            seen = lambda i: s.state[i]["inspection_status"] if warden or s.state[i]["inspection_status"] != "PERSON_INSIDE" else "UNCONFIRMED"   # noqa: E731
            counts = {k: sum(1 for i in range(s.n) if seen(i) == k) for k in ("NO_REPORT", "UNCONFIRMED", "REPORTED_CLEAR", "PERSON_INSIDE")}
            if not warden:
                counts.pop("PERSON_INSIDE", None)
            rooms = [{"id": s.manifest["zones"][i]["id"], "name": s.manifest["zones"][i]["name"], "state": seen(i), "smoke": bool((s.facts.get(i) or {}).get("smoke")),
                      "door_locked": (s.facts.get(i) or {}).get("door") == "LOCKED"} for i in range(s.n)]
            cs = (auth.get("callsign") or "").strip().lower()
            mine = [{"room": s.manifest["zones"][a["slot"]]["name"], "task": a["task"], "state": a["state"]} for a in s.assignments.values()
                    if cs and a["assignee"].strip().lower() == cs and a["state"] not in ("closed", "cancelled")]
            # the caller's own reports that the coordinator applied (ids only, this device, this incident) — the phone's "Applied to map"
            applied = sorted(it["id"] for it in self.items.values() if it.get("device_id") == auth["device_id"] and it.get("session_uuid") == s.uuid
                             and it.get("status") == "APPLIED")[-50:]
            return {"venue": s.manifest["name"], "manifest_sha256": s.sha, "op_rev": s.op_rev, "as_of": _iso(_now()), "counts": counts, "rooms": rooms,
                    "you": {"label": auth.get("callsign"), "role": auth.get("role"), "assignments": mine, "applied": applied,
                            "checkin_scope": hashlib.sha256(f"{s.uuid}/{auth['device_id']}".encode()).hexdigest()[:24]},
                    "drill": getattr(s, "origin", None) == "simulation",
                    "note": "Coordinator-approved state only, last known; may be out of date. No audio, transcripts or source identities are shared."}
