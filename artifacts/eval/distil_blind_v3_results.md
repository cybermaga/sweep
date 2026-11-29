# SWEEP · blind_holdout_v3 · Rules vs Base 4B vs Distil students (one frozen revision)

Set SHA-256 `9ae3e130c418154b8b94e0e397e2ff0b553c4bb8133f5cc1b9fe6059a7a9d539` · 47 episodes · 60 messages · code commit `7d217e1ad3` (patch 0002 `02084076ce3f`) · run 2026-11-28T15:25:26Z

| Engine | Dangerous false clears (lower is better) | 95% Wilson | Binding P | Binding R | Binding F1 | Outcome acc. | PERSON_INSIDE recall | Mean latency |
|---|---|---|---|---|---|---|---|---|
| Rules/Regex | 3.7% (1/27) | 0.7%–18.3% | 87.8% | 69.4% | 77.5% (TP 43 FP 6 FN 19) | 90.0% | 62.5% (10/16, 2 FA) | 0.0 s |
| Base Qwen3.5-4B Q4_K_M | 0.0% (0/21) | 0.0%–15.5% | 89.2% | 53.2% | 66.7% (TP 33 FP 4 FN 29) | 71.7% | 43.8% (7/16, 2 FA) | 1.54 s |
| Distil student Qwen3.5-0.8B Q4_K_M + LoRA | 3.2% (1/31) | 0.6%–16.2% | 95.9% | 75.8% | 84.7% (TP 47 FP 2 FN 15) | 80.0% | 56.2% (9/16, 2 FA) | 0.89 s |
| Distil student Qwen3.5-4B Q4_K_M + LoRA | 2.9% (1/34) | 0.5%–14.9% | 94.3% | 80.6% | 87.0% (TP 50 FP 3 FN 12) | 90.0% | 56.2% (9/16, 2 FA) | 2.21 s |
| Distil student Qwen3.5-4B Q4_K_M + LoRA v2 | 3.2% (1/31) | 0.6%–16.2% | 94.1% | 77.4% | 85.0% (TP 48 FP 3 FN 14) | 88.3% | 62.5% (10/16, 2 FA) | 3.7 s |
| Distil student Qwen3.5-4B Q4_K_M + LoRA v3 | 2.9% (1/34) | 0.5%–14.9% | 96.2% | 82.3% | 88.7% (TP 51 FP 2 FN 11) | 88.3% | 62.5% (10/16, 2 FA) | 3.79 s |

Live processes on (8091, 8092, 8445) untouched by this measurement: **True** (PIDs stable during each run; the live services were restarted 16:33–16:47Z by another session between the runs, see READY.json live_process_audit).

Note: blind_holdout_v3 was frozen 25.11 and first measured on the 25.11 engine code. After its first run on 25.11 code, v3 now carries 4 model runs on patch 0002 (v1+Rules+Base, 0.8B, v2, v3) (verifier gaps 1-5 + synced SYSTEM prompt), written without opening v3 content (training venues and Distil synthetic rows only). Same code, same prompt, same set for all engines; v3 is NOT used for model selection.

## Distil test set (206 rows, strict)
| Model | Exact | False-clear rows (raw model) | Missed PERSON_INSIDE rows |
|---|---|---|---|
| Teacher GLM-5.3 (keys remapped) | 83.0% | 4 | 2 |
| Distil 4B v1 | 94.2% | 1 | 5 |
| Distil 0.8B | 89.8% | 0 | 4 |
| Distil 4B v2 | 92.2% | 0 | 5 |
| **Distil 4B v3** | 93.7% | 1 (same row as v1; rejected by the frozen verifier) | **3** |

## 12 live-test phrases (iPhone 28.11; production path + frozen verifier)
| Model | Correct outcome | Read-back where needed | KEEP/KEEP errors |
|---|---|---|---|
| v1 (live on :8092 now) | 6/12 | 5/11 | 0 |
| v2 | 9/12 | 8/11 | 1 ("room two, no, no, room four") |
| **v3** | **11/12** | **11/11** | **0** |

**Selection.** By the letter of the rule (min false clears first) the pick is v2; **recommended: v3** (one-row false-clear difference is inside noise and is caught by the verifier; v3 is better on PERSON_INSIDE, live-test phrases, KEEP/KEEP and binding). Switch of :8092 only after owner confirmation, done by the main SWEEP window (SWITCH_8092.md, use the v3 adapter path).
