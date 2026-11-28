"""▶ 60-second jury demo — prepared as a REAL rehearsal before the clock starts, then replayed on screen.

prepare() creates an isolated simulation incident (the drill builder), lets the bundled, labelled rehearsal voice go through the normal
field inbox (local Whisper → proposal), lets a second rehearsal participant send "Whole floor is clear." at the same time (refused by the
verifier), records the coordinator approval through the normal Apply path, signs the approved full floor, and checks that signature with
the SAME verifier code the responder phone runs (web/receiver/floor.js, executed by node). Everything the show displays comes from this
evidence record. Only sessions created here can be touched by demo actions; an operator's live incident is never a target.
"""
from __future__ import annotations

import json
import secrets
import shutil
import subprocess
import threading
import time
from pathlib import Path

from . import drill as DR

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
        # 3 · the Babylon door label supplies the room hint; the speaker holds, speaks the rehearsal clip, releases
        wav = DR.synth_wav(DR.PENDING, self.dir.parent / "drill")
        no_ml = getattr(svc, "transcribe_wav", None) is None                    # SWEEP_NO_ML=1 (e.g. ./start.sh without a local model)
        if no_ml:
            # No speech recognition here: the rehearsal clip (when this computer can synthesise it) is stored as usual, and the
            # rehearsal script is used as the transcript, labelled as such; the deterministic rule checker reads it.
            ack = inbox.submit_drill(auth, "demo-" + secrets.token_hex(8), wav, DR.PENDING, room_hint=bab["slot"], room_source="door")
        else:
            if not wav:
                raise DemoError(503, "the rehearsal voice clip is not available on this Mac")
            ack = inbox.submit(auth, "demo-" + secrets.token_hex(8), wav, None, via="rehearsal (synthesized sample voice)",
                               room_hint=bab["slot"], room_source="door")
        rid = ack["report_id"]
        it = self._wait(rid, script=no_ml and wav is not None)
        before = self._room(u, bab["slot"])
        prop = it.get("proposal") or {}
        if prop.get("status") != "READY_TO_APPLY":
            raise DemoError(503, f"the rehearsal report was not understood ({prop.get('issue') or it['status']})")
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
        row = next((x for x in prop["items"] if x["slot"] == bab["slot"]), prop["items"][0])
        op_before = s.op_rev
        counts_before = dict(svc.view(u)["counts"])
        applied = inbox.apply(rid, s.op_rev, "demo-ap-" + secrets.token_hex(5))          # the coordinator's approval (recorded rehearsal action)
        approved_at = time.time()
        after = self._room(u, bab["slot"])
        tr = self.transfer(u, s.op_rev)
        floor = tr.get("floor") or {}
        verdict = self._verify(floor.get("payload"), s)
        it = inbox.items[rid]
        ev = {"schema": "sweep.demo/2", "session_uuid": u, "venue": s.manifest.get("name"), "floor": (s.manifest.get("floors") or [{}])[0].get("name"),
              "prepared_t": time.time(), "prepared_at": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime()), "prepare_ms": round((time.time() - t0) * 1000),
              "label": "Recorded drill", "room": {"slot": bab["slot"], "name": bab["name"], "id": bab["id"]},
              "entrance": {"kind": "shared visitor entrance (one code at the door of the building)", "entry_id": entry["entry_id"],
                           "identity": alpha["callsign"], "role": alpha["role"], "token": "withheld"},
              "location": {"source": (it.get("room_hint") or {}).get("via"), "room": bab["name"]},
              "mode": ({"no_ml": True, "note": "SWEEP_NO_ML=1: no speech recognition on this computer — the transcript is the rehearsal script and the deterministic rule checker read it"}
                       if no_ml else {"no_ml": False, "note": "local Whisper transcribed the rehearsal clip"}),
              "voice": {"report_id": rid, "callsign": it["callsign"], "audio_url": f"/api/inbox/{rid}/audio" if wav else None,
                        "sample": "synthesized sample voice (macOS say), not a field recording" if wav else "no voice clip on this computer (captions only)",
                        "transcript": it.get("transcript"), "engine": (it.get("transcription") or {}).get("engine"), "model": (it.get("transcription") or {}).get("model"),
                        "status": (it.get("transcription") or {}).get("status"), "latency_s": (it.get("transcription") or {}).get("latency_s"), "received_at": it["received_at"]},
              "proposal": {"proposal_id": prop.get("proposal_id"), "engine": prop.get("engine"), "quote": row.get("quote"), "quotes": row.get("quotes") or [row.get("quote")],
                           "start_cp": row.get("start_cp"), "end_cp": row.get("end_cp"), "before": row.get("before"), "after": row.get("after"), "reason": row.get("reason"),
                           "verifier": "deterministic span + permitted-change check (READY_TO_APPLY)"},
              "readback": {"text": rb.get("text"), "kind": rb.get("kind"), **(answered or {"answer": None})},
              "blanket": {"callsign": blanket["callsign"], "text": blanket.get("transcript"), "status": (blanket.get("proposal") or {}).get("status"),
                          "issue": "A whole-floor “all clear” names no room, so nothing on the map changes.", "items": len((blanket.get("proposal") or {}).get("items") or []),
                          "received_after_alpha": True},
              "approval": {"by": "coordinator (recorded rehearsal action through the normal Apply path)", "op_before": op_before, "op_after": applied.get("applied_op_rev"),
                           "at": time.strftime("%H:%M:%S", time.localtime(approved_at))},
              "map": {"before": before, "after": after, "counts_before": counts_before, "counts_after": svc.view(u)["counts"]},
              "signed": {"kind": "full floor · signed v1", "payload": floor.get("payload"), "chars": len(floor.get("payload") or ""), "op_rev": tr.get("op_rev"),
                         "issued_at": floor.get("issued_at"), "expires_at": floor.get("expires_at"), "verify": verdict},
              "narration": self._narrate((prop.get("engine") or "rules"))}
        (self.dir / f"rehearsal-{time.strftime('%Y%m%d-%H%M%S')}.json").write_text(json.dumps(ev, ensure_ascii=False, indent=1))
        self.latest = ev
        return ev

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
