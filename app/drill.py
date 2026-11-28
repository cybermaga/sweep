"""'Open a drill': an isolated, clearly labelled rehearsal incident on the full KALLE floor with real committed sample events,
one pending field report (a synthesized-voice recording of the scripted phrase) and a useful first action.

Everything here goes through the normal operational paths (analyze → commit for the sample events, the field inbox for the pending
report) inside a session whose origin is 'simulation'. Live incidents are never touched; a new live incident starts unknown everywhere."""
from __future__ import annotations

import hashlib
import secrets
import shutil
import subprocess
import tempfile
from pathlib import Path

from .inbox import InboxError, wav_check

PRESET = "kalle-code-1og-full"
SAMPLES = [("Houston A.14 clear.", "Bravo"), ("Garden Main Entrance has smoke.", "Charlie"), ("A person is in Makers Space A.5.", "Delta")]
PENDING = "Babylon is clear. Correction, Babylon is locked. I could not enter."
PENDING_DISPLAY = "Babylon is clear — correction, Babylon is locked. I could not enter."


def synth_wav(text: str, cache: Path) -> bytes | None:
    """Load a validated synthetic WAV for the drill script, or render one with macOS speech."""
    cache.mkdir(parents=True, exist_ok=True)
    f = cache / (hashlib.sha256(text.encode()).hexdigest()[:16] + ".wav")
    bundled = Path(__file__).resolve().parents[1] / "fixtures" / "drill" / f.name
    for source in (f, bundled):
        if not source.is_file():
            continue
        try:
            cached = source.read_bytes()
            wav_check(cached)
        except (OSError, InboxError):
            continue
        return cached
    if not (shutil.which("say") and shutil.which("afconvert")):
        return None
    with tempfile.TemporaryDirectory(dir=cache) as td:
        aiff = Path(td) / "s.aiff"
        generated = Path(td) / "sample.wav"
        try:
            subprocess.run(["say", "-v", "Samantha", "-r", "165", "-o", str(aiff), text], check=True, capture_output=True, timeout=60)
        except subprocess.CalledProcessError:
            subprocess.run(["say", "-o", str(aiff), text], check=True, capture_output=True, timeout=60)
        subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@16000", "-c", "1", str(aiff), str(generated)], check=True, capture_output=True, timeout=60)
        data = generated.read_bytes()
        try:
            wav_check(data)
        except InboxError:
            return None  # say/afconvert can succeed with a zero-frame container.
        generated.replace(f)
        return data


def open_drill(svc, data_dir: Path) -> dict:
    s = svc.create_session({"preset": PRESET, "simulation": True})
    u = s["session_uuid"]
    for text, cs in SAMPLES:
        p = svc.analyze_report({"session_uuid": u, "request_id": "dr-" + secrets.token_hex(6), "source": "typed", "engine": "rules", "transcript": text,
                                "expected_op_rev": svc.sessions[u].op_rev, "callsign": f"{cs} drill sample"})
        if p.get("status") == "READY_TO_APPLY":
            svc.commit_report({"session_uuid": u, "proposal_id": p["proposal_id"], "expected_op_rev": svc.sessions[u].op_rev, "request_id": "dc-" + secrets.token_hex(6)})
    tok = svc.inbox.issue_token(u, "warden", "Alpha drill", 3600)
    auth = svc.inbox.auth(tok["token"])
    wav = None
    try:
        wav = synth_wav(PENDING, Path(data_dir) / "drill")
    except (OSError, subprocess.SubprocessError):
        wav = None
    ack = svc.inbox.submit_drill(auth, "drill-" + secrets.token_hex(6), wav, PENDING_DISPLAY)
    return {"session_uuid": u, "origin": "simulation", "pending_report": ack["report_id"], "samples": [t for t, _ in SAMPLES],
            "pending_phrase": PENDING_DISPLAY, "audio": "synthesized sample voice (macOS say), not a field recording" if wav else None,
            "first_action": "Review the pending report from Alpha about Babylon A.1 and decide whether to Apply it."}
