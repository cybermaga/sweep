# SWEEP · blind_holdout_v3 · Rules vs Base 4B vs Distil students (one frozen revision)

Set SHA-256 `9ae3e130c418154b8b94e0e397e2ff0b553c4bb8133f5cc1b9fe6059a7a9d539` · 47 episodes · 60 messages · code commit `7d217e1ad3` (patch 0002 `02084076ce3f`) · run 2026-11-28T15:25:26Z

| Engine | Dangerous false clears (lower is better) | 95% Wilson | Binding P | Binding R | Binding F1 | Outcome acc. | PERSON_INSIDE recall | Mean latency |
|---|---|---|---|---|---|---|---|---|
| Rules/Regex | 3.7% (1/27) | 0.7%–18.3% | 87.8% | 69.4% | 77.5% (TP 43 FP 6 FN 19) | 90.0% | 62.5% (10/16, 2 FA) | 0.0 s |
| Base Qwen3.5-4B Q4_K_M | 0.0% (0/21) | 0.0%–15.5% | 89.2% | 53.2% | 66.7% (TP 33 FP 4 FN 29) | 71.7% | 43.8% (7/16, 2 FA) | 1.54 s |
| Distil student Qwen3.5-4B Q4_K_M + LoRA | 2.9% (1/34) | 0.5%–14.9% | 94.3% | 80.6% | 87.0% (TP 50 FP 3 FN 12) | 90.0% | 56.2% (9/16, 2 FA) | 2.21 s |

Live processes on (8091, 8092, 8445) untouched: **True**.

Note: blind_holdout_v3 was frozen 25.11 and first measured on the 25.11 engine code. This is a SECOND measurement, on patch 0002 (verifier gaps 1-5 + synced SYSTEM prompt), written without opening v3 content (training venues and Distil synthetic rows only). Same code, same prompt, same set for all three engines.
