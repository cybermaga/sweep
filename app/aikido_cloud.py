"""Aikido Security evidence for this build: a stored scan receipt, an exported Aikido PDF report, or (outside incidents) the
Aikido public REST API.

API facts used (apidocs.aikido.dev, read 28 Nov 2026):
  token   POST https://app.aikido.dev/api/oauth/token  · HTTP Basic client_id:client_secret · grant_type=client_credentials
          → {access_token, expires_in, token_type}
  repos   GET  /api/public/v1/repositories/code?filter_name=…        → [{id, name, provider, last_scanned_at, …}]
  issues  GET  /api/public/v1/issues/export?format=json&filter_status=open&filter_code_repo_id=…
          → [{id, severity, status, type, rule, affected_file, start_line, code_repo_name, …}]

Status is never invented: "verified" needs a receipt written from a real API response; "report" needs a PDF that carries
Aikido's name; otherwise the state is "pending". While SWEEP_LOCAL_ONLY_INCIDENT is on, every network call raises
EgressBlocked unless the caller passes allow_egress=True explicitly (an operator action outside an incident), and an active
incident always blocks.
"""
from __future__ import annotations

import base64
import datetime as dt
import hashlib
import json
import os
import subprocess
import urllib.parse
import urllib.error  # noqa: F401  (HTTPError raised by safehttp)
import urllib.parse  # noqa: F401
from pathlib import Path

from .floorplan import EgressBlocked
from . import safehttp

ROOT = Path(__file__).resolve().parent.parent
TOKEN_URL = "https://app.aikido.dev/api/oauth/token"
API_BASE = "https://app.aikido.dev/api/public/v1"
SEVERITIES = ("critical", "high", "medium", "low")
TIMEOUT_S = 20.0


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def repo_commit(repo: Path | None = None) -> str | None:
    repo = repo or Path(os.environ.get("SWEEP_REPO_DIR") or ROOT)
    try:
        out = subprocess.run(["git", "-C", str(repo), "rev-parse", "HEAD"], capture_output=True, text=True, timeout=3)
        return out.stdout.strip() if out.returncode == 0 and len(out.stdout.strip()) == 40 else None
    except (OSError, subprocess.SubprocessError):
        return None


def _trusted_file(p: Path, roots: list[Path], suffix: str, limit: int) -> Path | None:
    """p must be a plain name (no '..'), not a symlink, a regular file with the expected suffix and size, and resolve inside
    one of the independently given trusted directories."""
    try:
        if ".." in p.parts or p.is_symlink() or p.suffix.lower() != suffix:
            return None
        rp = p.resolve(strict=True)
        if not any(rp.is_relative_to(r.resolve()) for r in roots if r.is_dir()):
            return None
        if not rp.is_file() or rp.stat().st_size > limit:
            return None
        return rp
    except (OSError, RuntimeError, ValueError):
        return None


def find_report(evidence_dir: Path, downloads: Path | None = None) -> dict | None:
    """The newest Aikido PDF: evidence/aikido-report.pdf first, else ~/Downloads/*aikido*.pdf. Must be a PDF that names Aikido."""
    roots = [evidence_dir] + ([downloads] if downloads else [])
    cands = [evidence_dir / "aikido-report.pdf"]
    if downloads and downloads.is_dir():
        cands += sorted((downloads / q.name for q in downloads.iterdir() if q.name.lower().endswith(".pdf") and "aikido" in q.name.lower()),
                        key=lambda q: q.stat().st_mtime if q.exists() else 0, reverse=True)
    for p in cands:
        rp = _trusted_file(p, roots, ".pdf", 50_000_000)
        if rp is None:
            continue
        try:
            data = rp.read_bytes()
        except OSError:
            continue
        if not data.startswith(b"%PDF-"):
            continue
        return {"path": str(rp), "file": rp.name, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data),
                "modified_utc": dt.datetime.fromtimestamp(rp.stat().st_mtime, dt.timezone.utc).isoformat(timespec="seconds"),
                "names_aikido": b"aikido" in data.lower()}
    return None


def summarize(issues: list[dict]) -> dict:
    counts = {s: 0 for s in SEVERITIES}
    for it in issues:
        sev = str(it.get("severity", "")).lower()
        if sev in counts:
            counts[sev] += 1
    return {"open_issues": sum(counts.values()), "by_severity": counts,
            "issues": [{k: it.get(k) for k in ("id", "severity", "type", "rule", "affected_file", "start_line", "code_repo_name")}
                       for it in issues][:200]}


class AikidoCloud:
    def __init__(self, env=None, evidence_dir: Path | None = None, downloads: Path | None = None):
        env = env if env is not None else os.environ
        self.client_id = env.get("AIKIDO_CLIENT_ID") or None
        self.client_secret = env.get("AIKIDO_CLIENT_SECRET") or None
        self.repo_name = env.get("AIKIDO_REPO_NAME") or "sweep"
        self.local_only = env.get("SWEEP_LOCAL_ONLY_INCIDENT", "1") != "0"
        self.evidence = Path(evidence_dir or (ROOT / "evidence"))
        self.downloads = downloads if downloads is not None else Path.home() / "Downloads"
        self.calls = 0
        self.incident_cloud_calls = 0
        self.last_error: str | None = None

    @property
    def configured(self) -> bool:
        return bool(self.client_id and self.client_secret)

    # ---------- stored evidence ----------
    def scan_receipt(self) -> dict | None:
        """artifacts/aikido-scan.json: Aikido's grouped scan results (before/after remediation) for one repository."""
        f = _trusted_file(ROOT / "artifacts" / "aikido-scan.json", [ROOT / "artifacts"], ".json", 5_000_000)
        try:
            if f is None:
                return None
            r = json.loads(f.read_text())
        except (OSError, ValueError):
            return None
        scans = r.get("scans") if isinstance(r, dict) else None
        if r.get("provider") != "Aikido Security" or not isinstance(r.get("repo_id"), int) or not isinstance(scans, list) or not scans:
            return None
        for sc in scans:
            if sc.get("phase") not in ("before_remediation", "after_remediation") or not isinstance(sc.get("groups"), list):
                return None
            if sc.get("grouped_issues_count") != len(sc["groups"]):
                return None
        return r

    def receipt(self) -> dict | None:
        p = _trusted_file(self.evidence / "aikido-scan.json", [self.evidence], ".json", 5_000_000)
        try:
            if p is None:
                return None
            r = json.loads(p.read_text())
        except (OSError, ValueError):
            return None
        need = ("source", "fetched_at", "repo", "open_issues", "by_severity", "response_sha256")
        if not isinstance(r, dict) or any(k not in r for k in need) or r.get("source") != "aikido-public-api":
            return None
        if sum(r["by_severity"].get(s, 0) for s in SEVERITIES) != r["open_issues"]:
            return None
        return r

    def status(self) -> dict:
        sr = self.scan_receipt()
        if sr:
            scans = sorted(sr["scans"], key=lambda x: x.get("scanned_at_unix", 0))
            last, first = scans[-1], scans[0]
            findings = lambda sc: sum(int(g.get("sub_issues", 0)) for g in sc["groups"])
            rem = sr.get("remediation") or {}
            if last["phase"] == "after_remediation":
                cats = set(last.get("categories") or [])
                return {"state": "verified", "open_issues": last["grouped_issues_count"], "repo": sr.get("repository"), "repo_id": sr["repo_id"],
                        "sast_and_dependencies": {"sast", "open_source"} <= cats, "scanned_sha": last.get("commit"), "scanned_at_unix": last.get("scanned_at_unix"),
                        "commit": last.get("commit"), "before": {"groups": first["grouped_issues_count"], "findings": findings(first)},
                        "categories": last.get("category_open_groups"), "not_rescanned": last.get("not_rescanned"),
                        "detail": f"Aikido scan of {sr.get('repository')} @ {str(last.get('commit') or '?')[:7]}: {last['grouped_issues_count']} open issue groups"
                                  + (" (" + ", ".join(f"{k} {v}" for k, v in (last.get("category_open_groups") or {}).items()) + ")" if last.get("category_open_groups") else "")
                                  + "".join(f"; {k}: {v.get('open_cards')} older cards not re-evaluated by this scan" for k, v in (last.get("not_rescanned") or {}).items())
                                  + f"; first scan {first['grouped_issues_count']} groups / {findings(first)} findings"}
            return {"state": "remediated" if rem.get("commit") else "scanned", "open_issues": last["grouped_issues_count"], "repo": sr.get("repository"),
                    "repo_id": sr["repo_id"], "commit": rem.get("commit"), "before": {"groups": first["grouped_issues_count"], "findings": findings(first)},
                    "detail": f"Aikido scan of {sr.get('repository')}: {first['grouped_issues_count']} groups / {findings(first)} findings"
                              + (f"; fixes in commit {rem['commit'][:10]}, awaiting Aikido re-scan" if rem.get("commit") else "")}
        r = self.receipt()
        if r:
            sev = r["by_severity"]
            return {"state": "verified", "open_issues": r["open_issues"], "by_severity": sev, "repo": r["repo"].get("name"),
                    "commit": r.get("commit"), "fetched_at": r["fetched_at"],
                    "detail": f"Aikido scan of {r['repo'].get('name')} · {r['open_issues']} open issues "
                              f"({sev['critical']} critical, {sev['high']} high, {sev['medium']} medium, {sev['low']} low) · fetched {r['fetched_at']}"}
        pdf = find_report(self.evidence, self.downloads)
        if pdf and pdf["names_aikido"]:
            return {"state": "report", "report": {k: pdf[k] for k in ("file", "sha256", "bytes", "modified_utc")},
                    "detail": f"Aikido PDF report on file · {pdf['file']} · sha256 {pdf['sha256'][:12]} · counts are in the report (not parsed here)"}
        return {"state": "pending", "detail": "no Aikido report or API receipt on this Mac yet"
                + (" · API credentials present" if self.configured else " · no AIKIDO_CLIENT_ID")}

    # ---------- API (outside incidents only) ----------
    def _gate(self, incident_active: bool, allow_egress: bool) -> None:
        if incident_active:
            raise EgressBlocked("an incident is active: Aikido calls are blocked until it is closed")
        if self.local_only and not allow_egress:
            raise EgressBlocked("SWEEP_LOCAL_ONLY_INCIDENT is on: confirm connected egress (allow_egress) to call Aikido")
        if not self.configured:
            raise EgressBlocked("AIKIDO_CLIENT_ID / AIKIDO_CLIENT_SECRET are not set")

    def _open(self, method: str, url: str, data: bytes | None = None, headers: dict | None = None) -> bytes:
        self.calls += 1
        host = urllib.parse.urlsplit(url).hostname or ""
        allowed = None if host in safehttp.LOOPBACK else ["app.aikido.dev", ".aikido.dev"]
        with safehttp.fetch(method, url, data=data, headers=headers, timeout=TIMEOUT_S, allowed_hosts=allowed, max_bytes=20_000_000) as r:
            return r.read()

    def token(self) -> str:
        basic = base64.b64encode(f"{self.client_id}:{self.client_secret}".encode()).decode()
        tok = json.loads(self._open("POST", TOKEN_URL, json.dumps({"grant_type": "client_credentials"}).encode(),
                                    {"Authorization": f"Basic {basic}", "Content-Type": "application/json", "Accept": "application/json"})).get("access_token")
        if not tok:
            raise RuntimeError("Aikido returned no access_token")
        return tok

    def _get(self, tok: str, path: str, **q) -> bytes:
        url = f"{API_BASE}{path}?{urllib.parse.urlencode(q)}"
        return self._open("GET", url, headers={"Authorization": f"Bearer {tok}", "Accept": "application/json"})

    def fetch(self, *, incident_active: bool, allow_egress: bool = False) -> dict:
        """Find the repository, export its open issues, write evidence/aikido-scan.json. Returns the receipt."""
        self._gate(incident_active, allow_egress)
        try:
            tok = self.token()
            repos = json.loads(self._get(tok, "/repositories/code", filter_name=self.repo_name, per_page=50))
            repo = next((r for r in repos if str(r.get("name", "")).split("/")[-1] == self.repo_name), None)
            if repo is None:
                raise RuntimeError(f"repository {self.repo_name!r} is not connected in Aikido")
            raw = self._get(tok, "/issues/export", format="json", filter_status="open", filter_code_repo_id=repo["id"])
            issues = json.loads(raw)
            if not isinstance(issues, list):
                raise RuntimeError("unexpected issues export format")
        except Exception as e:  # noqa: BLE001
            self.last_error = f"{e.__class__.__name__}: {str(e)[:120]}"
            raise
        rec = {"source": "aikido-public-api", "fetched_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
               "repo": {"id": repo.get("id"), "name": repo.get("name"), "provider": repo.get("provider"),
                        "last_scanned_at": repo.get("last_scanned_at")},
               "commit": repo_commit(), "response_sha256": hashlib.sha256(raw).hexdigest(), **summarize(issues)}
        pdf = find_report(self.evidence, self.downloads)
        if pdf:
            rec["pdf"] = {k: pdf[k] for k in ("file", "sha256", "bytes", "modified_utc", "names_aikido")}
        self.evidence.mkdir(parents=True, exist_ok=True)
        (self.evidence / "aikido-scan.json").write_text(json.dumps(rec, indent=2))
        self.last_error = None
        return rec
