# SWEEP — 60-second demo screen contract

Updated 29 November 2026. This owner-locked seven-chapter contract includes the founder’s confirmation-first narrative refinement and supersedes the earlier rapid help montage and six-scene storyboard. Intended behavior, implementation and final release verification are separate evidence.

**Audience:** wardens, safety teams, building operators and event crews. **Promise:** keep room reports, human decisions and their evidence together without internet service. **Invitation:** try a supervised drill with your team.

## Locked timeline

Playback lasts **60,000 ms**. Preparation happens before that clock starts. These prescribed timings are not measurements of a completed run.

| Chapter | Interval | Visible action |
| --- | --- | --- |
| `plan` | 0–6.4 s | Establish the 350-person fire-drill scenario, entrance QR, phone user and coordinator on one Mac; show the connected workflow beside the reviewed KALLE building. |
| `join` | 6.4–12.6 s | A simulated fire drill: Mira reaches the Mac on building Wi-Fi. Show the local network boundary and actual named room reports; this is not a real external outage or emergency. |
| `model` | 12.6–22 s | Original correction, local transcription and extracted proposal. Approved map stays unchanged. |
| `confirm` | 22–37.8 s | Immediate read-back, speaker confirmation, coordinator Apply and journal revision; the earlier rejected report remains distinct. |
| `help` | 37.8–46.2 s | After Apply: actual photo and reply for 4.2 seconds, then actual guidance on the phone and local helper answer on the desk together for 4.2 seconds. |
| `handoff` | 46.2–53.2 s | Prepared receiver verifies the signed snapshot; full-floor QR and compact sector sound remain distinct. |
| `audit` | 53.2–60 s | Actual floor-sheet export and incident-bound DE/EU evidence, with signing and security-scan scope visible. |

Fixed operational cues: **`VOICE_AT = 16800` ms**, **`READBACK_AT = 22200` ms**, **`CLICK_AT = 34400` ms**.

The flow is **model → immediate read-back and coordinator Apply → photo/reply and guidance → rescuer map**. The help contract is exactly **`photoReply @ 37800`** and **`guidance @ 42000`**. Keep the actual stored photograph and same-phone reply visible until 42 seconds. From 42 through 46.2 seconds, show actual post-Apply guidance and the full local helper response simultaneously, both bound to `approval.op_after`. Real photo receipt and reply also occur after Apply. Bravo’s unbound claim and zero approved changes remain a steady secondary proof during the model chapter; they do not interrupt it with a standalone scene.

During the original correction, word highlighting and transcription may update in place while the main layout and headline remain stable. Use product-specific headlines; named blackout news headlines are excluded. The earlier requirement for every visual beat to change within 3.5 seconds is superseded: these longer readable help frames are intentional.

The opening establishes the situation and roles first: a **fire-drill scenario involving 350 people**, a person scanning the entrance QR on arrival, a coordinator and the building on one Mac. The 350-person figure is scenario context, not a measured headcount or proof that everyone has been accounted for. Show these concrete roles before explaining product features.

The same opening screen offers the full connected workflow directly or through an accessible reveal, and the first chapter supports inspection: phone report over local Wi-Fi → local quote extraction → read-back → refusal or confirmation → coordinator Apply → signed map and drill record. Include the room-unknown branch: photo → coordinator’s room assignment and reply → a room-specific report. Refusal leaves approved facts unchanged; confirmation alone does not Apply. Distinguish the signed map from the drill record and its remaining observer checks. Desktop keyboard users can reveal the workflow, focus its steps and inspect their explanation without submitting a report or changing incident state. Situation and roles must be visible at the first paint; the reveal must not add preparation delay.

## Exact locked narration

These seven lines are the owner's prescribed wording. Mandatory visible qualifications follow; the script is not proof that every broad phrase has been independently demonstrated.

| Cue | Start | Chapter | Exact text |
| --- | --- | --- | --- |
| `s1` | 200 ms | `plan` | A fire alarm goes off. How do you reach three hundred and fifty people? |
| `s2` | 6550 ms | `join` | One scan turns Mira's phone into a radio. She can send photos, too. |
| `s3` | 12600 ms | `model` | Listen as Distil Labs picks up Mira's correction. |
| `s5` | 29400 ms | `confirm` | Gradium asked Mira if that was right. Once she confirms, the coordinator saves her report in ClickHouse. |
| `s4` | 38000 ms | `help` | Another visitor can't name her room. She sends a photo, and the coordinator writes back. |
| `s6` | 46400 ms | `handoff` | Outside, a rescuer scans the map and sees where someone was last reported. |
| `s7` | 53400 ms | `audit` | The safety lead gets the record. Gemini can help review it. Aikido scanned the software. |

## Required truth boundaries

### Day 0 and local connectivity

The rehearsal uses a **reviewed KALLE sample with 39 rooms**. Day 0 plan assistance, when explained, is a separate preparation workflow; do not imply Gemini freshly generated this floor during the incident. Gemini plan assistance and post-drill review are optional online operations outside local-only incident processing. A human reviews the draft before accepting it.

“Offline” phone reporting means **no internet required over a working local network**. Powered phones, a powered Mac and working local Wi-Fi or an appropriate hotspot are required. A Mac battery does not power the building router. Public HTTPS tunneling requires internet. The join QR does not itself create a radio network.

### Extraction, photo and guidance

Play the actual rehearsal clip: “Babylon is clear. Correction, Babylon is locked. I could not enter.” Show the retracted clear statement and retained locked-door source quote. Bind to `voice.transcript`, `proposal.engine`, `proposal.quotes` and the actual proposed change. Whisper transcribes; the Distil fine-tuned Qwen model extracts facts. Label rules/script mode if used. Never invent a base-model mistake or live comparison; historical scores need their evaluation receipt and scope.

“Whole floor is clear” must not clear unspecified rooms. The photo sequence uses a real stored attachment and coordinator reply: `photo.url`, `photo.room`, `photo.receipt`. Its bundled image is a **KALLE floor-plan photograph, not a door photograph or newly captured iPhone image**. Room assignment is a recorded coordinator choice, not demonstrated AI visual recognition. Upload and reply follow Apply without changing approved facts; photo `op_before` and `op_after` both equal `approval.op_after`.

The interactive phone's camera/library upload, voice and typed reporting are real actions separate from film replay. Show photo receipt only after storage acknowledgment; failed upload remains unconfirmed and offers retry.

Guidance requires the actual result and its limits on screen. KALLE has no surveyed escape topology: `path_rooms` is empty and `path_certified` is false. Show approved-state information or an unavailable route; never invent a certified safe route. Preserve occupant privacy: visitor guidance must not expose hidden person reports. The offline helper is advisory and does not approve changes.

### Human approval and journal

The rejected earlier report and corrected report have distinct IDs. Show the rejected Apply result **409, approved map unchanged**. No is never reversed to Yes on the same report; identify the **new corrected report** before its read-back and confirmation.

`rejection.apply_http` comes from a real call to the same `Inbox.apply` gate used by HTTP, not a browser network capture. Bind counts/revisions to `approval` and `map`. The fixture starts with 36 unknown rooms, one reported clear, one unconfirmed and a person reported in Makers Space. Applying Babylon normally leaves 35 unknown; read the actual result rather than hard-coding it or assuming consecutive revision numbers.

Speaker Yes precedes the **coordinator's** Apply. The animation at 34.4 seconds presents an already recorded coordinator action, not fresh live approval. ClickHouse attribution describes the embedded chDB journal.

### Signed handoff

Use actual Ed25519 payload and verifier output. A prepared receiver can verify a saved snapshot without a network connection. **Full-floor QR** and **compact 16-sector sound** carry different representations; sound must not be presented as carrying the same detailed full-floor snapshot.

Before verification, show a meaningful prepared receiver or scanning view. At the verified beat, immediately display the signed mini-map and actual priority room targets; a blank success screen is insufficient. Tapping a room pauses the film and opens its actual signed room details; resuming continues the film. The rehearsal runs the phone verifier on the Mac; its animation is not proof of a physical disconnected-phone scan. A signature verifies issuer and integrity, not the physical truth of each room observation.

### Evidence, signing and Aikido

Fetch actual SVG bytes and SHA-256. Deterministic SVG export and its digest are built-in SWEEP features. The SVG digest is distinct from the signed JSON record and signed handoff snapshot.

Reuse the incident-bound evidence page's five rows: workplace evacuation, AI Act, NIS2, GDPR and DORA. These are **technical evidence mappings**, with applicability and remaining human checks, not legal compliance certification. The **unsigned drill-record preview** remains distinct from **record signing**. Documentation and preparation/export do not establish legal sufficiency or silently perform sign-off.

“Aikido scanned the software” refers only to the displayed historical repository-scan receipt. Drill evidence comes from the incident journal, source quotes, human decisions and observer checks; it is separate from software scan evidence. It does not mean Aikido certified the legal record, operational system or current release. The stored receipt covers commit `63d97c93b193a614482d1c50c667924ec643debe`, with zero grouped issues in five scanned categories; thirteen earlier AI-pentest cards were not re-evaluated. Neither figure is a fresh result for the final commit.

Keep software security in a separate expandable disclosure. Opening it pauses the film and exposes the actual scan timestamp, full commit hash and issue count, plus the explicit limit: the scan does not certify legal compliance, the drill record or building safety. Resume continues playback; the drill’s observer checks remain a separate requirement.

## Audio contract and evidence status

The film replays operations prepared in an isolated simulation incident. `/api/demo/prepare` records the rejected report, the separately confirmed report and Apply, the second visitor’s photo and reply, and the signed handoff through product services. Preparation must not mutate the caller's incident. Missing evidence stays unavailable, never substitute success.

Use **local Gradium Phonon 31M**, through `/api/dispatch-tts`, for narration and read-back when ready. No Daniel or static promotional narration substitute. The original input is a rehearsal sample, not a field recording. With `NO_ML`, use captions only and label the mode. Narration is silent during the original report and actual read-back. Preserve natural pace and complete words; no speech trimming or speed change to force a slot.

On 29 November 2026 the live rehearsal console passed 27 demo acceptance checks. Preparation took 1.68 seconds. Uninterrupted playback took 59.617 seconds. The replay including its test pause took 62.030 seconds. All nine sources played to completion. The shortest scheduled silence was 640 ms. The shortest silence measured between natural media completion and the next playback event was 611 ms. The warden recording matched its source byte for byte. The caller's incident, selection, view and camera were restored. The listener and phone checks used Chrome on the Mac. A physical iPhone in airplane mode is a separate rehearsal step.

## Visual and release acceptance

Use one focal action per beat, frosted graphite, readable white type and restrained semantic colors. Keep the relevant room and navigation unobstructed. No spinning building, duplicate transcript panels, tiny evidence cards or processing holds. Phone/evidence exploration remains available afterward; distinguish real actions from replay.

- Verify seven chapter boundaries and the three fixed operational cues; total playback **60 ±2 seconds**.
- Verify the first paint establishes the 350-person drill scenario, entrance QR, person and coordinator on one Mac. Verify the same-screen workflow is visible or accessibly revealed, including photo uncertainty, refusal/approval and separate signed-map/drill-record outcomes; verify keyboard inspection in chapter one on desktop.
- Verify exactly two help frames at 37.8 and 42 seconds, unchanged photo/reply content across the first and simultaneous actual guidance/helper content across the second. Both photo panels must load the stored source URL. The helper answer and revision must match the recorded post-Apply result.
- Listen to and measure the original clip, actual read-back and seven narration cues. Report durations, gaps, mix and any dropped or unavailable cue.
- Use at most one headless Chrome instance; no visible browser windows. Inspect chapter screenshots, console, 390×844 EN/DE phone, evidence overview and compliance. DOM measurements alone are insufficient.
- Verify blocked rejection, real photo receipt and reply after Apply, separately confirmed corrected report, matching journal/signed revisions and unavailable unreviewed routes.
- Verify image/SVG URLs and the incident-bound five-row matrix. Keep unsigned preview, signed record, SVG digest and historical security receipt distinct.
- Tapping a verified responder room or an audit framework pauses the film and reveals actual signed details, journal evidence or the relevant observer gap; resume continues playback. Inspection does not mutate the incident.
- Close, Escape and replay stop audio and restore the caller's incident.
- Run final acceptance on the live rehearsal at port **8091**. First-frame inspection may use an isolated stand. Respect the supplied `OUT` path for all graphics and logs; use headless Chrome only.

Only five partner attributions: **Distil Labs**, **Google DeepMind Gemini**, **ClickHouse**, **Gradium**, **Aikido Security**. Show actual availability and provenance. SWEEP supports coordination and review; it does not certify safe rooms, account for everyone present, approve escape plans or replace emergency services.

Code/evidence: `app/demo.py`, `tests/test_demo.py`, `web/atlas/demo.js`, `web/atlas/demo.css`, `web/atlas/evidence.js`, `web/receiver/ptt.js`, `web/receiver/floor.js`, `artifacts/aikido-scan.json`.
