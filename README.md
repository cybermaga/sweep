# SWEEP

**Offline building-sweep coordination by voice — built for zero-cloud crisis operation.**

During an evacuation or safety drill, floor wardens and visitors report from a phone (*"Babylon A.1 is clear — wait, correction, Babylon A.1 is locked"*). SWEEP transcribes speech locally, proposes room facts with supporting quotes, and presents a **read-back confirmation** before the coordinator applies a map update. The local journal preserves decisions and corrections; floor snapshots can be signed with **Ed25519**. Incident AI processing runs on the coordinator laptop (`SWEEP_LOCAL_ONLY_INCIDENT=1`, `incident_cloud_calls == 0`). Phones need a connection to it. Local Wi-Fi works without internet; the optional public HTTPS tunnel carries phone traffic outside the building network.

## Quick start (1 command)

```bash
git clone https://github.com/cybermaga/sweep && cd sweep && ./start.sh
```

`./start.sh` checks Python 3.12+ and Node 18+, sets up `./.venv` and locked browser assets (`package-lock.json`) on first run, and launches the coordinator console at **http://127.0.0.1:8091** (~2 s startup once dependencies are installed).

* **Start screen:** `/?screen=start` → **Open a drill** (`KALLE · CODE University 1. OG`, 39 rooms) or **Prepare a building**
* **60-second recorded drill demo:** `/?demo=1`
* **Drill evidence & DE/EU Compliance matrix:** `/atlas/evidence.html#compliance`

If a local `llama-server` is running on `:8092` and `requirements-speech.txt` is installed, `./start.sh` enables full local speech and SLM inference; otherwise it starts cleanly with `SWEEP_NO_ML=1` (full 4D building console, typed reports, read-back gate, replay journal, and compliance/evidence views — never falling back to a cloud LLM).

---

## Big Berlin Hack — Track & Partner Highlights

| Partner / Track | Role in SWEEP | Live Verification & Status |
|---|---|---|
| **Distil Labs** *(Going Offline)* | Task-specific offline SLM verifier (`speech → verbatim room proposals & read-back triggers`, zero cloud calls) | **Active:** fine-tuned `Qwen3.5-4B` Distil LoRA **v3** (162 MB GGUF adapter, `llama.cpp`, local, alias `Qwen3.5-4B-Distil-LoRA-v3`). **3,115** owner-reported training rows (dataset `ab8909bb…`); platform judge **94.17%** vs **24.76%** base (teacher 78.64%); local blind `blind_holdout_v3`: **88.7% binding F1** vs 66.7% base and 77.5% rules (v1: 87.0%) (see below). `Qwen3.5-0.8B` student: platform judge 89.3% vs 0.0% base, blind 84.7% F1 at 0.89 s per message (`artifacts/eval/distil_export_results.md`) |
| **Aikido Security** *(Most Secure Build)* | Continuous SAST, dependency, secret & IaC scanning of `cybermaga/sweep` (`repo_id: 3951371`) | **0 open SAST & dependency groups** (`open_source: 0`, `sast: 0`, `secrets: 0`, `iac: 0`, `malware: 0` at `63d97c9`; **189** findings resolved across `Pillow≥13`, `numpy≥2.5.3`, `defusedxml`, `app/safehttp.py`, and zero-dependency `web/js/safe-dom.js`; receipt in `artifacts/aikido-scan.json`) |
| **Google DeepMind** *(Gemini)* | **Day 0:** `Scan with Gemini Vision` (`gemini-3-flash-preview`) turns a photo of a wall evacuation plan into an editable 3D venue manifest. **Post-drill:** `Analyze Drill with Gemini` reviews bottlenecks from a GDPR-pseudonymised log (`R01…` codes) | Active outside incidents only with explicit operator confirmation (`HTTP 409` blocked during any active incident so `incident_cloud_calls == 0`) |
| **Gradium** | **Phonon 31M** (`q8`, 24 kHz) local text-to-speech for hands-free, eyes-free spoken read-back confirmations on field radios and drill narration | Active on device (100% offline); optional `app/gradium_cloud.py` post-drill adapter |
| **ClickHouse** | Embedded **chDB** (`MergeTree`) append-only analytical journal powering instant **4D Time-Travel Replay** and drill metrics | Active on device (100% offline); optional `app/clickhouse_cloud.py` post-drill sync |

### Distil Labs student — measured, then deployed

Dataset `ab8909bb…` (3,115 rows) and platform judge scores (4B: 94.17%; 0.8B: 89.32%) are owner-reported training metadata. The repository blind-evaluation receipts below are separate measurements; a platform judge score is not blind binding F1. Lightweight provenance and deployment configuration are in `distil/`; no training rows or model weights are included there.

Local blind measurement on the frozen `blind_holdout_v3` set (47 episodes / 60 messages, set SHA-256 `9ae3e130…`,
`HF_HUB_OFFLINE=1`, same code, prompt and set for all three engines; receipt `artifacts/eval/distil_blind_v3_ready.json`,
table `artifacts/eval/distil_blind_v3_results.md`):

| Engine | Binding F1 | Precision | Recall | Outcome acc. | Dangerous false clears | Mean latency |
|---|---|---|---|---|---|---|
| Rules / regex | 77.5% | 87.8% | 69.4% | 90.0% | 3.7% (1/27) | 0.0 s |
| Base Qwen3.5-4B Q4_K_M | 66.7% | 89.2% | 53.2% | 71.7% | 0.0% (0/21) | 1.54 s |
| Distil Qwen3.5-0.8B + LoRA | 84.7% | 95.9% | 75.8% | 80.0% | 3.2% (1/31) | 0.89 s |
| Distil Qwen3.5-4B + LoRA v1 | 87.0% | 94.3% | 80.6% | 90.0% | 2.9% (1/34) | 2.21 s |
| Distil Qwen3.5-4B + LoRA v2 | 85.0% | 94.1% | 77.4% | 88.3% | 3.2% (1/31) | 3.70 s* |
| **Distil Qwen3.5-4B + LoRA v3 (deployed)** | **88.7%** | **96.2%** | **82.3%** | 88.3% | 2.9% (1/34) | 3.79 s* |

The student finds far more correct room bindings (+20.3 points F1 over the base model). It also made one dangerous false
clear in 34 shown clears, where the base model made none; the read-back question and the coordinator's Apply stay in
front of every map change for exactly this reason.

v3 (iteration 6) adds 540 targeted rows (people moved/sheltering, evacuation with/without re-check, lost or number-hopping speakers) and was **selected on the Distil test set (206 rows), not on the blind set**: missed PERSON_INSIDE 3 vs 5 (v1), 11/12 correct on the 12 live-test phrases of 28.11 vs 6/12 (v1), 0 KEEP/KEEP errors. blind_holdout_v3 PERSON_INSIDE recall: v3 10/16, v1 9/16. \*v2/v3 latency measured later under other load, not comparable with v1. Owner-confirmed switch of `:8092` on 29.11.

The adapter is not stored in git (size). Serve it locally next to the base model:

```bash
llama-server -m Qwen3.5-4B-Q4_K_M.gguf --lora sweep-distil-4b-v3-lora-f16.gguf --alias Qwen3.5-4B-Distil-LoRA-v3 \
  --host 127.0.0.1 --port 8092 -c 4096 --jinja -ngl 99 -np 1 --flash-attn on --cache-reuse 256
```

The console shows Distil Labs as active only when the model served on `:8092` is the Distil LoRA; otherwise it shows the
measurement and says the adapter is not loaded.

The vector floor sheet is SWEEP’s built-in deterministic SVG renderer, with a SHA-256 digest; it is not attributed to an external partner. The signed record covers JSON, not the SVG bytes.

Every partner-powered surface in the console, plan editor, demo, and evidence page carries interactive **`Powered by`** popovers showing real-time runtime status.

---

## DE / EU Regulatory & Audit Readiness (`evidence.html#compliance`)

SWEEP links live drill artifacts (applied revision, manifest digest, read-back decisions, local-only counters, and `.svg` floor sheet SHA-256) to statutory workplace-safety, resilience, privacy, and AI-governance requirements:

* **Germany — `ArbSchG §10(1)–(2)`, `ArbStättV §4(4)`, `ASR A2.3`:** QR radio/door labels, warden roles, posted-plan digitisation, signed **Ed25519** floor snapshots and deterministic `.svg` floor sheets. The printable drill record is an unsigned draft with observer fields, not proof of a complete evacuation.
* **EU AI Act — `Regulation (EU) 2024/1689` as amended by `Regulation (EU) 2026/1744` (`Art. 113(c)(i)` — 2 Dec 2027 readiness):** conditional high-risk emergency-dispatch readiness (`Annex III pt. 5(d)`), built-in human oversight & anti-automation-bias **Read-back Gate + coordinator Apply** (`Art. 14(4)(b),(d)`), automatic event & retraction logging (`Art. 12(1)–(2)`), and measured accuracy/cybersecurity evidence (`Art. 15(1)`).
* **EU NIS2 — `Directive (EU) 2022/2555 Art. 21(2)(c)`:** all-hazards crisis continuity when external networks fail (`SWEEP_LOCAL_ONLY_INCIDENT=1`, airplane-mode signed floor handoff).
* **EU GDPR — `Regulation (EU) 2016/679 Art. 25(1), 32(1)(a)–(b)` & EU DORA — `Regulation (EU) 2022/2554 Art. 11(1)–(2)`:** local AI processing and scoped access; optional post-drill Gemini review exports pseudonymised room codes (`R01…`) and relative timings. The public tunnel, when enabled, transports phone traffic over the internet. Scope, legal basis, retention and continuity assessment remain deployment responsibilities.

*(Technical evidence mapping for responsible operators and auditors — not a legal certification.)*

---

## How it works

| Step | What happens | Modules |
|---|---|---|
| 1. Join | A warden or visitor scans a QR code to open the field radio on their phone — zero app install, zero login. | `app/receiver_server.py` (`:8445`), `web/door/` |
| 2. Speak | Hold to talk, release to send. Quiet-speech normalisation and hall-noise filtering run locally. | `web/receiver/ptt.js`, `app/audio.py` (`mlx-whisper`) |
| 3. Understand | A local SLM extracts room, status, and self-corrections with verbatim quotes — refusing to guess. | `app/qwen.py`, `app/inbox.py` |
| 4. Read back | Spoken & visual read-back (*"Babylon A.1 locked. Correct?"*). Answering **No** blocks Apply (`HTTP 409`). | `app/readback.py`, Phonon 31M |
| 5. Apply | Coordinator reviews the quote and presses **Apply**; earlier retracted spans remain visible as `superseded`. | `app/service.py`, `app/opstate.py`, `web/atlas/` |
| 6. Prove | Append-only `chDB` journal + **Ed25519** signed floor snapshots verifiable offline in airplane mode. | `app/audit.py`, `web/public-receiver/` |

## Architecture

```
 iPhone (Safari)                 Coordinator Laptop (macOS, Apple Silicon)
 ───────────────                 ──────────────────────────────────────────────
 radio page  ──HTTPS:8445──▶  app.receiver_server   (TLS, local CA, rate limits)
                                   │ forwards to
                                   ▼
 4D graphite ◀──HTTP:8091──   app.server  ── app.service / app.inbox / app.opstate
 console (Atlas)                   │            │
                                   │            ├─ mlx-whisper  (speech → text)
                                   │            ├─ llama-server :8092, local SLM (text → proposal)
                                   │            ├─ Phonon 31M   (text → spoken read-back)
                                   │            └─ chDB journal + Ed25519 signed record
```

### Phones without installing a certificate

* **Public HTTPS stage bridge (optional):** `scripts/start-stage-bridge.sh` opens a temporary HTTPS tunnel to `:8445` so audience/juror phones open the voice radio with zero certificate setup (processing stays on the Mac; `scripts/stop-stage-bridge.sh` returns to strict LAN-only).
* **Door entrance (`tools/start_door.py`):** certificate-free local room page opened from printed door QR labels (`docs/DOOR_LABELS.md`).
* **Offline public receiver (`tools/export_public_receiver.py`):** static responder page (e.g. GitHub Pages) pinned to the coordinator's **Ed25519** public key; verifies signed floor QRs in airplane mode (`docs/PUBLIC_RECEIVER.md`).

---

## Run the tests & verification

```bash
python3 -m pytest -q                              # includes 6 live-ML tests
python3 -m pytest -q -m "not ml"                  # verified: 437 passed, 6 deselected (29 Nov 2026)
PYTHON=python3 node --test tests/js/*.test.cjs    # JS unit & cryptography vector suite (40 tests)
python3 scripts/security-check.py                 # static security & CSP invariants (29 checks)
```

### Judge Code Verification Map

| What to verify | Code and evidence | Check |
|---|---|---|
| A correction does not silently clear a room | `app/readback.py`, `app/inbox.py`, `app/opstate.py` | `tests/test_readback_dispute.py`, `tests/test_readback_lost.py` |
| A phone can send a room photo; the coordinator confirms its location | `web/receiver/ptt.js`, `app/inbox.py`, `app/server.py` | `tests/test_room_photo.py` (ownership, metadata stripping, access boundaries) |
| Local model identity and measured improvement | `app/distil_status.py`, `distil/config.json`, `artifacts/eval/distil_export_results.md` | `/api/health` shows the served model; historical blind binding F1 is separate from platform judge scores |
| A prepared phone verifies a signed floor snapshot offline | `app/audit.py`, `web/public-receiver/` | JS cryptography vectors, `scripts/phone_acceptance.cjs` |
| The audit screen explains automation and the remaining human review | `web/atlas/evidence.js`, `web/atlas/evidence.css` | `scripts/popover_compliance_check.cjs`; interactive capture/confirm/record/handoff walkthrough |
| The demo uses a separate incident and restores the caller | `web/atlas/demo.js`, `app/demo.py` | `scripts/demo_first_frame_check.cjs`, `scripts/demo_acceptance.cjs` |

### Recorded 60-second drill & 300-signal burst check

```bash
scripts/qa_up.sh 18294 18645 /tmp/sweep-qa ml
HEADLESS=1 node scripts/demo_acceptance.cjs
NODE_EXTRA_CA_CERTS=run/tls/ca.pem CONSOLE_URL=http://127.0.0.1:18294 RECEIVER_URL=https://127.0.0.1:18645 node scripts/burst_300.cjs
```

## Repository layout

```
app/                    core server, TLS receiver, local speech/SLM, read-back gate, chDB journal, partner & safety adapters
manifests/, operational_profiles/, schemas/   venue topologies (incl. KALLE · CODE University 1. OG, 39 rooms)
eval/                   pre-frozen blind evaluation holdouts and scorer
fixtures/drill/         recorded drill audio
tests/                  Python, JS, and headless browser acceptance suites
web/atlas/              4D graphite coordinator console, plan editor, 60s demo, compliance & drill-evidence views
web/receiver/           voice-first field radio (/ptt) and responder floor receiver (:8445)
web/door/, web/public-receiver/   certificate-free door page and static offline Ed25519 receiver
web/js/                 shared zero-dependency allowlist DOM builder (safe-dom.js) and audio helpers
tools/, scripts/        1-command launcher, TLS setup, door/public exporters, security & browser acceptance checks
```

## Project context & safety note

* **Hackathon build note:** SWEEP builds on a minimal local HTTP/TLS and Ed25519 packet scaffold with pre-frozen evaluation holdouts (`eval/` kept untouched to prevent benchmark leakage), expanded during **Big Berlin Hack (28–29 Nov 2026)** into the unified 4D graphite KALLE venue twin, hardened iPhone voice radio, Distil Labs 3,115-row dataset (3,655 rows by v3) and the deployed Qwen3.5-4B Distil LoRA v3 (88.7% binding F1 on the blind set), Google DeepMind Gemini 3 Flash Day-0 Vision & pseudonymised debrief, Aikido Security remediation to zero open SAST/dependency groups, SWEEP built-in deterministic vector floor sheets, interactive `Powered by` runtime telemetry, 1-command `./start.sh`, and the DE/EU regulatory readiness engine.
* **Safety note:** SWEEP supports evacuation wardens and drill coordinators; it does not replace a building's certified fire alarm, posted escape signage, or emergency services.

## License

MIT — see [LICENSE](LICENSE).
