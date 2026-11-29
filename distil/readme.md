# Distil local model evidence

This directory contains lightweight documentation and deployment/evaluation metadata only. Model weights, credentials and training datasets are excluded.

The user-provided training reference is dataset `ab8909bb…`, **3,115 rows**. Platform judge results are **94.17%** for Qwen3.5-4B LoRA and **89.32%** for Qwen3.5-0.8B LoRA. These platform figures are reported metrics; a platform receipt is required to independently reproduce their provenance. They are not the local blind F1 metric.

The local evidence is [the evaluation table](../artifacts/eval/distil_blind_v3_results.md) and [the 4B evaluation receipt](../artifacts/eval/distil_blind_v3_ready.json). The frozen blind set contains 47 episodes / 60 messages; its SHA-256 is `9ae3e130c418154b8b94e0e397e2ff0b553c4bb8133f5cc1b9fe6059a7a9d539`.

| Model | Local binding F1 | Mean latency | Dangerous false clears |
|---|---:|---:|---:|
| Base Qwen3.5-4B Q4_K_M | 66.7% | 1.54 s | 0 / 21 |
| Distil Qwen3.5-4B LoRA v1 | 87.0% | 2.21 s | 1 / 34 |
| Distil Qwen3.5-4B LoRA v2 | 85.0% | 3.70 s* | 1 / 31 |
| **Distil Qwen3.5-4B LoRA v3 (deployed)** | **88.7%** | 3.79 s* | 1 / 34 |
| Distil Qwen3.5-0.8B LoRA | 84.7% | 0.89 s | 1 / 31 |

The deployed model is **Distil 4B v3** (Distil job `d2183b61…`, dataset `a2b63449…`, 3,655 train rows; adapter sha256 `a3d8b140…`), owner-confirmed on 29.11. It was selected on the Distil test set (206 rows: missed PERSON_INSIDE 3 vs 5 for v1; 1 raw false-clear row, the same row as v1, rejected by the frozen verifier) and on the 12 live-test phrases of 28.11 (11/12 correct vs 6/12 for v1), not on blind v3. blind_holdout_v3 now carries several model runs on patch 0002; its episode texts were never opened. \*v2/v3 latency was measured later under other load and is not comparable with v1. The small sample and observed false clears prevent a claim of guaranteed safety. Read-back and coordinator approval remain required.

## Training and evaluation boundaries

Keep training examples separate from the frozen evaluation holdouts. Record dataset identity, exact prompt, base-model identity, adapter digest, training-job receipt and evaluation-code revision for each new run. The historical training hyperparameters are not present in this lightweight package; `config.json` is deployment/evaluation metadata, not an invented training recipe.

Use the existing loopback llama-server when available. SWEEP reads its endpoint from `SWEEP_QWEN_URL` (default `http://127.0.0.1:8092`). The deployed alias is `Qwen3.5-4B-Distil-LoRA-v3` (adapter `sweep-distil-4b-v3-lora-f16.gguf`, not in git); the UI reports the model actually served. Do not start a duplicate server or treat an alias alone as a model-integrity receipt.

No model is retrained or re-evaluated by this UI polish task. Preserve the original holdouts and source receipts.
