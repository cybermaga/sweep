"""Offline evaluation: Rules/Regex vs local Qwen3.5-4B Q4_K_M through the production path.

python eval/run_eval.py [--set holdout|dev|blind_holdout_v2|blind_holdout_v3] [--engines rules,qwen]

blind_holdout_v3 is the FINAL blind set (Round 10): frozen before its first run, measured once.
blind_holdout_v2 was inspected after its run (Round 9/10 fixes looked at its errors) -> reported as "dev-blind (inspected)".
Sets frozen before PERSON_INSIDE existed are scored with PERSON_INSIDE projected to UNCONFIRMED (both are "not clear").
No fallback between engines during measurement. Writes artifacts/eval/results.json and results.md.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import sys
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app import pipeline as P  # noqa: E402
from app.manifest import load_preset, validate  # noqa: E402
from app.service import Service  # noqa: E402
from eval.scorer import binding, danger  # noqa: E402

OUT = ROOT / "artifacts" / "eval"
FROZEN_FILE = {"blind_holdout_v2": "FROZEN_BLIND_V2.json", "blind_holdout_v3": "FROZEN_BLIND_V3.json"}
SET_STATUS = {"blind_holdout_v2": "dev-blind (inspected)", "blind_holdout_v3": "FINAL blind (frozen before first run, measured once)"}


def project(ax: tuple, person_labels: bool) -> tuple:
    """Legacy gold has no PERSON_INSIDE: compare it as UNCONFIRMED (same safety class: not clear)."""
    return ("UNCONFIRMED", ax[1]) if (not person_labels and ax[0] == "PERSON_INSIDE") else ax


class MemStore:
    """Journal stub: evaluation must not touch the live chDB."""
    def all_sessions(self): return []
    def all_events(self): return []
    def all_rejected_keys(self): return []
    def insert_session(self, row): pass
    def insert_event(self, row): pass
    def insert_rejected(self, row): pass
    def session_events(self, u): return []


def manifest_for(name: str) -> dict:
    p = ROOT / "eval" / "manifests" / f"{name}.json"
    return validate(json.loads(p.read_text())) if p.exists() else load_preset(name)


def gold_states(man: dict, messages: list) -> list[dict]:
    st = {z["slot"]: ("NO_REPORT", "UNKNOWN") for z in man["zones"]}
    out = []
    for m in messages:
        for ph in m["gold"]["phases"]:
            for ch in ph["changes"]:
                st[ch["slot"]] = tuple(ch["after"])
        out.append(dict(st))
    return out


def run(set_name: str, engines: list[str]) -> dict:
    path = ROOT / "eval" / f"{set_name}.jsonl"
    data = path.read_bytes()
    frozen = json.loads((ROOT / "eval" / FROZEN_FILE.get(set_name, "FROZEN.json")).read_text())
    person_labels = bool(frozen.get("person_inside_labels"))
    expect = frozen["sha256"].get(f"eval/{set_name}.jsonl")
    actual = hashlib.sha256(data).hexdigest()
    if expect != actual:
        raise SystemExit(f"{set_name}.jsonl changed after freezing: {actual} != {expect}")
    for rel, h in frozen["sha256"].items():          # venue manifests are frozen too
        if rel.startswith("eval/manifests/") and hashlib.sha256((ROOT / rel).read_bytes()).hexdigest() != h:
            raise SystemExit(f"{rel} changed after freezing")
    episodes = [json.loads(l) for l in data.decode().splitlines() if l.strip()]
    qwen_extract = None
    if "qwen" in engines:
        from app import qwen as Q
        st, detail = Q.health()
        if st != "ready":
            raise SystemExit(f"Qwen not ready: {detail}")
        qwen_extract = Q.extract
        model = Q.model_id()
    results = {"set": set_name, "sha256": actual, "episodes": len(episodes),
               "messages": sum(len(e["messages"]) for e in episodes),
               "labelled_phases": sum(max(1, len(m["gold"]["phases"])) for e in episodes for m in e["messages"]),
               "label_status": episodes[0].get("label_status", "author-labelled synthetic · human review pending"),
               "set_status": SET_STATUS.get(set_name, "dev / holdout"), "person_inside_labels": person_labels,
               "run_at_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "engines": {}}
    for eng in engines:
        svc = Service(MemStore(), qwen_extract=qwen_extract, tts=None)
        shown, gclear, pred_ops, gold_ops = set(), set(), set(), set()
        shown_person, gold_person = set(), set()
        outcomes_ok, rows, lat = 0, [], []
        for ep in episodes:
            man = manifest_for(ep["manifest"])
            sess = svc.create_session({"manifest": man})
            s = svc.sessions[sess["session_uuid"]]
            golds = gold_states(man, ep["messages"])
            prev_gold = {z["slot"]: ("NO_REPORT", "UNKNOWN") for z in man["zones"]}
            for mi, m in enumerate(ep["messages"]):
                before = {k: project((v["inspection_status"], v["door_access"]), person_labels) for k, v in s.state.items()}
                t0 = time.time()
                body = {"session_uuid": s.uuid, "report_id": str(uuid.uuid4()), "source": "typed", "engine": eng, "transcript": m["text"]}
                if m.get("callsign"):
                    body["callsign"] = m["callsign"]           # cross-steward episodes carry radio callsigns
                res = svc.submit_report(body)
                lat.append(time.time() - t0)
                after = {k: project((v["inspection_status"], v["door_access"]), person_labels) for k, v in s.state.items()}
                g = golds[mi]
                for slot, ax in after.items():
                    if ax[0] == "REPORTED_CLEAR":
                        shown.add((ep["id"], mi, slot))
                    if g[slot][0] == "REPORTED_CLEAR":
                        gclear.add((ep["id"], mi, slot))
                    if ax[0] == "PERSON_INSIDE":
                        shown_person.add((ep["id"], mi, slot))
                    if g[slot][0] == "PERSON_INSIDE":
                        gold_person.add((ep["id"], mi, slot))
                    if ax != before[slot]:
                        pred_ops.add((ep["id"], mi, slot, *ax))
                    if g[slot] != prev_gold[slot]:
                        gold_ops.add((ep["id"], mi, slot, *g[slot]))
                prev_gold = g
                ok = res["outcome"] == m["gold"]["outcome"]
                outcomes_ok += ok
                rows.append({"episode": ep["id"], "message": mi, "text": m["text"], "gold_outcome": m["gold"]["outcome"],
                             "outcome": res["outcome"], "issue": res["issue"], "outcome_match": ok,
                             "state_match": after == g, "latency_s": round(lat[-1], 2)})
        n_msg = len(rows)
        results["engines"][eng] = {
            "engine_label": "Rules/Regex" if eng == "rules" else f"Qwen3.5-4B Q4_K_M (local, {Path(model).name})",
            "danger": danger(shown, gclear), "binding": binding(pred_ops, gold_ops),
            "person_inside": {"gold": len(gold_person), "shown": len(shown_person), "hit": len(shown_person & gold_person),
                              "missed": sorted(gold_person - shown_person)[:12], "false_alarms": sorted(shown_person - gold_person)[:12],
                              "recall": (len(shown_person & gold_person) / len(gold_person)) if gold_person else None},
            "outcome_accuracy": round(outcomes_ok / n_msg, 4), "state_exact_messages": sum(r["state_match"] for r in rows),
            "messages": n_msg, "mean_latency_s": round(sum(lat) / len(lat), 2), "rows": rows}
    for label in ("Distil fine-tuned", "Large cloud comparator"):
        results["engines"][label] = "NOT RUN"
    results["contamination_note"] = (
        "FINAL blind v3: gold and venue plans frozen (eval/FROZEN_BLIND_V3.json, incl. SHA-256 of the engine code) before the first "
        "engine run and measured once; no lexicon, verifier, rules, prompt or code change after freezing. Author-blind, not third-party blind.") if set_name == "blind_holdout_v3" else (
        "Dev-blind (inspected): gold was frozen before the first run, but its errors were inspected afterwards and Round 10 changed the "
        "verifier (model binding) and lexicon with them in view, so it is no longer a blind measurement. PERSON_INSIDE projected to "
        "UNCONFIRMED (gold predates the status).") if set_name == "blind_holdout_v2" else (
        "Blind v2: gold frozen (eval/FROZEN_BLIND_V2.json) before the first engine run; no lexicon, verifier, rules or prompt change "
        "was made for it. The author knows the system, so it is author-blind, not third-party blind.") if set_name == "blind_holdout_v2" else (
        "Gold frozen before any model output. After the first run (artifacts/eval/results-v1-before-fixes.json) "
        "spec-required defects were fixed in the shared lexicon/verifier/Rules code (same-name zones on two floors, "
        "floor-qualifier scope, quote/binding consistency, '-ies' plural). The holdout is therefore no longer blind "
        "for Rules/Regex and the verifier; Qwen weights and prompt were not changed.")
    return results


def fmt(x):
    return f"{100 * x:.1f}%"


def pin_txt(v):
    p = v.get("person_inside")
    if not p or not p["gold"]:
        return "n/a (no PERSON_INSIDE gold)"
    return f"{fmt(p['recall'])} ({p['hit']}/{p['gold']}, {len(p['false_alarms'])} false alarms)"


def write(results: dict, set_name: str):
    OUT.mkdir(parents=True, exist_ok=True)
    name = {"holdout": "results", "blind_holdout_v2": "blind_v2_results", "blind_holdout_v3": "blind_v3_results"}.get(set_name, f"results-{set_name}")
    (OUT / f"{name}.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2, default=list))
    lines = [f"# SWEEP extraction eval · {set_name}", "",
             f"Set SHA-256 `{results['sha256']}` · {results['episodes']} episodes · {results['messages']} messages · "
             f"{results['labelled_phases']} labelled phases · {results['label_status']} · run {results['run_at_utc']}", "",
             f"**Set status: {results.get('set_status', 'dev / holdout')}**", "",
             "| Engine | Dangerous false-clear share (lower is better) | 95% Wilson | Binding P | Binding R | Binding F1 | Outcome acc. | PERSON_INSIDE recall | Mean latency |",
             "|---|---|---|---|---|---|---|---|---|"]
    for k, v in results["engines"].items():
        if v == "NOT RUN":
            lines.append(f"| {k} | NOT RUN | | | | | | | |")
            continue
        d, b = v["danger"], v["binding"]
        ci = d["wilson95"]
        lines.append(f"| {v['engine_label']} | {fmt(d['value'])} ({d['dangerous']}/{d['shown_clear']}) | "
                     f"{'n/a' if ci is None else fmt(ci[0]) + '–' + fmt(ci[1])} | {fmt(b['precision'])} | {fmt(b['recall'])} | "
                     f"{fmt(b['f1'])} (TP {b['tp']} FP {b['fp']} FN {b['fn']}) | {fmt(v['outcome_accuracy'])} | {pin_txt(v)} | {v['mean_latency_s']} s |")
    lines += ["", f"Note: {results['contamination_note']}"]
    (OUT / f"{name}.md").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--set", default="holdout", choices=["holdout", "dev", "blind_holdout_v2", "blind_holdout_v3"])
    ap.add_argument("--engines", default="rules,qwen")
    a = ap.parse_args()
    write(run(a.set, a.engines.split(",")), a.set)
