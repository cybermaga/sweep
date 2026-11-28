"""One outbound HTTP path for the whole app (replaces urllib.request.urlopen).

Rules: scheme must be http or https; plain http is only allowed to this Mac (loopback); no credentials in the URL; an
optional host allowlist (exact names or ".suffix" entries); redirects are never followed (3xx is an error); the response
size is capped. Status >= 300 raises urllib.error.HTTPError, so callers keep their existing error handling.
"""
from __future__ import annotations

import http.client
import io
import ipaddress
import json
import ssl
import urllib.error
from urllib.parse import urlsplit

LOOPBACK = {"127.0.0.1", "::1", "localhost"}


class UnsafeUrl(ValueError):
    pass


class Response:
    def __init__(self, status: int, headers, data: bytes):
        self.status, self.headers, self.data = status, headers, data

    def read(self, n: int = -1) -> bytes:
        return self.data if n is None or n < 0 else self.data[:n]

    def json(self):
        return json.loads(self.data.decode("utf-8"))

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def _host_ok(host: str, allowed) -> bool:
    host = host.lower().rstrip(".")
    for a in allowed:
        a = a.lower()
        if (a.startswith(".") and (host.endswith(a) and len(host) > len(a))) or host == a:
            return True
    return False


def check_url(url: str, allowed_hosts=None):
    u = urlsplit(url)
    if u.scheme not in ("http", "https"):
        raise UnsafeUrl(f"scheme {u.scheme!r} is not allowed")
    if not u.hostname or u.username or u.password:
        raise UnsafeUrl("URL needs a host and no credentials")
    host = u.hostname
    try:
        port = u.port or (443 if u.scheme == "https" else 80)
    except ValueError:
        raise UnsafeUrl("invalid port") from None
    if u.scheme == "http" and host not in LOOPBACK:
        raise UnsafeUrl("plain http is only allowed to this Mac")
    if allowed_hosts is not None and not _host_ok(host, allowed_hosts):
        raise UnsafeUrl(f"host {host} is not on the allowlist")
    if u.scheme == "https" and allowed_hosts is not None:
        try:                                                   # an allowlisted name must not be a literal private address
            ip = ipaddress.ip_address(host)
        except ValueError:
            ip = None
        if ip is not None and (ip.is_private or ip.is_loopback or ip.is_link_local):
            raise UnsafeUrl("private address for an external service")
    path = (u.path or "/") + (f"?{u.query}" if u.query else "")
    return u.scheme, host, port, path


def fetch(method: str, url: str, *, data: bytes | None = None, headers: dict | None = None, timeout: float = 10.0,
          allowed_hosts=None, context: ssl.SSLContext | None = None, max_bytes: int = 50_000_000) -> Response:
    scheme, host, port, path = check_url(url, allowed_hosts)
    if scheme == "https":
        conn = http.client.HTTPSConnection(host, port, timeout=timeout, context=context or ssl.create_default_context())
    else:
        conn = http.client.HTTPConnection(host, port, timeout=timeout)
    try:
        conn.request(method, path, body=data, headers=headers or {})
        r = conn.getresponse()
        body = r.read(max_bytes + 1)
        if len(body) > max_bytes:
            raise OSError("response too large")
        if r.status >= 300:                                    # includes redirects: never followed
            raise urllib.error.HTTPError(url, r.status, r.reason, r.headers, io.BytesIO(body))
        return Response(r.status, r.headers, body)
    finally:
        conn.close()
