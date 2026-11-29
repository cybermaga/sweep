# SWEEP · blind_holdout_v3 · Rules vs Base 4B vs Distil students (one frozen revision)

Set SHA-256 `9ae3e130c418154b8b94e0e397e2ff0b553c4bb8133f5cc1b9fe6059a7a9d539` · 47 episodes · 60 messages · code commit `7d217e1ad3` (patch 0002 `02084076ce3f`) · run 2026-11-28T15:25:26Z

| Engine | Dangerous false clears (lower is better) | 95% Wilson | Binding P | Binding R | Binding F1 | Outcome acc. | PERSON_INSIDE recall | Mean latency |
|---|---|---|---|---|---|---|---|---|
| Rules/Regex | 3.7% (1/27) | 0.7%–18.3% | 87.8% | 69.4% | 77.5% (TP 43 FP 6 FN 19) | 90.0% | 62.5% (10/16, 2 FA) | 0.0 s |
| Base Qwen3.5-4B Q4_K_M | 0.0% (0/21) | 0.0%–15.5% | 89.2% | 53.2% | 66.7% (TP 33 FP 4 FN 29) | 71.7% | 43.8% (7/16, 2 FA) | 1.54 s |
| Distil student Qwen3.5-0.8B Q4_K_M + LoRA | 3.2% (1/31) | 0.6%–16.2% | 95.9% | 75.8% | 84.7% (TP 47 FP 2 FN 15) | 80.0% | 56.2% (9/16, 2 FA) | 0.89 s |
| **Distil student Qwen3.5-4B Q4_K_M + LoRA (v1, BEST)** | 2.9% (1/34) | 0.5%–14.9% | 94.3% | 80.6% | 87.0% (TP 50 FP 3 FN 12) | 90.0% | 56.2% (9/16, 2 FA) | 2.21 s |

Live processes on (8091, 8092, 8445) untouched by this measurement: **True** (PIDs stable during each run; the live services were restarted 16:33–16:47Z by another session between the runs, see READY.json live_process_audit).

Note: blind_holdout_v3 was frozen 25.11 and first measured on the 25.11 engine code. This is a SECOND measurement, on patch 0002 (verifier gaps 1-5 + synced SYSTEM prompt), written without opening v3 content (training venues and Distil synthetic rows only). Same code, same prompt, same set for all three engines.

## Distil test set (206 rows, strict exact match of (slot, inspection, door) + review)
| Model | Exact | False-clear rows | Missed PERSON_INSIDE rows |
|---|---|---|---|
| Teacher GLM-5.3 (keys remapped) | 83.0% | 4 | 2 |
| Distil 4B v1 | 94.2% | 1 | 5 |
| Distil 0.8B | 89.8% | 0 | 4 |

**Best (selected on the Distil test, not on blind v3): Distil 4B v1.** Distil 4B v2: **NOT RUN** — Distil Labs infrastructure outage (jobs 436dbac1… failed, a372c911… retrying at close). Dataset v2 ac6f8de6… is ready for a one-command resubmit.
Switch command: SWITCH_8092.md. GGUF sha256 + all Distil job IDs: READY.json. GGUF files are not in git (size).

Caveats: 60 messages only; one-row false-clear differences are inside the 95% Wilson intervals; this is the second measurement on blind_holdout_v3 (episode texts never opened).

sweep main 1bd085d already carries patch 0002: pipeline.py / lexicon.py AST-identical to the measured code, SYSTEM byte-identical; only qwen.py HTTP transport (safehttp) differs.
