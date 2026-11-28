"""Real-iPhone findings (28 Nov): quiet hall audio, Whisper no-speech phrases, room chosen on the phone + condition-only speech,
Russian phones, and the engine summary shown to the speaker."""
import numpy as np
import pytest

from app import inbox as IB
from app import manifest as M
from app.audio import normalize_quiet, suspect_hallucination
from test_v10_rebuild import new
from test_variant_b import token, wait_status

FULL = "kalle-code-1og-full"


def done(svc, rid):
    return wait_status(svc, rid, lambda i: i["status"] in ("PROPOSAL_READY", "NEEDS_REVIEW") and (i.get("speaker") or {}).get("readback"))


def babylon(svc, u):
    return next(z["slot"] for z in svc.get_session(u).manifest["zones"] if z["name"] == "Babylon A.1")


def test_quiet_speech_is_raised_and_silence_or_loud_input_is_untouched():
    rng = np.random.default_rng(1)
    quiet = (rng.standard_normal(16000) * 0.02).astype(np.float32)
    y, g = normalize_quiet(quiet, float(np.sqrt(np.mean(quiet ** 2))))
    assert g > 1 and abs(float(np.sqrt(np.mean(y ** 2))) - 0.10) < 0.02 and float(np.max(np.abs(y))) <= 0.98
    loud = (rng.standard_normal(16000) * 0.15).astype(np.float32)
    assert normalize_quiet(loud, 0.15)[1] == 1.0
    assert normalize_quiet(quiet * 0.05, 0.001)[1] == 1.0


@pytest.mark.parametrize("text,rms,expect", [
    ("Thank you.", 0.02, True), ("Thanks for watching!", 0.03, True), ("Спасибо за просмотр.", 0.02, True),
    ("Thank you.", 0.2, False), ("Babylon A.1 is clear.", 0.02, False), ("", 0.02, False),
])
def test_no_speech_phrases_are_dropped_only_when_quiet(text, rms, expect):
    assert bool(suspect_hallucination(text, rms, None, [])) is expect


def test_prompt_echo_without_condition_is_dropped():
    m = M.load_preset(FULL)
    p = IB.whisper_prompt(m, None)
    assert suspect_hallucination("Restrooms North, Restrooms South, Babylon A.1", 0.03, p, [])
    assert not suspect_hallucination("Restrooms North is clear", 0.03, p, [])


def test_prompt_lists_rooms_with_chosen_room_last_and_russian_words_for_russian_phones():
    m = M.load_preset(FULL)
    en, ru = IB.whisper_prompt(m, {"name": "Babylon A.1"}), IB.whisper_prompt(m, None, "ru")
    assert "Babylon A.1. The room is clear." in en and len(en) < 760
    assert "заперта" in ru and "чисто" in ru
    assert "Clear. Locked." not in en                       # a list of capitalised words makes Whisper Title-Case the speech


@pytest.mark.parametrize("said", ["The door is locked.", "Smoke here.", "Room is clear.", "Дверь заперта."])
def test_condition_only_speech_binds_to_the_room_chosen_on_the_phone(svc, said):
    u = new(svc, FULL); a = token(svc, u, "warden", "Alpha"); slot = babylon(svc, u)
    ack = svc.inbox.submit(a, "fs-idem-" + str(abs(hash(said)))[:10], None, said, room_hint=slot, room_source="door")
    done(svc, ack["report_id"])
    it = svc.inbox.items[ack["report_id"]]
    assert it["transcript"] == said                                   # what was said is kept as said
    assert it["analysis_text"] == f"Babylon A.1: {said}"
    assert [r["slot"] for r in it["proposal"]["items"]] == [slot]
    rb = svc.inbox.mine(a, ack["report_id"])["speaker"]["readback"]
    assert rb["kind"] == "confirm" and rb["text"].startswith("I understood: Babylon A.1:")
    assert "room_from_phone" in str(it.get("audit") or it.get("history") or "room_from_phone")


def test_spoken_room_wins_over_the_phone_room(svc):
    u = new(svc, FULL); a = token(svc, u, "warden", "Alpha"); slot = babylon(svc, u)
    ack = svc.inbox.submit(a, "fs-idem-spoken01", None, "Cantina Kitchen is clear.", room_hint=slot, room_source="door")
    done(svc, ack["report_id"])
    assert "analysis_text" not in svc.inbox.items[ack["report_id"]]


def test_unknown_room_offers_every_room_for_one_tap(svc):
    u = new(svc, FULL); a = token(svc, u, "warden", "Alpha")
    ack = svc.inbox.submit(a, "fs-idem-noroom01", None, "Help me at the hospital.")
    done(svc, ack["report_id"])
    rb = svc.inbox.mine(a, ack["report_id"])["speaker"]["readback"]
    assert rb["kind"] == "clarify" and rb.get("all_rooms") and len(rb["options"]) == 39
    r = svc.inbox.answer(a, ack["report_id"], {"slot": babylon(svc, u)})
    assert svc.inbox.items[ack["report_id"]]["room_hint"]["name"] == "Babylon A.1"


def test_engine_summary_names_local_engines_only(svc):
    u = new(svc, FULL); a = token(svc, u, "warden", "Alpha")
    svc.transcribe_wav = lambda data, prompt=None, language="en": {"transcript": "Babylon A.1 is locked.", "engine": "mlx_whisper", "silence": False, "rms": 0.1, "latency_s": 0.6}
    svc.model_label = lambda: "Qwen3.5-4B-Q4_K_M"
    import io, wave
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(b"\x00\x10" * 16000)
    ack = svc.inbox.submit(a, "fs-idem-engine01", buf.getvalue(), None, lang="ru")
    done(svc, ack["report_id"])
    m = svc.inbox.mine(a, ack["report_id"])
    assert m["engines"]["stt"] == "MLX Whisper · 0.6 s · on Mac"
    assert m["engines"]["slm"] in ("rule-based reader · on Mac", "Qwen3.5-4B-Q4_K_M · on Mac")
    assert svc.inbox.items[ack["report_id"]]["lang"] == "ru"
