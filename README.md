# SWEEP

## Quick start (1 command)

```bash
git clone https://github.com/cybermaga/sweep && cd sweep && ./start.sh
```

`./start.sh` finds Python 3.12+ and Node 20.19+/22.12+, installs `requirements.txt` into `./.venv` and the locked browser
libraries (`package-lock.json`) into `./node_modules` on first run only, and starts the coordinator console at
**http://127.0.0.1:8091**. Measured on a MacBook (Apple Silicon): console healthy 2 s after start with a prepared environment;
the first run additionally downloads the packages (time depends on the network). An occupied port is never killed: an
existing SWEEP console is reused, any other program makes the script stop with a hint (`SWEEP_CONSOLE_PORT=8191 ./start.sh`).

* **Start screen:** `/?screen=start` → "Open a drill" or "Prepare a building" → "Open the prepared KALLE floor" (39-room 3D model)
* **60-second demo:** `/?demo=1`
* **Drill evidence:** `/atlas/evidence.html`

If a local `llama-server` already answers on `:8092` (probed for 2 s, never started or stopped) and the speech packages from
`requirements-speech.txt` are installed, the script starts the full local speech and model mode; model weights are never
downloaded implicitly and there is no cloud fallback. `SWEEP_NO_ML=1` forces the fallback. Otherwise it sets `SWEEP_NO_ML=1`: the console, the 3D model, typed reports, drills and the evidence page
work, but there is no live voice, and the recorded demo needs the speech mode. Needs macOS or Linux, Python 3.12+ and npm (first run).

**Offline building-sweep coordination by voice.** During an evacuation or a drill, floor wardens report by speaking into
a phone ("Babylon A1 is clear", "Correction, Babylon A1 is locked"). SWEEP turns each report into a room status on a live
building map. Before the map changes, it reads the report back to the speaker and waits for a yes. Everything runs on one
laptop inside the building's Wi-Fi. No cloud service and no internet connection are needed.

## Built at Big Berlin Hack (28–29 Nov 2026)

This repository was published in blocks on 28 Nov 2026, so its public commit dates are not development dates. The split
below follows the dated development history of the release branch.

**Prepared before the event (development history 27 Nov – 28 Nov 02:14):**
* the core server, local loopback HTTP/TLS receiver, Ed25519 packet codec and signed handoff; speech-to-proposal pipeline,
  coordinator review/Apply and the read-back gate; chDB journal;
* the Atlas coordinator console (incl. its first 4D spatial layout), the "Prepare a building" plan editor, the voice-first
  iPhone radio (`/ptt`), door labels and the certificate-free door entrance (`web/door`), the static Ed25519 public receiver
  (`web/public-receiver`), the 60-second recorded drill demo and the 300-signal burst test;
* the frozen blind evaluation sets in `eval/` (kept untouched, so models trained later are evaluated without test leakage).

**Built during the event (28 Nov 2026):**
* one sapphire design across console, plan editor, demo, evidence page and phone pages, with `Powered by` partner popovers
  that show the measured status; `./start.sh` one-command launch;
* fixes from the live iPhone test in the hall: quiet-speech normalisation, Whisper no-speech filter and room-name prompt,
  condition-only reports bound to the room chosen on the phone, one-tap room picker, Russian phones, engine badges;
* **Google DeepMind** — Gemini (`gemini-3-flash-preview` as configured): Day-0 "Scan with Gemini Vision" plan import into a
  validated manifest, and "Analyze Drill with Gemini" on a pseudonymised summary (`R01…` room codes; names stay on the Mac);
* **Aikido Security** — repository scan and remediation: the first scan reported 7 issue groups / 34 findings (fixed in
  `1eb6d1e`); further groups were fixed with `app/safehttp.py`, `defusedxml` and the zero-dependency `web/js/safe-dom.js`.
  Aikido's scan of `506428f` (as reported by the team): open_source 0, secrets 0, IaC 0, malware 0, SAST 3 groups — all
  three in QA scripts, fixed in the following commit; 13 older `ai_pentest` cards are not re-evaluated by that scan. The team
  counts 179 findings resolved in total; receipt in `artifacts/aikido-scan.json`. A new scan is needed to confirm SAST 0.
* **F13** — deterministic vector `.svg` floor report of the applied revision (local renderer; the F13 API path is optional
  and not yet verified by a real response);
* **Distil Labs** (Going Offline) — a 3,115-row verified training set built on the Distil Labs platform for the report
  verifier; Qwen3.5-4B student training submitted, Qwen3.5-0.8B planned. No fine-tuned student is exported or used by the
  console in this build; the base Qwen3.5-4B (GGUF) answers locally;
* **Gradium** Phonon 31M spoken read-back and **ClickHouse** chDB append-only journal and replay, wired into the new popovers
  and evidence views;
* **DE / EU Regulatory & Audit Readiness** (`evidence.html#compliance`): incident-bound technical evidence for ArbSchG §10,
  ArbStättV §4(4) / ASR A2.3, NIS2 Art. 21(2)(c), GDPR Art. 25 & 32, DORA Art. 11 (conditional) and the EU AI Act
  (Reg. (EU) 2024/1689 as amended by Reg. (EU) 2026/1744; citations checked on 28 Nov 2026 against the EUR-Lex consolidated
  text of 27 Jul 2026). Technical evidence mapping, not a certification; the legal assessment of applicability is not recorded.

> Repository status: the code is published in blocks, each block only after it passed its checks.
> Block 1: core server, speech and language understanding, read-back rules, evidence journal, building data, Python tests.
> Block 2: the phone side — voice-first radio (`/ptt`), responder receiver, door labels, certificate-free door entrance,
> static public receiver. Block 3: the 4D coordinator console (`web/atlas`), the plan editor ("Prepare a building"), the
> drill-evidence page, partner adapters (F13, Aikido, Gemini) and the iPhone speech fixes from the live hall test.
> Block 4: the 60-second recorded demo checks and the 300-signal burst test.

## What it does

| Step | What happens | Where |
|---|---|---|
| 1. Join | The warden scans a QR code and opens the radio page on their phone. No app to install. | receiver `:8445` (TLS) |
| 2. Speak | Hold to talk, release to send. Audio stays on the local network. | phone, then laptop |
| 3. Understand | Local speech-to-text, then a local language model pulls out room, status and corrections. | `app/audio.py`, `app/qwen.py`, `app/inbox.py` |
| 4. Read back | The phone shows "Heard: Babylon A1 locked. Correct?" A "No" blocks the map update for that proposal. | `app/readback.py`, `app/inbox.py` |
| 5. Apply | The coordinator applies the confirmed proposal. Every room keeps a quote of the report it came from. | `app/service.py`, `app/opstate.py` |
| 6. Prove | Reports are journalled with Ed25519 signatures. Retracted statements are kept but never cited as current. | `app/audit.py`, `app/assistant.py` |

## Architecture

```
 iPhone (Safari)                 Laptop (macOS, Apple Silicon)
 ───────────────                 ──────────────────────────────────────────────
 radio page  ──HTTPS:8445──▶  app.receiver_server   (TLS, local CA, rate limits)
                                   │ forwards to
                                   ▼
 coordinator ◀──HTTP:8091──   app.server  ── app.service / app.inbox / app.opstate
 console (browser)                 │            │
                                   │            ├─ mlx-whisper  (speech → text)
                                   │            ├─ llama-server :8092, Qwen3.5-4B (text → proposal)
                                   │            ├─ Phonon 31M   (text → speech)
                                   │            └─ chDB journal + Ed25519 record
```

* **Offline by design.** `SWEEP_LOCAL_ONLY_INCIDENT=1` is the default. Cloud adapters (`app/gradium_cloud.py`,
  `app/clickhouse_cloud.py`) exist but are off unless configured.
* **No certificate bypass.** The phone trusts a local CA that you install once (`scripts/prepare-tls.sh`). The leaf
  certificate is reissued when the laptop's Wi-Fi address changes; the CA is kept.
* **Read-back gate.** The speaker's answer is bound to a `proposal_id`. A "No" marks the proposal disputed, and both
  `inbox.apply` and `service.commit_report` refuse it (HTTP 409).
* **Network policy.** While `SWEEP_LOCAL_ONLY_INCIDENT=1` (default), every cloud adapter (Gemini, F13, Aikido, Gradium
  Cloud, ClickHouse Cloud) raises `EgressBlocked`; connected steps need an explicit `allow_egress` confirmation and are refused
  during an active incident, so the incident's cloud-call counter stays 0. Keys come from a local `.env` that is never committed.
* **Public HTTPS bridge (optional).** `scripts/start-stage-bridge.sh` opens a Cloudflare quick tunnel to the receiver so phones
  without the local CA can join; processing stays on the Mac, but phone traffic then leaves the building network, and the
  console badge says so. `scripts/stop-stage-bridge.sh` returns to LAN-only.
* **Safe rendering.** Every page renders SWEEP-built markup through one shared allowlist builder (`web/js/safe-dom.js`): inert
  parse, then only allowlisted elements/attributes are rebuilt; same-origin URLs only; no scripts, event handlers, `srcdoc`,
  `foreignObject` or external resources. Dynamic audio URLs must be this console's `/api/` paths (`SweepDOM.apiPath`).
* **Regulatory & audit readiness.** `evidence.html#compliance` maps ArbSchG/ArbStättV/ASR A2.3, the EU AI Act (conditional),
  NIS2, GDPR and DORA (conditional) to the artifacts of the current incident. It is a technical evidence map, not a
  certification; legal applicability and technical verification are separate columns, and missing evidence stays "Not recorded".
* **Evidence lineage.** When a speaker corrects themselves, the earlier span is kept with `role: "superseded"` and
  `superseded_by`. The assistant cites only current spans.

## Technology and partner roles (honest status)

| Partner / technology | Role in SWEEP | Status |
|---|---|---|
| **Gradium** — Phonon 31M | Local text-to-speech for spoken confirmations (`ptts`, `hf://gradium/phonon-31m-en`, q8) | Used, on device |
| **ClickHouse** — chDB | Embedded analytical journal and session roll-ups | Used, on device; ClickHouse Cloud off |
| **Google DeepMind** — Gemini (`gemini-3-flash-preview`) | Day 0: photo of a posted plan → validated venue manifest ("Scan with Gemini Vision"). After the drill: anonymised revision summary → structured bottleneck review ("Analyze Drill with Gemini") | Used outside incidents only, with an explicit egress confirmation; never during an incident |
| **F13** | Vector floor sheet (.svg) of the applied revision after the drill; optional F13 API enrichment and Day-0 plan SVG | Local SVG renderer used; F13 API optional and not yet verified by a real response |
| **Distil Labs** | Small task-specific student model for report understanding | Dataset prepared; training and measured comparison in progress, not yet in this build |
| **Aikido Security** | Repository security scan (repo `cybermaga/sweep`, id 3951371) | Scan of `506428f`: dependencies 0, secrets/IaC/malware 0, SAST 3 groups in QA scripts (fixed afterwards, re-scan pending); 13 older `ai_pentest` cards not re-evaluated; receipt `artifacts/aikido-scan.json`; the console turns green only at 0 open groups |
| MLX Whisper (`whisper-large-v3-turbo`) | Speech-to-text | Used, on device |
| Qwen3.5-4B (GGUF, `llama-server`) | Report understanding | Used, on device |
| Ed25519 (`cryptography`) | Signed records | Used |

The project's own static checks (`scripts/security-check.py`) are not a substitute for an external scan.

## Phones without installing a certificate

Two entrances let anyone (for example a juror) use their own phone without a configuration profile:

* **Door entrance** (`tools/start_door.py`): a plain local page per room, opened by scanning the printed door label on the
  venue Wi-Fi. The visitor picks an observation and shows the resulting return QR to the coordinator's camera, which also
  works when the network isolates devices. An opt-in LAN signal bridge exists for simulations. See `docs/DOOR_LABELS.md`.
  ```bash
  python3 tools/start_door.py --incident <UUID> --full-floor --bind 0.0.0.0 --port 18916
  ```
* **Public receiver** (`tools/export_public_receiver.py`): a static, offline-capable responder page for any trusted HTTPS
  host such as GitHub Pages. It is pinned to the coordinator's Ed25519 public key; in airplane mode it scans the Mac's signed
  floor QR and verifies it on the phone. See `docs/PUBLIC_RECEIVER.md`.

Voice capture needs a secure origin, so the voice radio itself runs on the receiver (`:8445`) with the local CA.

## Requirements

* macOS on Apple Silicon (MLX), Python 3.11+.
* `pip install -r requirements.txt` (minimums follow the Aikido scan: Pillow ≥ 13, numpy ≥ 2.5.3, defusedxml) and `npm ci` (QR, 3D and browser-test dependencies).
* For live speech and understanding: `llama-server` (llama.cpp) serving a Qwen3.5-4B GGUF on `127.0.0.1:8092`.
  Models are not included in this repository; they are downloaded once to the local cache.
* `swiftc` (Xcode command-line tools) for on-device plan import (`scripts/sweep_vision.swift`).

## Run the tests

```bash
python3 -m pytest -q            # core suite; live-ML tests are marked `ml`
python3 -m pytest -q -m "not ml"  # without the local models
PYTHON=python3 node --test tests/js/*.test.cjs   # JS unit tests
```

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `SWEEP_DATA` | project `data/` | incident store |
| `SWEEP_CONSOLE_PORT` | `8091` | coordinator console |
| `SWEEP_RECEIVER_PORT` | `8445` | phone receiver (TLS) |
| `SWEEP_TLS_DIR` | `run/tls` | local CA and leaf |
| `SWEEP_QWEN_URL` | `http://127.0.0.1:8092` | local language model |
| `SWEEP_NO_ML` | unset | `1` runs without the local models |
| `SWEEP_WARDEN_PIN` | random per process | PIN for the legacy warden endpoint |

## Demo and load checks

```bash
scripts/qa_up.sh 18294 18645 /tmp/sweep-qa ml          # isolated console + receiver with fresh storage
HEADLESS=1 node scripts/demo_acceptance.cjs             # 60-second recorded drill through the real code paths
NODE_EXTRA_CA_CERTS=run/tls/ca.pem CONSOLE_URL=http://127.0.0.1:18294 RECEIVER_URL=https://127.0.0.1:18645 node scripts/burst_300.cjs
```

The demo is a recorded drill, prepared through the normal paths: a door-label room hint, a synthesized voice clip through
local Whisper and the local model, the speaker's read-back answer, a refused whole-floor claim, the coordinator's Apply and a
signed floor verified with the phone's own code. The burst test sends 300 structured field signals from 30 tokens, retries
every one, and checks that all are stored once, none is lost and the map does not change without Apply. It is an emulation
of button inputs, not a 300-device or audio test.

## Repository layout

```
app/                    server, receiver, understanding, read-back, journal
manifests/, operational_profiles/, schemas/   building and site data
eval/                   frozen evaluation sets and scorer
fixtures/drill/         recorded drill audio
tests/                  Python test suite (+ shared JS vectors)
web/atlas/              4D coordinator console, plan editor, drill-evidence page, info badges
web/receiver/           phone radio and responder receiver (served on :8445)
web/door/, web/public-receiver/   certificate-free door page and static public receiver
tools/                  door entrance server, public receiver exporter
scripts/                TLS setup, security check, plan import helper, browser acceptance checks
```

## Safety note

SWEEP supports wardens; it does not replace the building's alarm, evacuation plan or the fire service. Statuses come
from people's reports, so the map shows what was reported, by whom and when, rather than a guarantee.

## License

MIT, see [LICENSE](LICENSE).
