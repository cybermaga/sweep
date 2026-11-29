# SWEEP — Offline 4D Building-Sweep Coordination by Voice & Signed Handoff

**Distil 4B v3:** `93.7%` exact vs. `83.0%` Teacher GLM-5.3 · `88.7%` blind F1 (`+22.0` pts vs. base) · **`0`** incident cloud AI calls · **Aikido:** `0` open SAST/deps/secrets/IaC · **`438`** Python · **`41/41`** JS & crypto tests

> **📄 [Executive Pitch Deck (8 slides)](docs/PITCH_DECK.md)** ([Download PDF](https://github.com/cybermaga/sweep/releases/download/v1.0-big-berlin-hack/SWEEP-Pitch-Deck.pdf)) · **▶ [Watch 60-Second Live In-App Demo with Audio (MP4 · 8.5 MB)](https://github.com/cybermaga/sweep/releases/download/v1.0-big-berlin-hack/SWEEP-InApp-Demo-60s.mp4)** · **📦 [Distil LoRA Weights (Release v1.0)](https://github.com/cybermaga/sweep/releases/tag/v1.0-big-berlin-hack)** · **⚡ [1-Command Local Quickstart (`./start.sh`)](#-1-command-judge-quickstart--3-minute-guided-tour)**

[![SWEEP 60-second live offline drill preview — click for full MP4 with audio](docs/media/demo-preview.webp)](https://github.com/cybermaga/sweep/releases/download/v1.0-big-berlin-hack/SWEEP-InApp-Demo-60s.mp4)

*Live 60-second in-app drill preview captured directly from the local console (constellation cycle → 4D KALLE floor → Mira’s spoken correction → Gradium read-back → Ed25519 Airplane-Mode QR → DE/EU Audit Pack). Click the preview for the full 8.5 MB MP4 with original radio & spoken read-back audio.*

A fire alarm sounds. A warden calls in, “Babylon is clear. Correction, Babylon is locked. I could not enter.” A second voice says, “Whole floor is clear.” Which rooms would you send the next crew to check?

SWEEP gives a building coordinator one floor map on a battery-backed MacBook. People scan an entrance QR and their phones become push-to-talk radios on building Wi-Fi. Local AI keeps the warden’s correction and its exact source words. The phone reads the interpretation back. The coordinator decides what to apply. An unnamed “all clear” changes **zero rooms**.

Each approved change adds a revision to an embedded ClickHouse chDB journal. The coordinator can replay the floor over time, hand a signed map to a responder without Wi-Fi, and prepare a drill record for the safety lead. In the recorded KALLE drill, **39 rooms start with 36 unchecked, one approval brings that count to 35, and incident cloud AI calls stay at zero**. The incident pipeline runs locally with `SWEEP_LOCAL_ONLY_INCIDENT=1`. After `./start.sh`, open `http://127.0.0.1:8091/?demo=1` in your browser.

## ⚡ 1-Command Judge Quickstart & 3-Minute Guided Tour

```bash
git clone https://github.com/cybermaga/sweep && cd sweep && ./start.sh
```

On macOS, have **Python 3.12+, Node 18+ and npm** available (**Chrome recommended** for best WebGL and local audio playback; Safari blocks direct jumps from HTTPS pages to `http://127.0.0.1`). The launcher checks the runtimes, creates `.venv`, installs the Python requirements and fetches the browser libraries pinned in `package-lock.json`. The first install needs internet. It starts the console on port 8091 and opens `http://127.0.0.1:8091/?screen=start`. After installation, startup takes about two seconds on the rehearsal Mac (one second in the latest warm-launch check). [Launcher](start.sh)

**A fresh clone can play the whole demo.** Without local ML, the launcher selects `SWEEP_NO_ML=1`: all seven chapters, the 4D floor, captions, typed reports and replay are available. With an existing model server on `:8092`, local model files and both `mlx_whisper` and `ptts` installed in the launch environment, the Mac also transcribes speech and speaks the read-back and narration. The launcher never downloads model weights or routes missing local inference to a cloud LLM. [Optional speech dependencies](requirements-speech.txt)

### 60-Second Judge Checklist — What to Click First *(after `./start.sh`)*

| Time | Click | What to look for |
|---|---|---|
| 0:00–1:00 | **▶ Watch the product demo** | Follow Mira from the entrance QR to her disputed report, then follow a visitor’s photo back to the same phone. Playback uses an isolated drill and restores the caller’s incident, room, view and camera. Local URL: `http://127.0.0.1:8091/?demo=1` |
| 1:00–2:00 | **Open a drill → KALLE · CODE University 1. OG** | Find **36 unchecked** on the 39-room floor. Inspect the pending Babylon report: <s>Babylon is clear.</s> **“Babylon is locked.”** Review the proposal, use **Apply**, then try **Replay**, **Share the map** or the **EN / DE** switch. A new live incident starts with all rooms unknown. Local URL: `http://127.0.0.1:8091/?screen=start` |
| 2:00–2:40 | **🛡 Audit & Legal Pack** in the drill | Choose **Prepare & Print Drill Record**, inspect the SVG and its SHA-256 digest, filter five framework cards, then open **Partners & Stack** for runtime telemetry. Opening from the drill carries its session into the report. The standalone page also works without an incident. Local URL: `http://127.0.0.1:8091/atlas/evidence.html` |
| 2:40–3:00 | **✦ Offline AI** | In the console, ask **“Which rooms still have no report?”** In the audit workspace, ask what still needs a human observer. The helper reads the relevant snapshot and offers actions for that screen. [Copilot](web/atlas/copilot.js) |

## Product Tour at a Glance

| 4D Coordinator Console (39-Room KALLE Twin) | Zero-Signal Ed25519 Airplane-Mode Handoff |
|---|---|
| ![4D KALLE coordinator console with struck-through retracted clear](docs/media/console-4d.webp) | ![Rescuer phone verifying Ed25519-signed map offline in airplane mode](docs/media/airplane-handoff.webp) |
| **Five Verified Partner Integrations (`#technology`)** | **Interactive DE / EU Audit & Legal Pack** |
| ![All five verified partner cards in the Audit & Legal Pack](docs/media/partners-stack.webp) | ![DE/EU regulatory evidence mapping separating verified controls from human observer duties](docs/media/audit-pack.webp) |

## Complete 7-Stage Platform Logic — End-to-End Workflow & Three Safety Locks

### 1 · Day-0 building setup

Before a drill, photograph a posted evacuation plan. **Scan with Gemini Vision** sends the image to Gemini 3 Flash with the operator’s permission. An operator checks room names and geometry in the local plan editor before approving the venue. The bundled KALLE example has 39 rooms. The local-only policy returns **HTTP 409** for an unconfirmed connected scan. The incident reporting path uses the approved plan locally. [Vision import](app/floorplan.py) · [Plan editor](web/atlas/importer.js)

### 2 · One scan turns a phone into a field radio

An entrance QR opens the radio without an app install. A room-door label provides a room hint that the visitor can check. On local Wi-Fi the phone reaches the Mac’s HTTPS receiver on `:8445` even during an internet outage. An invitation-scoped IndexedDB outbox keeps pending reports for retry during a brief Wi-Fi interruption. [Receiver](app/receiver_server.py) · [Phone radio](web/receiver/ptt.html) · [Outbox](web/receiver/ptt-outbox.js) · [Door labels](docs/DOOR_LABELS.md)

For a physical phone, run `./scripts/prepare-tls.sh` on the Mac, trust the generated local CA on the phone, then start `.venv/bin/python -m app.receiver_server` in another terminal. For an audience with internet access, the optional HTTPS stage bridge avoids local CA installation and carries phone traffic through the tunnel. The judge walkthrough runs entirely on the laptop. [TLS setup](scripts/prepare-tls.sh) · [Stage bridge](scripts/start-stage-bridge.sh)

### 3 · Hear the correction and reject an unbound “all clear”

MLX Whisper transcribes Mira’s radio clip on the Mac. The Distil Labs Qwen3.5-4B v3 adapter proposes a room and status. The verifier binds the retained phrase to its transcript span. The superseded “clear” remains visible in the report history. Bravo’s “Whole floor is clear” identifies no room and produces no applied change. [Local audio](app/audio.py) · [Room extraction](app/qwen.py) · [Verifier](app/pipeline.py) · [Field inbox](app/inbox.py)

### 4 · Three safety locks before the shared map changes

| Lock | Decision | Observable result |
|---|---|---|
| **1. Verbatim quote** | The verifier checks the named room and exact Unicode character offsets, `start_cp` through `end_cp`. | The coordinator can inspect the source words for each proposed change. |
| **2. Speaker read-back** | Gradium Phonon 31M speaks the interpretation on the reporter’s phone. | **No** disputes that proposal version and blocks Apply with **HTTP 409**. A corrected report can be reviewed separately. **Yes** records confirmation. |
| **3. Coordinator Apply** | The coordinator reviews the quote and submits an explicit Apply against the expected revision. | Babylon turns amber for recheck. ClickHouse chDB appends the decision to its local MergeTree journal. Replay can return to the previous approved floor. |

[Spoken read-back](app/readback.py) · [Commit and revision checks](app/service.py) · [Operational state](app/opstate.py) · [Embedded journal](app/store.py)

### 5 · Help a visitor who cannot name the room

- **Photo and reply.** The phone redraws a photo as a JPEG of at most **600 KB**. The server strips metadata, including EXIF/GPS. This bounds the upload on Wi-Fi shared with voice and SOS. Door-sign OCR and room landmarks can suggest candidates. The coordinator assigns a location and sends a reply to that phone. Locating a report leaves the approved floor unchanged. [Phone compression](web/receiver/ptt.js) · [Photo receipt and reply](app/inbox.py) · [Door-sign OCR](app/door_sign.py) · [Landmarks](app/landmarks.py)
- **“Where can I move right now?”** Guidance reads the approved revision, excludes locked or smoke-affected rooms from routing and hides other people’s PERSON_INSIDE reports from visitors. KALLE’s photo-traced geometry has no surveyed escape route. The phone gives room-state awareness within those limits. [Guidance rules](app/guidance.py)
- **Offline help.** The EN/DE copilot answers questions about committed room facts and workflows. Free-form chat uses the local base model with the extraction adapter’s scale set to zero for that request. Structured model output falls back to a grounded text answer. The reporter’s phone can also display fixed English first-aid reminders selected locally. [Assistant](app/assistant.py) · [Copilot drawer](web/atlas/copilot.js) · [First-aid cards](app/first_aid.py)

### 6 · Hand the floor to a responder with zero signal

Prepare `/receive` over trusted HTTPS while a connection is available. In airplane mode the phone uses the cached manifest and pinned coordinator public key. The **full-floor QR** carries the status of all 39 rooms, the revision, timestamps and an Ed25519 signature. The phone verifies the signature and freshness locally and highlights priorities such as Makers Space (person reported inside) and Babylon A.1 (locked). The **ggwave sound channel** sends a signed compact summary of 16 sectors. Full room detail travels by QR. The optional static export supports the full-floor QR path. [Transfer formats](app/transfer.py) · [Phone verifier](web/receiver/floor.js) · [Offline cache v33](web/receiver/sw.js) · [Audio transport](web/js/audio.js) · [Static export](tools/export_public_receiver.py)

### 7 · Give the safety lead a drill record

One workspace brings together the printable **unsigned draft**, the signed record JSON, a deterministic SVG floor sheet with a SHA-256 digest, and the observer’s outstanding checks. Five interactive DE/EU cards map the evidence to German workplace safety (ArbSchG §10(1)–(2), ArbStättV §4(4), ASR A2.3), the EU AI Act (Reg. 2024/1689 as amended by Reg. 2026/1744, Arts. 12, 14 and 15), NIS2 Art. 21(2)(c), GDPR Arts. 25 and 32, and DORA Art. 11. Each card distinguishes verified technical evidence, human observation and applicability still to assess. [Audit workspace](web/atlas/evidence.js) · [AI Act amendment](https://eur-lex.europa.eu/eli/reg/2026/1744/oj/eng/pdf) · [ASR A2.3](https://www.baua.de/DE/Angebote/Regelwerk/ASR/ASR-A2-3)

After the drill, an operator can opt in to a Gemini bottleneck review. It sends pseudonymised room codes such as `R01` and relative timings. Audio, transcripts, room names and device identities stay on the Mac. The operator assesses legal scope and signs off on the drill. [Review payload](app/gemini_drill.py)

## Five Partner Technologies & Measured Achievements

| Technology | Job in the product | Evidence |
|---|---|---|
| **Google DeepMind Gemini 3 Flash** | Drafts an editable floor from a plan photo and reviews a pseudonymised summary after the drill. | Two operator-initiated connected features. The recorded incident used **0 cloud AI calls**. [Vision](app/floorplan.py) · [Debrief](app/gemini_drill.py) |
| **Distil Labs** | Turns ambiguous speech into quote-bound room proposals on the Mac. | Deployed `4B v3` reached **93.7% strict exact match** vs. **83.0% Cloud Teacher GLM-5.3** (206-row Distil test) and **88.7% binding F1** (**+22.0 pts** over base on frozen blind holdout). [Full evaluation](artifacts/eval/distil_blind_v3_results.md) |
| **Gradium Phonon 31M** | Speaks the read-back on the reporter’s phone and narrates the demo. | Local q8 synthesis at **24 kHz**. The rehearsal played all nine speech sources, including the original radio. [Local audio](app/audio.py) · [Demo measurements](docs/demo-storyboard.md) |
| **ClickHouse chDB** | Stores approved revisions in embedded append-only MergeTree tables for time-travel replay. | Inspect the source quote, decision and revision on the same Mac. [Journal schema](app/store.py) |
| **Aikido Security** | Scans the software. | Fresh `Start Scan` on `ba1f681` (29 Nov 2026) and recorded receipt at `63d97c9`: **0 open groups** across SAST, dependencies, secrets, IaC and malware (excluding 13 earlier AI-pentest review cards); owner reported **189 findings resolved**. [Scan receipt](artifacts/aikido-scan.json) |

### Two Distil students: Student vs. Teacher & Frozen Blind Holdout

During Big Berlin Hack, two local students (**0.8B** and **4B**) were trained on Distil Labs (initial corpus **3,115 rows** `ab8909bb…`, expanded to **3,655 rows** for `v3`). Selection used the separate **206-row Distil test set** and 12 live rehearsal phrases; final holdout verification ran on the frozen **47-episode / 60-message** `blind_holdout_v3` (SHA-256 `9ae3e130c418154b8b94e0e397e2ff0b553c4bb8133f5cc1b9fe6059a7a9d539`). [Training provenance](distil/readme.md) · [Configuration and checksums](distil/config.json) · [Evaluation receipt](artifacts/eval/distil_blind_v3_ready.json)

#### 1. Student vs. Cloud Teacher (`206-row Distil test set`, strict exact match)

| Model | Exact match | Raw false-clear rows | Missed `PERSON_INSIDE` rows |
|---|---:|---:|---:|
| Cloud Teacher `GLM-5.3` (keys remapped) | 83.0% | 4 | 2 |
| Distil `0.8B` student (`49 MB` LoRA) | 89.8% | **0** | 4 |
| Distil `4B v1` | 94.2% | 1 | 5 |
| Distil `4B v2` | 92.2% | **0** | 5 |
| **Distil `4B v3` · deployed (`162 MB` LoRA)** | **93.7%** | 1 *(rejected by frozen verifier)* | **3** |

#### 2. Frozen Blind Holdout (`blind_holdout_v3`, `47` episodes / `60` messages)

| Engine | Binding F1 | Precision | Recall | Outcome accuracy | False clears / shown clears | Mean latency |
|---|---:|---:|---:|---:|---:|---:|
| Rules | 77.5% | 87.8% | 69.4% | 90.0% | 1/27 | 0.00 s |
| Base Qwen3.5-4B Q4_K_M | 66.7% | 89.2% | 53.2% | 71.7% | 0/21 | 1.54 s |
| Distil 0.8B | 84.7% | 95.9% | 75.8% | 80.0% | 1/31 | **0.89 s** |
| Distil 4B v1 | 87.0% | 94.3% | 80.6% | 90.0% | 1/34 | 2.21 s |
| Distil 4B v2 | 85.0% | 94.1% | 77.4% | 88.3% | 1/31 | 3.70 s* |
| **Distil 4B v3 · deployed** | **88.7%** | **96.2%** | **82.3%** | **88.3%** | **1/34** | **3.79 s*** |

Binding F1 measures whether the system attached the right fact to the right room. The one observed false clear in 34 shown clears explains the speaker dispute and human Apply controls. On the separate Distil test, v3 missed 3 PERSON_INSIDE rows versus 5 for v1. On 12 rehearsal phrases it produced 11 correct outcomes versus 6 for v1. The owner-reported platform judge scores were **94.17% (4B)** and **89.32% (0.8B)**. \*v2/v3 timings came from a later run under different load. [Full results and denominators](artifacts/eval/distil_blind_v3_results.md) · [Platform provenance](distil/config.json)

**Run the optional local model.** The visual walkthrough needs no weights. The fine-tuned Distil Labs LoRA adapters (`sweep-distil-4b-v3-lora-f16.gguf`, `162 MB`; `sweep-distil-0.8b-lora-f16.gguf`, `49 MB`) and `SWEEP-Pitch-Deck.pdf` are attached to [Release `v1.0-big-berlin-hack`](https://github.com/cybermaga/sweep/releases/tag/v1.0-big-berlin-hack). To reproduce local v3 inference, obtain the matching `Qwen3.5-4B-Q4_K_M.gguf` base model, download the v3 adapter from the release and verify its checksum against `distil/config.json`. On a machine with both files and a free port 8092, use the command below. The launcher reuses an existing server. [GitHub Release](https://github.com/cybermaga/sweep/releases/tag/v1.0-big-berlin-hack) · [Serving configuration](distil/config.json)

```bash
llama-server -m Qwen3.5-4B-Q4_K_M.gguf --lora sweep-distil-4b-v3-lora-f16.gguf \
  --alias Qwen3.5-4B-Distil-LoRA-v3 --host 127.0.0.1 --port 8092 \
  -c 4096 --jinja -ngl 99 -np 1 --flash-attn on --cache-reuse 256
```

## Verification Scorecard, Judge Code Map & B2B Enterprise Roadmap

### Verification scorecard

Run the commands below from the repository root after `./start.sh`, with `source .venv/bin/activate`. For browser QA add the locked development dependencies with `npm ci --include=dev`. The live audio gate uses Chrome on macOS, Homebrew ffmpeg/ffprobe and prepared local speech models. Run browser gates one at a time.

| Gate | Verified on the rehearsal Mac | Reproduce |
|---|---|---|
| Python | **438 passed**, 6 live-ML tests deselected | `python3 -m pytest -q -m "not ml"` |
| JavaScript and crypto vectors | **41/41** | `PYTHON=python3 node --test tests/js/*.test.cjs` |
| Live and static security checks | **29/29** | `python3 scripts/security-check.py --url http://127.0.0.1:8091` |
| Full-ML demo playback | **27/27**. 59.617 s, 9/9 spoken sources, zero drops or overlaps, original radio PCM byte-identical | `CONSOLE_URL=http://127.0.0.1:8091 OUT=/tmp/sweep-demo-qa node scripts/demo_acceptance.cjs` |
| Cinematic and mobile UI | **43/43**, including 1440×900 and 390×844 | `CONSOLE_URL=http://127.0.0.1:8091 OUT=/tmp/sweep-first-frame node scripts/demo_first_frame_check.cjs` |

The measured shortest silence was **611 ms**. Exiting the demo restored the original session, room, view and camera. The offline handoff check used the phone verifier on the Mac. A physical iPhone airplane-mode run remains a separate rehearsal. [Playback measurements](docs/demo-storyboard.md)

### Judge Code Verification Map

| Judge’s question | Follow the implementation | Check the behavior |
|---|---|---|
| Can a retracted “clear” change the floor? | [Read-back](app/readback.py) · [Inbox](app/inbox.py) · [State](app/opstate.py) | [Disputed proposals](tests/test_readback_dispute.py) · [Unclear locations](tests/test_readback_lost.py) |
| Can the coordinator locate a photo report and reply privately? | [Phone](web/receiver/ptt.js) · [Field inbox](app/inbox.py) · [Endpoints](app/server.py) | [Room photo, ownership and metadata](tests/test_room_photo.py) |
| Which adapter is loaded and what did it improve? | [Model identity](app/distil_status.py) · [Configuration](distil/config.json) | [Frozen blind results](artifacts/eval/distil_blind_v3_results.md) · [Stack attribution](tests/test_stack_attribution.py) |
| Can a prepared phone verify a floor without the network? | [Signing](app/transfer.py) · [Phone verification](web/receiver/floor.js) · [Static receiver](web/public-receiver/) | [JS vectors](tests/js/) · [Phone acceptance](scripts/phone_acceptance.cjs) |
| What did the software verify, and what still needs an observer? | [Evidence page](web/atlas/evidence.js) · [Record signing](app/audit.py) | [Compliance checks](scripts/popover_compliance_check.cjs) · [Interactive workflow](scripts/evidence_workflow_check.cjs) |
| Does playback leave my incident intact? | [Isolated preparation](app/demo.py) · [Player](web/atlas/demo.js) | [First frame and restoration](scripts/demo_first_frame_check.cjs) · [Full playback](scripts/demo_acceptance.cjs) |

### Architecture

![SWEEP Live System Blueprint — Everything Runs on One MacBook](docs/media/system-blueprint.webp)

```text
Entrance QR → Phone radio ── local HTTPS :8445 ──→ Receiver ──→ Coordinator Mac :8091
             voice / text / photo                                  │
             ↑ reply or spoken read-back                           ├─ Whisper → Distil on :8092 → quote verifier
             └─────────────────────────────────────────────────────┤
                                                                   ├─ Phonon → speaker read-back
                                                                   └─ Human Apply → chDB revision
                                                                                     ├─ 4D floor and replay
                                                                                     ├─ Signed QR / compact sound → responder
                                                                                     └─ Drill record, SVG and audit pack

Connected, by operator choice: Gemini Vision before the drill / pseudonymised Gemini review after it.
```

### Commercial B2B Roadmap — Enterprise Day-0 Visual Twin

**Today · implemented MVP.** A building operator imports a 2D plan, reviews room geometry and prints QR labels. During an incident a visitor can send a compressed field JPEG. Door-sign OCR and venue landmarks narrow the choices. The coordinator confirms the room and replies.

**Next enterprise roadmap step · proposed.** For hospitals, campuses, industrial plants and hotels, use Day-0 BIM files, interior renders or a five-minute corridor walkthrough to tune a site-specific local Qwen-VL adapter with Distil Labs. Test whether a photo in low light or smoke gives the coordinator a useful sector shortlist. A pilot should measure correct-sector suggestions, wrong-sector suggestions and abstentions on unseen corridors under degraded visibility. Human confirmation would remain necessary before applying any location. This capability has no deployment or accuracy claim today.

### Project context & safety note

Built solo (Lawyer · Berlin) for **Big Berlin Hack, 28–29 November 2026**, on an earlier local HTTP/TLS and Ed25519 scaffold with frozen evaluation holdouts. SWEEP supports wardens, safety leads and building operators. The floor records what people reported and what the coordinator approved. Certified alarms, posted evacuation routes, emergency responders and the observer’s physical checks remain essential. [Evaluation license — All Rights Reserved](LICENSE)
