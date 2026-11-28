"""HTTP security headers shared by the console (:8091) and the receiver (:8445).

The only inline script on any page is the console's <script type="importmap">; its exact SHA-256 is computed from the
served file, so the CSP allows that one block and nothing else inline. 'wasm-unsafe-eval' is needed by ggwave.js (WASM).
"""
from __future__ import annotations

import base64
import hashlib
import re
from pathlib import Path

IMPORTMAP_RE = re.compile(rb'<script type="importmap">(.*?)</script>', re.S)


def inline_script_hashes(html: bytes) -> list[str]:
    return ["'sha256-" + base64.b64encode(hashlib.sha256(m.group(1)).digest()).decode() + "'" for m in IMPORTMAP_RE.finditer(html)]


def csp(html_path: Path | None = None) -> str:
    hashes = inline_script_hashes(html_path.read_bytes()) if html_path and html_path.is_file() else []
    return "; ".join([
        "default-src 'self'",
        "script-src " + " ".join(["'self'", "'wasm-unsafe-eval'", *hashes]),
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "media-src 'self' blob:",
        "connect-src 'self' data:",          # ggwave.js fetches its embedded WASM from a data: URL
        "worker-src 'self' blob:",
        "frame-src 'self'",
        "font-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
    ])


def headers(csp_value: str) -> dict:
    return {
        "Content-Security-Policy": csp_value,
        "X-Frame-Options": "SAMEORIGIN",
        "Referrer-Policy": "no-referrer",
        "Permissions-Policy": "camera=(self), microphone=(self), geolocation=()",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Opener-Policy": "same-origin",
    }


REQUIRED = ["Content-Security-Policy", "X-Frame-Options", "Referrer-Policy", "Permissions-Policy", "X-Content-Type-Options"]
