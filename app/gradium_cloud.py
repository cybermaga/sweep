"""Optional Gradium cloud TTS (POST {GRADIUM_BASE_URL}/speech/tts, x-api-key) with instant fallback to local Phonon 31M.

Source: docs.gradium.ai/api-reference/endpoint/tts-post (body: text, voice_id, output_format, only_audio).
Without GRADIUM_API_KEY nothing leaves the machine. Any error/timeout -> caller falls back to local Phonon.
"""
from __future__ import annotations

from . import safehttp

import json
import os
import time
import urllib.error  # noqa: F401  (HTTPError raised by safehttp)
import urllib.parse  # noqa: F401

DEFAULT_BASE = "https://api.gradium.ai/api"
DEFAULT_VOICE = "Bla6SbVMczYnOhfK"     # example voice id from the Gradium API reference
TIMEOUT_S = 4.0


class GradiumCloud:
    def __init__(self, env=None):
        env = env if env is not None else os.environ
        self.key = env.get("GRADIUM_API_KEY") or None
        self.base = (env.get("GRADIUM_BASE_URL") or DEFAULT_BASE).rstrip("/")
        self.voice = env.get("GRADIUM_VOICE_ID") or DEFAULT_VOICE
        self.last_error: str | None = None
        self.calls = self.fallbacks = 0

    @property
    def configured(self) -> bool:
        return bool(self.key)

    def status(self) -> dict:
        if not self.configured:
            return {"state": "off", "detail": "no GRADIUM_API_KEY · local Phonon 31M active (100% offline)"}
        return {"state": "ready" if not self.last_error else "degraded",
                "detail": f"{self.base}/speech/tts · voice {self.voice} · calls {self.calls} · fallbacks {self.fallbacks}"
                          + (f" · last error {self.last_error}" if self.last_error else "")}

    def synthesize(self, text: str) -> bytes | None:
        """WAV bytes from Gradium, or None (caller must fall back to local Phonon)."""
        if not self.configured:
            return None
        self.calls += 1
        body = json.dumps({"text": text, "voice_id": self.voice, "output_format": "wav", "only_audio": True}).encode()
        hdrs = {"x-api-key": self.key, "Content-Type": "application/json"}
        t0 = time.time()
        try:
            with safehttp.fetch("POST", f"{self.base}/speech/tts", data=body, headers=hdrs, timeout=TIMEOUT_S,
                                allowed_hosts=[urllib.parse.urlsplit(self.base).hostname or ""]) as r:
                data = r.read()
            if data[:4] != b"RIFF":
                raise ValueError("response is not WAV")
            self.last_error = None
            return data
        except Exception as e:  # noqa: BLE001 — offline, timeout, auth: always fall back
            self.fallbacks += 1
            self.last_error = f"{e.__class__.__name__} after {time.time() - t0:.1f} s"
            return None
