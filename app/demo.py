"""▶ 60-second jury demo — prepared as a REAL rehearsal before the clock starts, then replayed on screen.

prepare() creates an isolated simulation incident (the drill builder), lets the bundled, labelled rehearsal voice go through the normal
field inbox (local Whisper → proposal), lets a second rehearsal participant send "Whole floor is clear." at the same time (refused by the
verifier), records the coordinator approval through the normal Apply path, signs the approved full floor, and checks that signature with
the SAME verifier code the responder phone runs (web/receiver/floor.js, executed by node). Everything the show displays comes from this
evidence record. Only sessions created here can be touched by demo actions; an operator's live incident is never a target.
"""
from __future__ import annotations

import json
import hashlib
import io
import math
import random
import sys
import wave
from array import array
import secrets
import shutil
import subprocess
import threading
import time
from pathlib import Path

from . import drill as DR
from . import guidance as GUIDE
from .inbox import InboxError

ROOT = Path(__file__).resolve().parent.parent
REUSE_S = 600                      # a rehearsal stays reusable for 10 minutes (the signed floor is valid for 15)
NARRATION = [                       # English narration; trimmed to fit its window, the original clip is never covered
    ("intro", "At the entrance, scan once to join the building radio."),
    ("radio", "The internet can go down. The phone still reaches the Mac over local Wi-Fi."),
    ("quote", "Whisper transcribes the voice. {engine} picks out the correction. The map is still unchanged."),
    ("readback", "The speaker confirms what was heard. The coordinator still decides."),
    ("apply", "Babylon now needs a recheck. The door was reported locked."),
    ("handoff", "A prepared phone can verify this map with Wi-Fi and cellular off."),
    ("close", "One correction, one human decision, the same map in two hands."),
]


class DemoError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message); self.status = status; self.message = message


def radio_rehearsal_wav(data: bytes) -> bytes:
    """Deterministic radio texture for this synthetic demo only; never field audio.

    Keep every PCM frame. Narrowband speech, strong static, bursts and short fades
    precede ASR, so the stored original and the recognizer hear identical bytes.
    """
    try:
        with wave.open(io.BytesIO(data), "rb") as source:
            if source.getnchannels() != 1 or source.getsampwidth() != 2 or source.getcomptype() != "NONE":
                raise DemoError(503, "the rehearsal radio input must be mono PCM16")
            rate = source.getframerate()
            pcm = array("h", source.readframes(source.getnframes()))
    except (wave.Error, EOFError) as error:
        raise DemoError(503, "the rehearsal radio input is not a valid WAV") from error
    if sys.byteorder != "little":
        pcm.byteswap()
    if rate < 8000 or not pcm or not any(pcm):
        raise DemoError(503, "the rehearsal radio input contains no usable speech audio")
    dt = 1 / rate
    high = (1 / (2 * math.pi * 500)) / (1 / (2 * math.pi * 500) + dt)
    low = dt / (1 / (2 * math.pi * 2300) + dt)
    previous = hp = lp = lp2 = 0.0
    filtered = []
    for sample in pcm:
        value = sample / 32768
        hp = high * (hp + value - previous); previous = value
        lp += low * (hp - lp)
        lp2 += low * (lp - lp2)
        filtered.append(lp2)
    source_rms = math.sqrt(sum((x / 32768) ** 2 for x in pcm) / len(pcm))
    rms = math.sqrt(sum(x*x for x in filtered) / len(filtered))
    gain = min(source_rms, 0.19) / max(rms, 1e-9)
    level = min(source_rms, 0.19)
    rng = random.Random(0x5357454550)
    width = max(1, round(rate * 0.05))
    bursts = [round(len(pcm) * fraction) for fraction in (0.04, 0.21, 0.38, 0.57, 0.76, 0.94)]
    fade_width = max(1, round(rate * 0.04))
    fades = [round(len(pcm) * fraction) for fraction in (0.14, 0.49, 0.83)]
    mixed = []
    for i, value in enumerate(filtered):
        crackle = max((max(0, 1-abs(i-center)/width) for center in bursts), default=0)
        fade = max((max(0, 1-abs(i-center)/fade_width) for center in fades), default=0)
        mixed.append(value*gain*(1-0.82*fade) + rng.uniform(-1, 1)*level*(0.65+1.8*crackle))
    scale = min(1.0, 0.78 / max(max(abs(x) for x in mixed), 1e-9))
    result = array("h", (round(x * scale * 32767) for x in mixed))
    if sys.byteorder != "little":
        result.byteswap()
    out = io.BytesIO()
    with wave.open(out, "wb") as target:
        target.setnchannels(1); target.setsampwidth(2); target.setframerate(rate)
        target.writeframes(result.tobytes())
    return out.getvalue()


class Demo:
    def __init__(self, svc, signer, data_dir: Path, tts=None, transfer=None):
        self.svc, self.signer, self.tts, self.transfer = svc, signer, tts, transfer
        self.dir = Path(data_dir) / "demo"; self.dir.mkdir(parents=True, exist_ok=True)
        self.sessions: set[str] = set()
        self.latest: dict | None = None
        self._lock = threading.Lock()                                # one preparation at a time; a second click reuses it
        for f in sorted(self.dir.glob("rehearsal-*.json")):                # sessions created by earlier demo runs stay demo-only
            try:
                self.sessions.add(json.loads(f.read_text())["session_uuid"])
            except (OSError, ValueError, KeyError):
                continue

    def owns(self, session_uuid: str) -> bool:
        return session_uuid in self.sessions

    # ---------------------------------------------------------------- evidence
    def prepare(self, force: bool = False) -> dict:
        with self._lock:
            return self._prepare(force)

    def _prepare(self, force: bool = False) -> dict:
        ev = self.latest
        if ev and not force and time.time() - ev["prepared_t"] < REUSE_S and ev["session_uuid"] in self.svc.sessions:
            return ev
        t0 = time.time()
        svc, inbox = self.svc, self.svc.inbox
        # 1 · an isolated simulation incident on the full KALLE floor with the same committed sample events as "Open a drill"
        u = svc.create_session({"preset": DR.PRESET, "simulation": True})["session_uuid"]; self.sessions.add(u)
        svc.protocols.set(svc.sessions[u], "fire")
        for text, cs in DR.SAMPLES:
            p = svc.analyze_report({"session_uuid": u, "request_id": "dm-" + secrets.token_hex(6), "source": "typed", "engine": "rules", "transcript": text,
                                    "expected_op_rev": svc.sessions[u].op_rev, "callsign": f"{cs} drill sample"})
            if p.get("status") == "READY_TO_APPLY":
                svc.commit_report({"session_uuid": u, "proposal_id": p["proposal_id"], "expected_op_rev": svc.sessions[u].op_rev, "request_id": "dmc-" + secrets.token_hex(6)})
        s = svc.sessions[u]
        bab = next(z for z in s.manifest["zones"] if z["name"].startswith("Babylon"))
        # 2 · the shared entrance code gives this phone its own incident-bound identity (no room, no location)
        entry = inbox.issue_visitor_link(u, 3600)
        alpha = inbox.join_visitor(entry["entry_token"], secrets.token_hex(16))
        auth = inbox.auth(alpha["token"])
        # A separate first report is rejected through the real speaker gate. It stays rejected;
        # the following corrected voice report is a new report, never a reversal of this decision.
        rejection = self._rejection(auth, s, bab)
        # 3 · the Babylon door label supplies the room hint; the speaker holds, speaks the rehearsal clip, releases
        no_ml = getattr(svc, "transcribe_wav", None) is None                    # SWEEP_NO_ML=1 (e.g. ./start.sh without a local model)
        wav = None if no_ml else DR.synth_wav(DR.PENDING, self.dir.parent / "drill")
        if no_ml:
            # The labelled script enters the verifier directly in captions-only mode.
            ack = inbox.submit_drill(auth, "demo-" + secrets.token_hex(8), wav, DR.PENDING, room_hint=bab["slot"], room_source="door")
        else:
            if not wav:
                raise DemoError(503, "the rehearsal voice clip is not available on this Mac")
            wav = radio_rehearsal_wav(wav)
            ack = inbox.submit(auth, "demo-" + secrets.token_hex(8), wav, None, via="rehearsal (synthetic voice with simulated radio noise)",
                               room_hint=bab["slot"], room_source="door")
        rid = ack["report_id"]
        it = self._wait(rid, script=no_ml and wav is not None)
        before = self._room(u, bab["slot"])
        prop = it.get("proposal") or {}
        if prop.get("status") != "READY_TO_APPLY":
            raise DemoError(503, f"the rehearsal report was not understood ({prop.get('issue') or it['status']})")
        row = next((x for x in prop.get("items", []) if x["slot"] == bab["slot"]), None)
        if not row or row.get("after", {}).get("door") != "LOCKED" or row.get("after", {}).get("inspection") != "UNCONFIRMED" \
                or len(row.get("quotes") or []) < 2:
            raise DemoError(503, "the rehearsal correction was not retained as locked/recheck with its source lineage")
        # 4 · read-back on the phone: the scripted rehearsal answer is "Yes" to the exact sentence shown (recorded through the normal path)
        rb = (it.get("speaker") or {}).get("readback") or {}
        answered = None
        if rb.get("kind") == "confirm":
            inbox.answer(auth, rid, {"confirm": True, "readback": rb["text"]})
            answered = {"answer": "yes", "by": alpha["callsign"], "at": time.strftime("%H:%M:%S"), "scripted": True}
        # 5 · a separate report from another warden, received after Alpha's: a whole-floor claim (refused by the verifier, no room changes)
        tok = inbox.issue_token(u, "warden", "Bravo drill", 3600)
        b_ack = inbox.submit(inbox.auth(tok["token"]), "demo-" + secrets.token_hex(6), None, "Whole floor is clear.", via="rehearsal (typed sample)")
        blanket = self._wait(b_ack["report_id"])
        op_before = s.op_rev
        counts_before = dict(svc.view(u)["counts"])
        guidance_before = GUIDE.build(svc, s, bab["slot"], "en", "occupant")
        guidance_before["source_revision"] = guidance_before["op_rev"]
        guidance_before["path_certified"] = False
        guidance_before["scope_note"] = "The KALLE demo has no surveyed escape topology. These are the approved facts before the coordinator applies the corrected report."
        applied = inbox.apply(rid, s.op_rev, "demo-ap-" + secrets.token_hex(5))          # the coordinator's approval (recorded rehearsal action)
        approved_at = time.time()
        after = self._room(u, bab["slot"])
        visitor = inbox.join_visitor(entry["entry_token"], secrets.token_hex(16))
        photo = self._photo(inbox.auth(visitor["token"]), s, bab)
        photo["participant"] = {"callsign": visitor["callsign"], "role": visitor["role"], "separate_from_voice": True}
        guidance = GUIDE.build(svc, s, bab["slot"], "en", "occupant")
        guidance["source_revision"] = guidance["op_rev"]
        guidance["path_certified"] = False
        guidance["scope_note"] = "The KALLE demo has no surveyed escape topology. This is the actual approved-state guidance, not a certified escape route."
        tr = self.transfer(u, s.op_rev)
        floor = tr.get("floor") or {}
        verdict = self._verify(floor.get("payload"), s)
        it = inbox.items[rid]
        ev = {"schema": "sweep.demo/2", "session_uuid": u, "venue": s.manifest.get("name"), "floor": (s.manifest.get("floors") or [{}])[0].get("name"),
              "prepared_t": time.time(), "prepared_at": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime()), "prepare_ms": round((time.time() - t0) * 1000),
              "label": "Recorded drill", "room": {"slot": bab["slot"], "name": bab["name"], "id": bab["id"]},
              "scenario": {"mode": "fire", "label": "Fire and smoke drill · synthetic room reports"},
              "entrance": {"kind": "shared visitor entrance (one code at the door of the building)", "entry_id": entry["entry_id"],
                           "identity": alpha["callsign"], "role": alpha["role"], "token": "withheld"},
              "location": {"source": (it.get("room_hint") or {}).get("via"), "room": bab["name"]},
              "mode": ({"no_ml": True, "note": "SWEEP_NO_ML=1: no speech recognition on this computer — the transcript is the rehearsal script and the deterministic rule checker read it"}
                       if no_ml else {"no_ml": False, "note": "local Whisper transcribed the rehearsal clip"}),
              "voice": {"report_id": rid, "callsign": it["callsign"], "audio_url": f"/api/inbox/{rid}/audio" if wav else None,
                        "sample": "synthesized rehearsal voice through a severely degraded simulated radio channel (narrowband, strong static, bursts and short fades); not a field recording" if wav else "no voice clip on this computer (captions only)",
                        "radio_simulated": bool(wav), "radio_profile": "sweep.rehearsal-radio/2-severe" if wav else None,
                        "radio_parameters": {"highpass_hz": 500, "lowpass_hz": 2300, "lowpass_stages": 2, "static_amplitude_per_speech_rms": 0.65, "burst_extra_amplitude_per_speech_rms": 1.8, "bursts": 6, "burst_half_width_ms": 50, "fades": 3, "fade_half_width_ms": 40, "minimum_speech_gain": 0.18, "peak_ceiling": 0.78} if wav else None,
                        "audio_sha256": hashlib.sha256(wav).hexdigest() if wav else None,
                        "transcript": it.get("transcript"), "engine": (it.get("transcription") or {}).get("engine"), "model": (it.get("transcription") or {}).get("model"),
                        "status": (it.get("transcription") or {}).get("status"), "latency_s": (it.get("transcription") or {}).get("latency_s"), "received_at": it["received_at"]},
              "proposal": {"proposal_id": prop.get("proposal_id"), "engine": prop.get("engine"), "quote": row.get("quote"), "quotes": row.get("quotes") or [row.get("quote")],
                           "start_cp": row.get("start_cp"), "end_cp": row.get("end_cp"), "before": row.get("before"), "after": row.get("after"), "reason": row.get("reason"),
                           "verifier": "deterministic span + permitted-change check (READY_TO_APPLY)"},
              "readback": {"text": rb.get("text"), "kind": rb.get("kind"), **(answered or {"answer": None})},
              "rejection": rejection,
              "photo": photo,
              "guidance": guidance,
              "guidance_before": guidance_before,
              "blanket": {"callsign": blanket["callsign"], "text": blanket.get("transcript"), "status": (blanket.get("proposal") or {}).get("status"),
                          "issue": "A whole-floor “all clear” names no room, so nothing on the map changes.", "items": len((blanket.get("proposal") or {}).get("items") or []),
                          "received_after_alpha": True},
              "approval": {"by": "coordinator (recorded rehearsal action through the normal Apply path)", "op_before": op_before, "op_after": applied.get("applied_op_rev"),
                           "at": time.strftime("%H:%M:%S", time.localtime(approved_at))},
              "map": {"before": before, "after": after, "counts_before": counts_before, "counts_after": svc.view(u)["counts"]},
              "signed": {"kind": "full floor · signed v1", "payload": floor.get("payload"), "chars": len(floor.get("payload") or ""), "op_rev": tr.get("op_rev"),
                         "issued_at": floor.get("issued_at"), "expires_at": floor.get("expires_at"), "verify": verdict},
              "narration": {"available": False, "detail": "Captions only"} if no_ml else self._narrate((prop.get("engine") or "rules"))}
        (self.dir / f"rehearsal-{time.strftime('%Y%m%d-%H%M%S')}.json").write_text(json.dumps(ev, ensure_ascii=False, indent=1))
        self.latest = ev
        return ev

    def _rejection(self, auth: dict, s, room: dict) -> dict:
        """Record a genuine No → refused Apply without changing a single approved room fact."""
        inbox = self.svc.inbox
        ack = inbox.submit(auth, "demo-no-" + secrets.token_hex(8), None, "Babylon A.1 is clear.",
                           via="rehearsal (typed first report; speaker rejects this reading)", room_hint=room["slot"], room_source="door")
        rid = ack["report_id"]
        it = self._wait(rid)
        rb = (it.get("speaker") or {}).get("readback") or {}
        if rb.get("kind") != "confirm" or (it.get("proposal") or {}).get("status") != "READY_TO_APPLY":
            raise DemoError(503, "the first rehearsal report has no confirmable proposal; rejection proof unavailable")
        before = self._room(s.uuid, room["slot"])
        state_before = json.dumps(s.state, sort_keys=True)
        inbox.answer(auth, rid, {"confirm": False, "readback": rb["text"]})
        try:
            inbox.apply(rid, s.op_rev, "demo-no-apply-" + secrets.token_hex(6))
        except InboxError as error:
            if error.status != 409:
                raise
            refused = {"status": error.status, "message": error.message}
        else:
            raise DemoError(500, "the rejected rehearsal report unexpectedly applied")
        after = self._room(s.uuid, room["slot"])
        if before != after or json.dumps(s.state, sort_keys=True) != state_before:
            raise DemoError(500, "the rejected rehearsal report changed approved facts")
        return {"report_id": rid, "proposal_id": (it.get("proposal") or {}).get("proposal_id"),
                "transcript": it.get("transcript"), "readback": rb["text"], "answer": "no", "state": "rejected",
                "apply_http": refused["status"], "apply_result": refused, "op_before": before["op_rev"], "op_after": after["op_rev"],
                "map_unchanged": True, "separate_report": True,
                "proof": "Recorded call to the same Inbox.apply gate used by the HTTP endpoint; InboxError status maps to HTTP 409."}

    def _photo(self, auth: dict, s, room: dict) -> dict:
        """Upload a real bundled plan photograph through the normal owned-report photo path.

        This is explicitly a plan photograph, not a door image or a claim of visual room recognition.
        The room is a recorded coordinator choice. Neither location nor reply changes approved facts.
        """
        from PIL import Image
        inbox = self.svc.inbox
        source = ROOT / "web/atlas/source/code-room-plan.jpg"
        with Image.open(source) as original:
            picture = original.convert("RGB")
            picture.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
            image = io.BytesIO()
            picture.save(image, "JPEG", quality=76, optimize=True)
        ack = inbox.submit(auth, "demo-photo-" + secrets.token_hex(8), None,
                           "I do not know which room I am in. I am sending a photograph of the floor plan.",
                           via="rehearsal (typed sample and bundled floor-plan photograph)")
        rid = ack["report_id"]
        self._wait(rid)
        before = self._room(s.uuid, room["slot"])
        stored = inbox.attach_photo(auth, rid, image.getvalue())
        located = inbox.locate(rid, room["slot"])
        reply = f"I received the plan photo. For this rehearsal, your assigned room is {room['name']}. Report what you see; the map has not changed."
        sent = inbox.message(rid, reply)
        receipt = inbox.mine(auth, rid)
        after = self._room(s.uuid, room["slot"])
        if before != after:
            raise DemoError(500, "the photo/location demonstration changed the approved room")
        photo_bytes = inbox.photo_bytes(rid)
        return {"report_id": rid, "url": f"/api/inbox/{rid}/photo", "status": "stored",
                "source_label": "Bundled KALLE floor-plan photograph — demonstration upload, not a door photo",
                "source_asset": "/atlas/source/code-room-plan.jpg", "source_kind": "floor_plan_photo",
                "sha256": hashlib.sha256(photo_bytes).hexdigest(), "stored_bytes": stored["bytes"], "stored": stored["stored"],
                "room": located["room"], "location_basis": "Recorded coordinator choice; not inferred from the photograph",
                "reply": reply, "reply_number": sent["n"], "receipt": receipt,
                "op_before": before["op_rev"], "op_after": after["op_rev"], "map_unchanged": True}

    def _wait(self, rid: str, timeout: float = 90, script: bool = False) -> dict:
        end = time.time() + timeout
        while time.time() < end:
            it = self.svc.inbox.items[rid]
            if script and (it.get("transcription") or {}).get("status") != "SCRIPT":   # wait for the labelled script transcript
                time.sleep(0.2); continue
            if it["status"] not in ("RECEIVED",) and (it.get("transcription") or {}).get("status") != "PENDING" and it.get("proposal") \
                    and (it.get("speaker") or {}).get("readback"):
                return it
            time.sleep(0.2)
        raise DemoError(504, "the rehearsal report was not analysed in time")

    def _room(self, u: str, slot: int) -> dict:
        z = self.svc.view(u)["zones"][slot]
        return {"inspection": z["inspection"], "door": z.get("door"), "smoke": z.get("smoke"), "op_rev": self.svc.sessions[u].op_rev}

    def _verify(self, payload: str | None, s) -> dict:
        """Run the phone's own verifier (web/receiver/floor.js) under node against this Mac's public key and the receiver's plan files."""
        if not payload:
            return {"ok": False, "detail": "no full-floor snapshot for this plan"}
        node = shutil.which("node") or next((p for p in ("/opt/homebrew/bin/node", "/usr/local/bin/node") if Path(p).is_file()), None)
        if not node:
            return {"ok": False, "detail": "node is not available on this Mac; signature not checked"}
        script = """
const F = require(process.argv[1]); const fs = require('fs'); const path = require('path');
const [payload, pubB64, manifestPath, web] = process.argv.slice(2, 6);
const b64 = (s) => Uint8Array.from(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
(async () => { try {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); const sha = process.argv[6];
  const r = await F.verify(payload, { pub: b64(pubB64), manifests: [{ sha, manifest }], fetchBytes: async (p) => new Uint8Array(fs.readFileSync(p.startsWith('profiles/') ? path.join(web, '..', 'operational_profiles', p.slice(9)) : path.join(web, p))) });
  const z = r.rec.manifest.zones.map((zz, i) => ({ name: zz.name, ...F.stateOf(r.f.states[i]) }));
  console.log(JSON.stringify({ ok: true, op_rev: r.f.op_rev, issued: r.f.issued, expires: r.f.expires, zones: z.filter((x) => x.insp !== 'NO_REPORT' || x.smoke || x.locked), digest: r.f.digest }));
} catch (e) { console.log(JSON.stringify({ ok: false, detail: String(e.message || e) })); } })();
"""
        try:
            out = subprocess.run([node, "-e", script, str(ROOT / "web/receiver/floor.js"), payload, self.signer.public_b64,
                                  str(ROOT / "manifests" / f"{s.manifest['site_id']}.json"), str(ROOT / "web"), s.sha], capture_output=True, text=True, timeout=30)
            res = json.loads(out.stdout.strip().splitlines()[-1])
        except (OSError, subprocess.SubprocessError, ValueError, IndexError) as e:
            return {"ok": False, "detail": f"verifier did not run: {e.__class__.__name__}"}
        res["by"] = "web/receiver/floor.js (the responder phone's verifier) run by node on this Mac"
        res["checked_at"] = time.strftime("%H:%M:%S")
        return res

    def _narrate(self, engine: str = "rules") -> dict:
        """Local English narration (Gradium Phonon on this Mac) when it is ready; captions alone carry the story otherwise."""
        out = {}
        if self.tts is None or getattr(self.tts, "state", "off") != "ready":
            return {"available": False, "detail": "local voice not ready — captions only"}
        import hashlib
        eng = {"qwen": "Qwen", "rules": "The rule checker"}.get(engine, engine)
        for key, text in NARRATION:
            text = text.replace("{engine}", eng)
            rid = "dispatch-" + hashlib.sha256(text.encode()).hexdigest()[:16]
            self.tts.enqueue(rid, text)
            out[key] = {"url": f"/api/tts/{rid}.wav", "text": text}
        return {"available": True, "lines": out, "engine": "Gradium Phonon (local)"}
