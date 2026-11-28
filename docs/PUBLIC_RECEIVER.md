# Prepare an iPhone without a profile

The optional static receiver accepts SWEEP's signed 39-room KALLE full-floor QR. Initial setup requires a reachable trusted HTTPS address. A fresh phone can also prepare over a working local network if the operator has already provided trusted HTTPS and local DNS. The phone can then close and reopen the same address offline. The field-radio PTT, compact 16-sector QR, acoustic transfer and responder returns remain separate LAN receiver features.

## Create a local release

On the trusted coordinator Mac, open the intended 39-room **KALLE full-floor** incident. Use the UUID from the console and the public signing key from the same local coordinator. For the isolated console substitute its current HTTP port below.

```sh
cd /path/to/SWEEP_Console
read -r "SWEEP_INCIDENT?KALLE incident UUID: "
SWEEP_PUBLIC_KEY=$(curl -fsSG http://127.0.0.1:18892/api/venue-key --data-urlencode "session_uuid=$SWEEP_INCIDENT" | python3 -c 'import json,sys; info=json.load(sys.stdin); assert info["site_id"]=="kalle-code-1og-full"; print(info["public_key_b64"])')
python3 tools/export_public_receiver.py --incident "$SWEEP_INCIDENT" --public-key-b64 "$SWEEP_PUBLIC_KEY" --out "$PWD/out/optical-$SWEEP_INCIDENT"
```

The command is written for the Mac’s zsh. A release is pinned to one trusted public key, incident UUID, and KALLE full-floor manifest. Existing output directories are protected. The exporter includes the release scripts, optical decoder and license, a schematic and room names, the exact operational-profile and policy bytes, incident UUID and public verification key. It excludes snapshots, voices, callsigns, tokens, private keys, original plan photos and server configuration. A different incident or key requires a new release/entry QR.

## Host and test

- Creating this directory does not publish it. Before making a copy publicly readable, confirm that the KALLE rehearsal schematic, operational profile and incident identifier may be published. A verified, dedicated HTTPS origin under venue control is preferable. If a GitHub Pages project subpath is expressly chosen, use an approved account/origin with no untrusted same-origin content.
- Serve the release directory unchanged at a stable trailing-slash URL like `https://receiver.example/drills/november/`. Preserve its relative directories, JavaScript MIME types and service-worker scope. Use this URL as the setup QR. The release itself pins the expected verification key. Never derive trust from a signing key supplied by a data QR.
- On the physical iPhone, use a normal Safari tab. Scan the **setup URL** while it is reachable. Wait until **Offline ready**. That reflects local verification support, cached dependencies and available browser storage. The cache is device-specific and can be evicted. The first scan of a new device in a total outage requires a separately reachable trusted local service or advance preparation.
- On the Mac select the 39-room **Full floor** signed snapshot. On iPhone switch on Airplane Mode, explicitly turn Wi-Fi and cellular off, close/reopen the receiver address, tap **Scan full-floor data QR**, allow camera, and scan the Mac. Confirm the same revision, named room, independent door/smoke flags and expiry. Open the entry URL again to recover the verified snapshot. If expired, obtain a new signed snapshot. Sound and the 112-character compact code use the separately prepared LAN receiver.
- The initial HTTPS certificate identifies the origin, while the pinned Ed25519 key identifies the coordinator signing updates. Trust the entry poster/destination. There is no `#pk` key override. Treat a locally prepared self-signed LAN radio as a different deployment. The public receiver does not upload anything to the Mac.

## Reproducible checks

From the checkout, run `node scripts/public_receiver_acceptance.cjs --worker-only` to test a fresh QA signing key, cryptographic and optical validation, immutable export, asset integrity, cache completeness, subpath offline navigation and safety when a cache file is removed. For the browser suite install the locked Node dependencies in the QA checkout, then run `node scripts/public_receiver_acceptance.cjs`. It starts a loopback server on a free port and uses headless Chrome. Set `SWEEP_QA_MODULES` and `SWEEP_CHROME` to override the module directory and executable. A browser run does not establish physical iOS camera, iOS storage or acoustic behavior.
