"""Create a local, static, full-floor optical receiver for an explicitly selected incident."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import sys
import tempfile
from uuid import UUID

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app import manifest, operational_profiles

SITE = "kalle-code-1og-full"
DEMO_PUBLIC = "nYIWycTDMlWakXb1xi1Fw9bCU6Bw5thTi1-VCecDKck"
TEMPLATE = ROOT / "web/public-receiver"


def public_key(value):
    try:
        raw = base64.b64decode(value + "=", altchars=b"-_", validate=True)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("Expected the Mac’s public_key_b64 (43 characters).") from exc
    if (len(raw) != 32 or base64.urlsafe_b64encode(raw).decode().rstrip("=") != value
            or value == DEMO_PUBLIC or not any(raw)):
        raise argparse.ArgumentTypeError("Provide the actual Mac signer's public_key_b64, excluding demo keys.")
    return value


def generate(output, pin, incident, modules):
    public_key(pin)
    identifier = str(UUID(str(incident)))
    plan = manifest.load_preset(SITE)
    sha, _ = manifest.fingerprint(plan)
    assets = {
        "index.html": TEMPLATE / "index.html",
        "receiver.js": TEMPLATE / "receiver.js", "receiver.css": TEMPLATE / "receiver.css",
        "floor.js": ROOT / "web/receiver/floor.js",
        "core.js": ROOT / "web/js/sweep-core.js",
        "jsQR.js": modules / "jsqr/dist/jsQR.js", "jsQR-LICENSE.txt": TEMPLATE / "jsQR-LICENSE.txt",
        "plan.json": ROOT / "manifests" / f"{SITE}.json",
        f"profiles/{SITE}.json": ROOT / "operational_profiles" / f"{SITE}.json",
        "profiles/policy.json": ROOT / "operational_profiles/policy.json",
    }
    config = {"public_key_b64": pin, "incident": identifier, "manifest_sha256": sha, "site_id": SITE}
    body = {path: source.read_bytes() for path, source in assets.items()}
    if hashlib.sha256(body["jsQR.js"]).hexdigest() != "bc40c8a15196236b2314db0856f72ca0b49980cd5413b8c852a7349f5fee0859":
        raise ValueError("The installed optical decoder differs from the pinned jsQR 1.4.0 release")
    if hashlib.sha256(body["profiles/policy.json"]).hexdigest() != operational_profiles.POLICY_SHA256:
        raise ValueError("Exported policy bytes differ from the coordinator’s signing policy")
    body["release.json"] = json.dumps(config, sort_keys=True).encode()
    if json.loads(body[f"profiles/{SITE}.json"])["manifest_sha256"] != sha:
        raise ValueError("Operational profile and floor plan do not match")
    token = hashlib.sha256((TEMPLATE / "worker.js").read_bytes()
                           + b"".join(hashlib.sha256(body[k]).digest() for k in sorted(body))).hexdigest()[:24]
    body["receiver.js"] = body["receiver.js"].replace(b"__RELEASE_ID__",token.encode())
    digests = {k: hashlib.sha256(data).hexdigest() for k, data in body.items()}
    worker = (TEMPLATE / "worker.js").read_text().replace("__RELEASE_ID__",token)
    body["sw.js"] = worker.replace("/* RELEASE_FILES */ null", json.dumps(digests,sort_keys=True)).encode()
    output = Path(output).expanduser().absolute()
    if output.exists() or output.is_symlink():
        raise ValueError("Choose a new output directory to keep earlier releases intact")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        staging = Path(tmp) / "release"
        for name, data in body.items():
            target = staging / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        staging.rename(output)
    return token


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--public-key-b64", type=public_key, required=True, help="Public value from the trusted Mac coordinator.")
    parser.add_argument("--incident", type=UUID, required=True)
    parser.add_argument("--node-modules", type=Path, default=ROOT / "node_modules", help="Directory containing installed jsqr 1.4.0.")
    options = parser.parse_args()
    try:
        version = generate(options.out, options.public_key_b64, options.incident, options.node_modules)
    except (ValueError, OSError) as exc:
        parser.exit(1, f"Export: {exc}\n")
    print(f"Local export {version} at {options.out}. Contains the KALLE rehearsal plan, public verifier and incident identifier. Review site permission before publishing.")

if __name__ == "__main__":
    main()
