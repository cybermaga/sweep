"""Honest Distil Labs status: active only when the model served on :8092 is the Distil LoRA; otherwise the verified
blind_holdout_v3 receipt (artifacts/eval/distil_blind_v3_ready.json) is reported as a measurement, not as a running model."""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RECEIPT = ROOT / "artifacts" / "eval" / "distil_blind_v3_ready.json"


def measured() -> dict | None:
    try:
        d = json.loads(RECEIPT.read_text())
        m = d["metrics"]
        pick = lambda pre: next(v for k, v in m.items() if k.startswith(pre))   # noqa: E731
        st, base, rules = pick("Distil"), pick("Base"), pick("Rules")
        return {"set": d.get("set"), "set_sha256": d.get("set_sha256"), "episodes": d.get("episodes"), "messages": d.get("messages"),
                "run": d.get("run_finished_utc"), "f1": st["binding"]["f1"], "precision": st["binding"]["precision"], "recall": st["binding"]["recall"],
                "outcome": st.get("outcome_accuracy"), "danger": st["danger"]["value"], "base_f1": base["binding"]["f1"], "rules_f1": rules["binding"]["f1"],
                "base_danger": base["danger"]["value"]}
    except (OSError, ValueError, KeyError, StopIteration):
        return None


def status(model_label: str | None) -> dict:
    m = measured()
    line = (f"{m['f1'] * 100:.1f}% binding F1 vs {m['base_f1'] * 100:.1f}% base on {m['set']}" if m else None)
    if model_label and "distil" in model_label.lower():
        return {"state": "ready", "model": model_label, "measured": m,
                "detail": "Active: fine-tuned Qwen3.5-4B Distil LoRA" + (f" · {line}" if line else "")}
    if m:
        return {"state": "measured", "model": model_label, "measured": m,
                "detail": f"Distil LoRA measured: {line}; the adapter is not loaded in this process (model: {model_label or 'none'})"}
    return {"state": "planned", "model": model_label, "measured": None, "detail": "no Distil student measured or loaded in this build"}
