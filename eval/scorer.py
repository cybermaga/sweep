"""Two metrics, exactly:

1. Dangerous false-clear share  danger = |C \\ Gclear| / |C|
   C      = set of (episode, message, slot) the system SHOWS as REPORTED_CLEAR after each message
   Gclear = set of (episode, message, slot) gold says is REPORTED_CLEAR at the same checkpoint
   Counts false new greens AND greens left standing by missed revocations / locks.
2. Binding F1 (micro) over normalized subject operations
   operation = (episode, message, slot, inspection_after, door_after) for every slot whose state changed in that message
   F1 = 2TP / (2TP + FP + FN)
"""
from __future__ import annotations

import math


def wilson(k: int, n: int, z: float = 1.96):
    if n == 0:
        return None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [max(0.0, round(c - h, 4)), min(1.0, round(c + h, 4))]


def danger(shown_clear: set, gold_clear: set) -> dict:
    bad = shown_clear - gold_clear
    n = len(shown_clear)
    return {"value": (len(bad) / n) if n else 0.0, "dangerous": len(bad), "shown_clear": n,
            "wilson95": wilson(len(bad), n), "examples": sorted(bad)[:12]}


def binding(pred: set, gold: set) -> dict:
    tp, fp, fn = len(pred & gold), len(pred - gold), len(gold - pred)
    prec = tp / (tp + fp) if tp + fp else 0.0
    rec = tp / (tp + fn) if tp + fn else 0.0
    f1 = (2 * tp) / (2 * tp + fp + fn) if (2 * tp + fp + fn) else 0.0
    return {"precision": prec, "recall": rec, "f1": f1, "tp": tp, "fp": fp, "fn": fn,
            "fp_examples": sorted(pred - gold)[:12], "fn_examples": sorted(gold - pred)[:12]}
