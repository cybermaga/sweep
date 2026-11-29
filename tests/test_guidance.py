"""'Where can I move right now?' (POST /api/field/guidance) and visitor privacy in approved_state."""
import json
from pathlib import Path

from app import guidance as G
from test_v10_rebuild import new
from test_variant_b import token

ROOT = Path(__file__).resolve().parent.parent
FORBIDDEN = ("transcript", "audio", "device_id", "callsign", "proposal", "reports", "items")


def _route_through(svc, s):
    """A room whose route to an exit crosses at least one intermediate room."""
    for z in s.manifest["zones"]:
        r = G.build(svc, s, z["slot"], "en", "warden")
        if len(r["path_rooms"]) >= 3:
            return z["slot"], r
    raise AssertionError("no multi-room route on this venue")


def test_route_avoids_smoke_and_locked_doors(svc):
    u = new(svc, "delta-campus-12"); s = svc.sessions[u]
    svc.protocols.set(s, "fire")
    start, before = _route_through(svc, s)
    names = {z["name"]: z["slot"] for z in s.manifest["zones"]}
    mid = names[before["path_rooms"][1]]
    s.hazards[mid] = "SMOKE"
    after = G.build(svc, s, start, "en", "warden")
    assert before["path_rooms"][1] in after["smoke_rooms"]
    assert before["path_rooms"][1] not in after["path_rooms"][1:] or after["status"] == "unavailable"
    s.hazards.pop(mid)
    s.state[mid]["door_access"] = "LOCKED"
    locked = G.build(svc, s, start, "en", "warden")
    assert before["path_rooms"][1] in locked["locked_rooms"] and before["path_rooms"][1] not in locked["path_rooms"][1:]


def test_unchecked_rooms_are_never_called_safe(svc):
    u = new(svc, "delta-campus-12"); s = svc.sessions[u]
    svc.protocols.set(s, "fire")
    start, r = _route_through(svc, s)
    assert r["unchecked_on_path"] and r["status"] == "caution"                     # a fresh incident: nothing is checked yet
    blob = json.dumps(r).lower()
    assert " safe" not in blob and "not yet checked" in blob


def test_earthquake_shaking_says_hold(svc):
    u = new(svc, "delta-campus-12"); s = svc.sessions[u]
    svc.protocols.set(s, "earthquake", "active_shaking")
    r = G.build(svc, s, 5, "ru", "occupant")
    assert r["status"] == "hold" and r["path_rooms"] == [] and "Пригнитесь" in r["headline"]


def test_photo_traced_kalle_gives_situation_not_an_invented_route(svc):
    u = new(svc, "kalle-code-1og-full"); s = svc.sessions[u]
    svc.protocols.set(s, "fire")
    slot = next(z["slot"] for z in s.manifest["zones"] if z["name"] == "Babylon A.1")
    s.hazards[slot] = "SMOKE"
    r = G.build(svc, s, slot, "en", "occupant")
    assert r["status"] == "inspect" and r["path_rooms"] == [] and "No confirmed route" in r["headline"]
    assert "Smoke is reported in this room" in r["advice"] and r["around"]


def test_visitor_never_learns_person_inside_and_gets_no_forbidden_keys(svc):
    u = new(svc, "delta-campus-12"); s = svc.sessions[u]
    svc.protocols.set(s, "fire")
    s.state[4]["inspection_status"] = "PERSON_INSIDE"
    occ = token(svc, u, "occupant", "Guest")
    war = token(svc, u, "warden", "Alpha")
    st_o, st_w = svc.inbox.approved_state(occ), svc.inbox.approved_state(war)
    assert "PERSON_INSIDE" not in json.dumps(st_o) and st_o["rooms"][4]["state"] == "UNCONFIRMED"
    assert st_w["rooms"][4]["state"] == "PERSON_INSIDE" and st_w["counts"]["PERSON_INSIDE"] == 1
    for slot in range(s.n):
        g = G.build(svc, s, slot, "en", "occupant")
        blob = json.dumps(g)
        assert "PERSON_INSIDE" not in blob
        assert not any(f'"{k}"' in blob for k in FORBIDDEN)


def test_guidance_endpoint_is_on_the_receiver_post_allowlist_and_validated():
    rx = (ROOT / "app/receiver_server.py").read_text()
    assert '"/api/field/guidance"' in rx.split("FIELD_POST = {", 1)[1].split("}", 1)[0]
    assert '"/api/field/guidance"' not in rx.split("FIELD_GET = {", 1)[1].split("}", 1)[0]
    src = (ROOT / "app/server.py").read_text()
    i = src.index('if p == "/api/field/guidance"')
    block = src[i:i + 900]
    assert 'SERVICE.inbox.auth(self.headers.get("X-Field-Token"))' in block and "self._body(limit=256)" in block


def test_bad_slot_is_refused(svc):
    u = new(svc, "delta-campus-12"); s = svc.sessions[u]
    import pytest
    with pytest.raises(ValueError):
        G.build(svc, s, 999, "en", "occupant")


def test_pending_smoke_report_near_the_room_adds_a_yellow_warning_without_report_words(svc):
    u = new(svc, "kalle-code-1og-full"); s = svc.sessions[u]
    svc.protocols.set(s, "fire")
    slot = next(z["slot"] for z in s.manifest["zones"] if z["name"] == "Babylon A.1")
    calm = G.build(svc, s, slot, "en", "occupant")
    assert calm["pending_smoke_rooms"] == [] and "warning" not in calm
    near = next(z["slot"] for z in s.manifest["zones"] if z["name"] == calm["around"][0]["room"])
    svc.inbox.items["t-smoke"] = {"session_uuid": u, "status": "NEEDS_REVIEW", "transcript": "SECRET WORDS", "proposal": {"items": [{"slot": near, "after": {"smoke": True}}]}}
    try:
        hot = G.build(svc, s, slot, "en", "occupant")
        assert hot["pending_smoke_rooms"] == [calm["around"][0]["room"]] and "Unconfirmed smoke report" in hot["warning"]
        assert "SECRET WORDS" not in json.dumps(hot) and not any(f'"{k}"' in json.dumps(hot) for k in FORBIDDEN)
        svc.inbox.items["t-smoke"]["status"] = "DISMISSED"
        assert "warning" not in G.build(svc, s, slot, "en", "occupant")
    finally:
        svc.inbox.items.pop("t-smoke", None)
