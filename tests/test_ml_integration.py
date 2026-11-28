"""Live local ML: Qwen on :8092, mlx-whisper, Phonon (HF_HUB_OFFLINE=1).

Includes the synthetic audio loopback: Phonon -> WAV -> real Whisper -> shared HTTP report path.
Skipped (with reason) only when llama-server is not running.
"""
import io
import json
import os
import subprocess
import sys
import time
import urllib.request
import uuid
import wave
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parent.parent
os.environ["HF_HUB_OFFLINE"] = "1"
pytestmark = pytest.mark.ml


def _qwen_up():
    try:
        with urllib.request.urlopen("http://127.0.0.1:8092/health", timeout=3) as r:
            return json.loads(r.read()).get("status") == "ok"
    except Exception:
        return False


@pytest.mark.skipif(not _qwen_up(), reason="llama-server :8092 not running")
def test_qwen_live_strict_json():
    from app import lexicon as L, pipeline as P, qwen as Q
    from app.manifest import load_preset
    m = load_preset("campus-12"); lex = L.Lexicon(m)
    st = {z["slot"]: {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for z in m["zones"]}
    t = "B2 east and west restrooms checked. Both empty."
    ph = P.segment(t)[0]
    out = Q.extract(t, ph, lex, st, [], [])
    assert set(out) - {"_meta"} == {"ops", "review"}          # _meta = optional logprob calibration
    for op in out["ops"]:
        assert set(op) == {"slot", "inspection", "door", "quote"} and 0 <= op["slot"] < 12


@pytest.mark.skipif(not _qwen_up(), reason="llama-server :8092 not running")
def test_qwen_paging_fits_64_zone_plan():
    from app import lexicon as L, qwen as Q
    from conftest import make_manifest
    from app.manifest import validate
    m = validate(make_manifest(64, floors=("A", "B")))
    lex = L.Lexicon(m)
    st = {z["slot"]: {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for z in m["zones"]}
    pages = Q.pages_for(lex, "Room 63 vault checked, empty.", [], st)
    assert sorted({s for p in pages for s in p}) == list(range(64))
    for p in pages:
        assert Q.count_tokens(Q._messages(lex, p, "Room 63 vault checked, empty.", [], st)) + Q.MAX_OUT <= Q.CTX


def test_synthetic_audio_loopback_http(tmp_path):
    pytest.importorskip("ptts", reason="local speech packages (requirements-speech.txt) not installed")
    pytest.importorskip("mlx_whisper", reason="local speech packages (requirements-speech.txt) not installed")
    """Phonon TTS -> 16 kHz WAV -> POST /api/transcribe (real Whisper) -> POST /api/reports (source mic)."""
    import ptts
    phrase = "B2 east and west restrooms checked. Both empty."
    tts = ptts.TTS("hf://gradium/phonon-31m-en", lang="en", quant="q8")
    p24 = tmp_path / "phrase.wav"
    tts.save(str(p24), phrase)
    with wave.open(str(p24)) as w:
        sr = w.getframerate(); x = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
    n = int(len(x) * 16000 / sr)
    x16 = np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
        w.writeframes((np.clip(x16, -1, 1) * 32767).astype(np.int16).tobytes())
    data_dir = ROOT / "run" / "qa" / f"loopback-{uuid.uuid4().hex[:6]}"
    env = {**os.environ, "SWEEP_DATA": str(data_dir), "SWEEP_CONSOLE_PORT": "18093", "PYTHONDONTWRITEBYTECODE": "1"}
    proc = subprocess.Popen([sys.executable, "-m", "app.server"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        base = "http://127.0.0.1:18093"
        for _ in range(120):
            try:
                with urllib.request.urlopen(base + "/api/health", timeout=2) as r:
                    h = json.loads(r.read())
                if h["Whisper"]["state"] == "ready":
                    break
            except Exception:
                pass
            time.sleep(1)
        req = urllib.request.Request(base + "/api/transcribe", data=buf.getvalue(), headers={"Content-Type": "audio/wav"})
        with urllib.request.urlopen(req, timeout=120) as r:
            tr = json.loads(r.read())
        assert tr["engine"] == "mlx_whisper" and "restroom" in tr["transcript"].lower()
        # Round 11: the default venue is Delta Campus; this restroom loopback runs on an explicit Campus 12 session
        req = urllib.request.Request(base + "/api/sessions", data=json.dumps({"preset": "campus-12"}).encode(), headers={"Content-Type": "application/json"})
        st = json.loads(urllib.request.urlopen(req).read())
        body = json.dumps({"session_uuid": st["session_uuid"], "report_id": str(uuid.uuid4()), "source": "mic",
                           "engine": "rules", "transcript": tr["transcript"]}).encode()
        req = urllib.request.Request(base + "/api/reports", data=body, headers={"Content-Type": "application/json"})
        res = json.loads(urllib.request.urlopen(req, timeout=60).read())
        assert res["outcome"] == "ACCEPTED" and res["no_report"] == 10
        (ROOT / "artifacts").mkdir(exist_ok=True)
        (ROOT / "artifacts" / "loopback.json").write_text(json.dumps(
            {"label": "synthetic audio loopback (Phonon TTS -> Whisper -> HTTP report path); not a live microphone",
             "phrase": phrase, "whisper_transcript": tr["transcript"], "whisper_latency_s": tr.get("latency_s"),
             "outcome": res["outcome"], "no_report": res["no_report"], "summary_text": res["summary_text"]}, indent=2))
    finally:
        proc.terminate(); proc.wait(10)
        import shutil; shutil.rmtree(data_dir, ignore_errors=True)


@pytest.mark.skipif(not _qwen_up(), reason="llama-server :8092 not running")
@pytest.mark.parametrize("preset,text,keep,revoked,nr", [
    ("campus-12", "B2 east and west restrooms checked. Both empty… Correction: east only. West was locked.", 6, 7, 10),
    ("a320-mro-12", "Left and right engine cowlings checked. Both clear… Correction: left only. Right cowling was locked.", 6, 7, 10),
    ("power-block-26", "East and west transformer bays checked. Both clear… Correction: east only. West transformer was locked.", 14, 15, 24),
])
def test_qwen_full_radio_exchange_all_tabs(preset, text, keep, revoked, nr):
    from app import qwen as Q
    from app.service import Service
    from eval.run_eval import MemStore
    s = Service(MemStore(), qwen_extract=Q.extract)
    u = s.create_session({"preset": preset})["session_uuid"]
    r = s.submit_report({"session_uuid": u, "report_id": str(uuid.uuid4()), "source": "demo", "engine": "qwen", "transcript": text})
    st = s.sessions[u].state
    assert r["outcome"] == "ACCEPTED" and len(r["frames"]) == 2 and r["no_report"] == nr
    assert st[keep]["inspection_status"] == "REPORTED_CLEAR"
    assert st[revoked] == {"inspection_status": "UNCONFIRMED", "door_access": "LOCKED"}
    assert any(c["reason"] == "REVOKED_LOCKED" and c["slot"] == revoked for c in r["frames"][1]["changes"])
