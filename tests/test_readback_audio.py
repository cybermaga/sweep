"""The spoken read-back route is token-scoped, relayed by the receiver allowlist, and never exposes another report."""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def test_readback_audio_is_on_the_receiver_post_allowlist_only():
    rx = (ROOT / "app/receiver_server.py").read_text()
    assert '"/api/field/readback-audio"' in rx.split("FIELD_POST = {", 1)[1].split("}", 1)[0]
    assert '"/api/field/readback-audio"' not in rx.split("FIELD_GET = {", 1)[1].split("}", 1)[0]


def test_readback_audio_reuses_the_speakers_own_report_check_and_bounds_input():
    src = (ROOT / "app/server.py").read_text()
    i = src.index('if p == "/api/field/readback-audio"'); block = src[i:i + 2600]
    assert 'SERVICE.inbox.auth(self.headers.get("X-Field-Token"))' in block and "self._body(limit=512)" in block
    assert "SERVICE.inbox.mine(auth, b[\"report_id\"])" in block          # token + same device, exactly like /api/field/mine
    assert "text[:240]" in block and "1_500_000" in block


def test_phone_unlocks_audio_on_touch_and_never_parses_html():
    js = (ROOT / "web/receiver/ptt.js").read_text()
    assert "document.addEventListener('pointerdown', unlockSpeech" in js and "api/field/readback-audio" in js
    assert "innerHTML" not in js.split("function speakReadback", 1)[1].split("let rbFor", 1)[0]
