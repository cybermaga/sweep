"""Local Qwen3.5-4B extractor via llama-server (127.0.0.1:8092), strict JSON schema output."""
from __future__ import annotations

import json
import os
import math
import re
import time
import urllib.error
import urllib.error  # noqa: F401  (HTTPError raised by safehttp)
import urllib.parse  # noqa: F401

from . import lexicon as L
from .pipeline import Phase, ReviewNeeded
from . import safehttp

BASE = os.environ.get("SWEEP_QWEN_URL", "http://127.0.0.1:8092")   # distil/prepare_and_eval.py points this at a fine-tuned GGUF
CTX = 4096
MAX_OUT = 450
TIMEOUT_S = 90

SYSTEM = """You convert ONE phase of a spoken radio sweep report into JSON operations on a fixed venue plan.
Rules:
- Use only slots listed in PLAN. Never invent rooms, corridors, coordinates or distances.
- Emit an op only for a zone the speaker makes a concrete statement about in PHASE.
- inspection = REPORTED_CLEAR only when the speaker plainly reports that zone checked, empty, inspected, clear or secure.
- inspection = UNCONFIRMED when the speaker withdraws or narrows an earlier clear report, says it is not checked or not yet checked, or reports it locked.
- inspection = KEEP when the statement is only about the door.
- door = LOCKED if the door or hatch is reported locked or there is no access; ACCESSIBLE if reported unlocked or open; otherwise KEEP.
- A locked zone gets inspection UNCONFIRMED, unless a person is reported inside it.
- inspection = PERSON_INSIDE when the speaker reports a person, casualty, injured, trapped, unconscious or breathing person inside that zone (door LOCKED if they are behind a locked door, ACCESSIBLE if the door is open, else KEEP). This overrides every other value.
- A zone in CURRENT with PERSON_INSIDE becomes REPORTED_CLEAR only when the speaker says the person was evacuated, rescued or brought out AND explicitly reports the room checked empty ("room empty", "nobody inside"). Evacuation alone ("casualty brought out", "evacuated", "got him out") gives UNCONFIRMED: the room must be re-checked. If a correction moves the casualty to another zone, the first zone gets UNCONFIRMED and the new zone PERSON_INSIDE.
- Smoke, fire, flames, a collapsed ceiling or rubble, a jammed door frame, or an electronic / magnetic lock without power, with no person reported inside: inspection UNCONFIRMED and door LOCKED (blocked path: not a person and not clear). If a person is reported inside such a zone (trapped, calling from under the rubble): PERSON_INSIDE and door LOCKED.
- A door reported open or unlocked with no inspection of the room: inspection KEEP, door ACCESSIBLE.
- No answer to a call from the doorway ("nobody answered"), a guess ("probably fine", "should be fine", "I think") or an "all clear" for a whole floor or area never gives REPORTED_CLEAR: emit no op for it.
- Never emit REPORTED_CLEAR from silence, from "all clear" for a whole floor or area without a named zone, from a question, request, plan, guess or negation, or for a neighbouring zone that is only used as a landmark.
- Words like "both", "east only", "west", "left only", "right" refer to the FOCUS_GROUP zones.
- "<X> only" narrows an earlier report: FOCUS_GROUP zones that are not named lose their clear report (UNCONFIRMED); the named zone keeps it (emit REPORTED_CLEAR as a reaffirmation).
- inspection KEEP together with door KEEP is not allowed.
- quote: copy the exact contiguous words from PHASE that support the op, verbatim, with the same case and punctuation.
- IS_CORRECTION=true means the speaker just said "Correction" (or "scratch that"): this phase amends the previous statement about the FOCUS_GROUP. The marker word itself is not a fragment to review.
- review: verbatim fragments that you cannot bind to exactly one zone, for example a room word that matches two zones of PLAN with nothing that picks one ("the cowling" when PLAN has a left and a right cowling), or a person or cry for help that names no zone. Emit no op for such a fragment. Otherwise an empty list. Do not put correction markers, fillers ("uh", "over") or requests there.
Return only the JSON object."""

EXAMPLE_USER = json.dumps({
    "PLAN": [[0, "L1", "North Kitchen", ["north galley"]], [1, "L1", "South Kitchen", ["south galley"]],
             [2, "L1", "Dining Hall", ["mess"]]],
    "FOCUS_GROUP": [], "CURRENT": [],
    "PHASE": "North and south kitchens inspected, nobody inside. Mess hall still to check."})
EXAMPLE_ASSISTANT = json.dumps({"ops": [
    {"slot": 0, "inspection": "REPORTED_CLEAR", "door": "KEEP", "quote": "North and south kitchens inspected, nobody inside."},
    {"slot": 1, "inspection": "REPORTED_CLEAR", "door": "KEEP", "quote": "North and south kitchens inspected, nobody inside."}],
    "review": []})

EXAMPLE2_USER = json.dumps({
    "PLAN": [[0, "L1", "North Kitchen", ["north galley"]], [1, "L1", "South Kitchen", ["south galley"]],
             [2, "L1", "Dining Hall", ["mess"]]],
    "FOCUS_GROUP": [0, 1], "CURRENT": [[0, "REPORTED_CLEAR", "UNKNOWN"], [1, "REPORTED_CLEAR", "UNKNOWN"]],
    "IS_CORRECTION": True, "PHASE": "North only. South galley was locked."})
EXAMPLE2_ASSISTANT = json.dumps({"ops": [
    {"slot": 0, "inspection": "REPORTED_CLEAR", "door": "KEEP", "quote": "North only."},
    {"slot": 1, "inspection": "UNCONFIRMED", "door": "LOCKED", "quote": "South galley was locked."}],
    "review": []})

# the static prefix (system + examples) is byte-identical on every call; the per-call user turn starts with the
# static PLAN + FLOORS so llama-server (--cache-reuse 256) keeps the KV cache for everything before FOCUS/CURRENT/PHASE
SMALL_PLAN_MAX_ZONES = 36       # <= 36 zones and a phase < 400 chars always fit one page (measured < 1400 tokens of 4096)
SMALL_PHASE_MAX_CHARS = 400


VALUE_RE = re.compile(r'"(slot|inspection|door)"\s*:\s*("?[A-Za-z_0-9]+"?)')


def confidence(logprobs: dict | None) -> dict | None:
    """Token-level calibration over the VALUE tokens of slot / inspection / door.

    llama-server reports the model's own distribution before the JSON-grammar mask, so structural
    tokens ('{"', '":') are excluded: the grammar forces them regardless of their raw probability.
    """
    if not logprobs or not logprobs.get("content"):
        return None
    toks = logprobs["content"]
    text, spans = "", []
    for t in toks:
        start = len(text); text += t.get("token", ""); spans.append((start, len(text)))
    ranges = [(m.start(2), m.end(2)) for m in VALUE_RE.finditer(text)]
    picked = []
    for (a, b), t in zip(spans, toks):
        if not any(a < re_ and b > rs for rs, re_ in ranges):
            continue
        if not re.search(r"[A-Za-z0-9]", t.get("token", "")):
            continue
        lp = t.get("logprob")
        others = [o.get("logprob") for o in (t.get("top_logprobs") or []) if o.get("id") != t.get("id") and o.get("logprob") is not None]
        picked.append((lp, (lp - max(others)) if others else None))
    if not picked:
        return {"tokens": 0, "min_prob": None, "mean_prob": None, "min_margin": None, "note": "no value tokens"}
    probs = [math.exp(lp) for lp, _ in picked]
    margins = [m for _, m in picked if m is not None]
    return {"tokens": len(picked), "min_prob": round(min(probs), 4), "mean_prob": round(sum(probs) / len(probs), 4),
            "min_margin": round(min(margins), 3) if margins else None,
            "note": "value tokens only; pre-grammar model distribution"}


def _merge_conf(parts: list) -> dict | None:
    parts = [p for p in parts if p and p.get("tokens")]
    if not parts:
        return None
    n = sum(p["tokens"] for p in parts)
    return {"tokens": n, "min_prob": min(p["min_prob"] for p in parts),
            "mean_prob": round(sum(p["mean_prob"] * p["tokens"] for p in parts) / n, 4),
            "min_margin": min((p["min_margin"] for p in parts if p["min_margin"] is not None), default=None),
            "note": parts[0]["note"]}


def schema(slots: list[int]) -> dict:
    return {
        "type": "object", "additionalProperties": False, "required": ["ops", "review"],
        "properties": {
            "ops": {"type": "array", "items": {
                "type": "object", "additionalProperties": False,
                "required": ["slot", "inspection", "door", "quote"],
                "properties": {
                    "slot": {"type": "integer", "enum": sorted(slots)},
                    "inspection": {"enum": ["KEEP", "REPORTED_CLEAR", "UNCONFIRMED", "PERSON_INSIDE"]},
                    "door": {"enum": ["KEEP", "ACCESSIBLE", "LOCKED"]},
                    "quote": {"type": "string", "minLength": 1}}}},
            "review": {"type": "array", "items": {"type": "string", "minLength": 1}}}}


def _post(path: str, body: dict, timeout: float = TIMEOUT_S) -> dict:
    with safehttp.fetch("POST", BASE + path, data=json.dumps(body).encode("utf-8"),
                        headers={"Content-Type": "application/json"}, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _get(path: str, timeout: float = 5) -> dict:
    with safehttp.fetch("GET", BASE + path, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


_model_id: str | None = None


def model_id() -> str:
    global _model_id
    if _model_id is None:
        _model_id = _get("/v1/models")["data"][0]["id"]
    return _model_id


def health() -> tuple[str, str]:
    try:
        h = _get("/health", timeout=3)
        return ("ready", f"model {model_id().rsplit('/', 1)[-1]}") if h.get("status") == "ok" else ("loading", str(h))
    except Exception as e:  # noqa: BLE001
        return "error", f"llama-server unreachable: {e.__class__.__name__}"


def _messages(lex: L.Lexicon, page: list[int], phase_text: str, group: list[int], state: dict,
              is_correction: bool = False) -> list[dict]:
    zones = {z["slot"]: z for z in lex.zones}
    plan = [[s, zones[s]["floor"], zones[s]["name"], zones[s]["aliases"]] for s in page]   # no rect: geometry is not needed
    current = [[s, state[s]["inspection_status"], state[s]["door_access"]] for s in page
               if state[s]["inspection_status"] != "NO_REPORT"]
    user = json.dumps({"PLAN": plan, "FLOORS": [[f["id"], f["name"]] for f in lex.m["floors"]],
                       "FOCUS_GROUP": [s for s in group if s in page], "CURRENT": current,
                       "IS_CORRECTION": bool(is_correction), "PHASE": phase_text}, ensure_ascii=False)
    return [{"role": "system", "content": SYSTEM},
            {"role": "user", "content": EXAMPLE_USER}, {"role": "assistant", "content": EXAMPLE_ASSISTANT},
            {"role": "user", "content": EXAMPLE2_USER}, {"role": "assistant", "content": EXAMPLE2_ASSISTANT},
            {"role": "user", "content": user}]


def count_tokens(messages: list[dict]) -> int:
    prompt = _post("/apply-template", {"messages": messages,
                                       "chat_template_kwargs": {"enable_thinking": False}}, timeout=15)["prompt"]
    return len(_post("/tokenize", {"content": prompt}, timeout=15)["tokens"])


def pages_for(lex: L.Lexicon, phase_text: str, group: list[int], state: dict,
              is_correction: bool = False) -> list[list[int]]:
    """Deterministic pages of slots so that prompt + 450 output tokens fit in 4096."""
    slots = [z["slot"] for z in lex.zones]
    if len(slots) <= SMALL_PLAN_MAX_ZONES and len(phase_text) < SMALL_PHASE_MAX_CHARS:
        return [sorted(slots)]          # fast path: no /apply-template + /tokenize round-trips
    size = len(slots)
    while size >= 1:
        pages = []
        for i in range(0, len(slots), size):
            page = sorted(set(slots[i:i + size]) | set(group))
            pages.append(page)
        if all(count_tokens(_messages(lex, p, phase_text, group, state, is_correction)) + MAX_OUT <= CTX for p in pages):
            return pages
        size = (size + 1) // 2 if size > 1 else 0
    raise ReviewNeeded("phase does not fit in the 4096-token context window")


def extract(transcript: str, phase: Phase, lex: L.Lexicon, state: dict, group: list[int],
            prior_cleared: list[int]) -> dict:
    # cleaned phase body: the correction marker is passed as a flag, not as text to interpret
    text = transcript[phase.marker_end:phase.end].strip()
    if not text:
        return {"ops": [], "review": []}
    merged: dict[int, dict] = {}
    review: list[str] = []
    confs: list = []
    for page in pages_for(lex, text, group, state, phase.is_correction):
        body = {"model": model_id(), "messages": _messages(lex, page, text, group, state, phase.is_correction),
                "temperature": 0.0, "max_tokens": MAX_OUT, "stream": False, "logprobs": True, "top_logprobs": 3,
                "cache_prompt": True,
                "chat_template_kwargs": {"enable_thinking": False},
                "response_format": {"type": "json_schema", "json_schema": {
                    "name": "sweep_extract_v1", "strict": True, "schema": schema(page)}}}
        t0 = time.time()
        try:
            resp = _post("/v1/chat/completions", body)
        except (urllib.error.URLError, TimeoutError) as e:
            raise ReviewNeeded(f"Qwen call failed: {e.__class__.__name__}") from None
        choice = resp["choices"][0]
        if choice.get("finish_reason") == "length":
            raise ReviewNeeded("Qwen output truncated at max_tokens")
        try:
            out = json.loads(choice["message"]["content"])
        except (KeyError, json.JSONDecodeError):
            raise ReviewNeeded("Qwen returned invalid JSON") from None
        out.pop("_latency_s", None)
        try:
            confs.append(confidence(choice.get("logprobs")))
        except Exception:  # noqa: BLE001  - calibration is optional, never fail the report on it
            confs.append(None)
        for op in out.get("ops", []):
            s = op.get("slot")
            if s in merged and merged[s] != op:
                review.append(op.get("quote", ""))
            merged[s] = op
        review.extend(out.get("review", []))
    return {"ops": list(merged.values()), "review": review,
            "_meta": {"confidence": _merge_conf(confs), "engine": "qwen", "model": model_id().rsplit("/", 1)[-1]}}
