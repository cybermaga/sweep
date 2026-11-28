"""Local speech: Gradium Phonon 31M TTS (async queue) and mlx-whisper STT. Offline only."""
from __future__ import annotations

import io
import json
import re
from http.client import HTTPConnection, HTTPException
import os
import queue
import threading
import time
import wave
from pathlib import Path

import numpy as np

os.environ.setdefault("HF_HUB_OFFLINE", "1")

WHISPER_REPO = "mlx-community/whisper-large-v3-turbo"
PHONON_REPO = "hf://gradium/phonon-31m-en"


def wav_info(path_or_bytes) -> dict:
    f = io.BytesIO(path_or_bytes) if isinstance(path_or_bytes, (bytes, bytearray)) else open(path_or_bytes, "rb")
    with f, wave.open(f) as w:
        sr, ch, sw, n = w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()
        x = np.frombuffer(w.readframes(n), dtype=np.int16).astype(np.float32) / 32768.0 if sw == 2 else None
    rms = float(np.sqrt(np.mean(x ** 2))) if x is not None and len(x) else 0.0
    return {"sample_rate": sr, "channels": ch, "sample_width": sw, "frames": n,
            "duration_s": round(n / sr, 3) if sr else 0.0, "rms": rms}


# v5.1 Gate 3: incident read-back is local-only by default (no Gradium API call even when GRADIUM_API_KEY is set)
LOCAL_ONLY_INCIDENT = os.environ.get("SWEEP_LOCAL_ONLY_INCIDENT", "1") != "0"


class TTSWorker:
    def __init__(self, out_dir: Path, local_only: bool | None = None):
        self.local_only = LOCAL_ONLY_INCIDENT if local_only is None else local_only
        self.cloud_calls = 0
        self.out_dir = out_dir
        out_dir.mkdir(parents=True, exist_ok=True)
        self.status: dict[str, tuple[str, str]] = {}   # report_id -> (state, detail)
        self.state, self.detail = "loading", "loading Phonon 31M"
        from .gradium_cloud import GradiumCloud
        self.cloud = GradiumCloud()
        self._q: queue.Queue = queue.Queue()
        threading.Thread(target=self._run, name="phonon", daemon=True).start()

    def _run(self):
        try:
            import ptts
            self.tts = ptts.TTS(PHONON_REPO, lang="en", quant="q8")
            warm = self.out_dir / "_warmup.wav"
            self.tts.save(str(warm), "Sweep is ready.")
            info = wav_info(str(warm))
            if info["duration_s"] <= 0.2 or info["rms"] <= 1e-4:
                raise RuntimeError("warm-up WAV is silent")
            self.state, self.detail = "ready", f"Phonon 31M q8, {info['sample_rate']} Hz"
        except Exception as e:  # noqa: BLE001
            self.state, self.detail = "error", f"{e.__class__.__name__}: {e}"[:200]
            return
        while True:
            rid, text = self._q.get()
            path = self.out_dir / f"{rid}.wav"
            try:
                tmp = path.with_suffix(".tmp.wav")
                cloud = None
                if not self.local_only and self.cloud.configured:                      # connected mode only: Gradium API, else local
                    self.cloud_calls += 1
                    cloud = self.cloud.synthesize(text)
                if cloud:
                    tmp.write_bytes(cloud)
                else:
                    self.tts.save(str(tmp), text)
                info = wav_info(str(tmp))
                if info["duration_s"] <= 0.2 or info["rms"] <= 1e-4:
                    raise RuntimeError("synthesized WAV is silent")
                tmp.replace(path)
                self.status[rid] = ("ready", f"{info['duration_s']} s")
            except Exception as e:  # noqa: BLE001
                self.status[rid] = ("error", f"{e.__class__.__name__}: {e}"[:200])

    def enqueue(self, rid: str, text: str):
        if rid in self.status:
            return
        if self.state == "error":
            self.status[rid] = ("error", self.detail)
            return
        self.status[rid] = ("pending", "synthesizing")
        self._q.put((rid, text))

    def lookup(self, rid: str):
        st = self.status.get(rid)
        if st is None:
            return None
        return st[0], st[1], self.out_dir / f"{rid}.wav"


class RehearsalWhisper:
    """Use the existing recognizer on this Mac for an explicitly shared rehearsal."""
    detail = "Existing Whisper service on this Mac (:8091/api/transcribe)"

    def _request(self, path, wav=None):
        conn = HTTPConnection("127.0.0.1", 8091, timeout=80 if wav is not None else 3)
        try:
            if wav is None:
                conn.request("GET", path)
            else:
                conn.request("POST", path, body=wav, headers={"Content-Type": "audio/wav"})
            response = conn.getresponse()
            if response.status != 200:
                raise RuntimeError(f"Local Whisper returned HTTP {response.status}")
            return json.load(response)
        except (OSError, HTTPException, ValueError) as exc:
            raise RuntimeError("Could not reach the local rehearsal recognizer") from exc
        finally:
            conn.close()

    @property
    def state(self):
        try:
            return self._request("/api/health")["Whisper"]["state"]
        except (RuntimeError, KeyError):
            return "error"

    def transcribe_wav(self, data, prompt=None, language="en"):   # the shared recognizer applies its own defaults
        return self._request("/api/transcribe", data)


# Phone microphones in a loud hall arrive quiet (rms ~0.015-0.025). Raise quiet speech towards rms 0.10 with a peak limit;
# never touch true silence (handled before) or already loud input.
TARGET_RMS, MAX_GAIN = 0.10, 12.0


def normalize_quiet(x: "np.ndarray", rms: float) -> tuple["np.ndarray", float]:
    if not (0.003 <= rms < 0.08):
        return x, 1.0
    peak = float(np.max(np.abs(x))) or 1e-6
    gain = min(TARGET_RMS / rms, MAX_GAIN, 0.98 / peak * 3.0)     # allow the loudest peaks to be limited, not the whole signal
    if gain <= 1.0:
        return x, 1.0
    return np.clip(x * gain, -0.98, 0.98).astype(np.float32), gain


# Phrases Whisper produces from noise or near-silence (subtitle-style endings). Dropped only for quiet input or when the
# decoder itself marks the segment as probably no speech; a loud, clear "thank you" is kept.
_HALLUCINATIONS = re.compile(r"^(thank you( (so|very) much)?( for watching)?|thanks( for watching)?|bye|you|subtitles by .*|"
                             r"спасибо( за просмотр)?|продолжение следует)[.!… ]*$", re.I)


def suspect_hallucination(text: str, rms: float, prompt: str | None, segments: list) -> str | None:
    t = text.strip()
    if not t:
        return None
    first = re.split(r"(?<=[.!?])\s+", t)[0]
    if _HALLUCINATIONS.match(t) and rms < 0.08:
        return "typical no-speech phrase from quiet audio"
    if _HALLUCINATIONS.match(first) and rms < 0.05 and segments and all(sg.get("no_speech_prob", 0) > 0.3 or sg.get("avg_logprob", 0) < -0.9 for sg in segments):
        return "starts with a no-speech phrase and the decoder is unsure"
    if prompt:
        words = [w.strip(".") for w in re.findall(r"[\w.]+", t.lower())]
        pw = {w.strip(".") for w in re.findall(r"[\w.]+", prompt.lower())}
        if len(words) >= 4 and sum(w in pw for w in words) / len(words) > 0.9 and not re.search(r"\b(clear|locked|smoke|person|empty|чисто|заперт|дым|человек)", t, re.I):
            return "echo of the room-name prompt without a reported condition"
    return None


class WhisperWorker:
    def __init__(self):
        self.state, self.detail = "loading", "loading whisper-large-v3-turbo"
        self.lock = threading.Lock()
        threading.Thread(target=self._warm, name="whisper-warm", daemon=True).start()

    def _warm(self):
        try:
            import mlx_whisper  # noqa: F401
            from huggingface_hub import snapshot_download
            self.path = snapshot_download(WHISPER_REPO, local_files_only=True)
            with self.lock:
                import mlx_whisper as mw
                mw.transcribe(np.zeros(16000, dtype=np.float32), path_or_hf_repo=self.path,
                              language="en", temperature=0.0)
            self.state, self.detail = "ready", "whisper-large-v3-turbo (local cache)"
        except Exception as e:  # noqa: BLE001
            self.state, self.detail = "error", f"{e.__class__.__name__}: {e}"[:200]

    def transcribe_wav(self, data: bytes, prompt: str | None = None, language: str | None = "en") -> dict:
        if self.state != "ready":
            raise RuntimeError(f"Whisper {self.state}: {self.detail}")
        try:
            with wave.open(io.BytesIO(data)) as w:
                sr, ch, sw, n = w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()
                pcm = w.readframes(n)
        except (wave.Error, EOFError) as e:
            raise ValueError(f"not a valid WAV: {e}") from None
        if (sr, ch, sw) != (16000, 1, 2):
            raise ValueError(f"expected mono PCM16 16 kHz, got {ch} ch / {sw * 8} bit / {sr} Hz")
        if n == 0 or n / sr > 45.0:
            raise ValueError("audio must be 0..45 s")
        x = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
        rms = float(np.sqrt(np.mean(x ** 2)))
        if rms < 0.002:
            return {"transcript": "", "engine": "mlx_whisper", "silence": True, "rms": rms}
        x, gain = normalize_quiet(x, rms)
        t0 = time.time()
        kw = {"language": language, "temperature": 0.0, "condition_on_previous_text": False, "no_speech_threshold": 0.6}
        if prompt:
            kw["initial_prompt"] = prompt
        with self.lock:
            import mlx_whisper as mw
            r = mw.transcribe(x, path_or_hf_repo=self.path, **kw)
        text = r["text"].strip()
        why = suspect_hallucination(text, rms, prompt, r.get("segments") or [])
        return {"transcript": "" if why else text, "engine": "mlx_whisper", "silence": False, "rms": rms, "gain": round(gain, 2),
                "language": r.get("language") or language, "dropped": {"text": text[:200], "reason": why} if why else None,
                "latency_s": round(time.time() - t0, 2)}
