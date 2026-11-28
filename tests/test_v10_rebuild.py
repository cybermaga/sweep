"""SWEEP v10 rebuild — authoritative snapshot, analysis/commit, orthogonal facts, explicit topology, signed context, returns.
IDs refer to the acceptance matrix of SWEEP_Rebuild_Master_Contract_2026-11-26 (section 13)."""
import copy
import hashlib
import json
import time
import uuid

import pytest

ROOT_PROFILES = __import__("pathlib").Path(__file__).resolve().parent.parent / "operational_profiles"
CANON = {
    "named_clear": ("Earth Room clear.", "Earth Room чисто."),
    "correction": ("Podcast Studio clear — correction, Podcast Studio is locked, I couldn't get in.", "Podcast Studio чисто — поправка, Podcast Studio заперта, не могу попасть."),
    "two_rooms": ("Earth Room clear, Jupiter Room is locked.", "Earth Room чисто, Jupiter Room заперта."),
    "smoke_person": ("Elevator Lobby has smoke. A person is in Mars Room.", "В Elevator Lobby дым. В Mars Room человек."),
    "negation": ("Earth Room not checked yet.", "Earth Room не проверена."),
    "hypothetical": ("Probably, Jupiter Room is clear.", "Наверное, Jupiter Room чисто."),
    "question": ("Is Mars Room clear?", "Mars Room чисто?"),
    "uncertain": ("The room next to the stage is clear.", "Та комната с планетой чисто."),
    "vague": ("Ground floor all clear!", "Весь этаж чист!"),
}


@pytest.fixture
def signer(qa_dir):
    from app.audit import Signer
    return Signer(qa_dir / "keys")


def new(svc, preset="delta-campus-12", signer=None):
    if signer is not None:
        svc.signer = signer
    return svc.create_session({"preset": preset})["session_uuid"]


def rid(p="r"):
    return f"{p}-{uuid.uuid4().hex[:12]}"


def analyze(svc, u, text, cs="Alpha", engine="rules"):
    return svc.analyze_report({"session_uuid": u, "request_id": rid("an"), "source": "typed", "engine": engine, "transcript": text,
                               "expected_op_rev": svc.sessions[u].op_rev, "callsign": cs})


def apply(svc, u, text, **kw):
    p = analyze(svc, u, text, **kw)
    return p, svc.commit_report({"session_uuid": u, "proposal_id": p["proposal_id"], "expected_op_rev": svc.sessions[u].op_rev, "request_id": rid("cm")})


def snapshot_of(svc, u):
    v = svc.view(u)
    zs = [{k: x for k, x in z.items() if k != "observed_age_s"} for z in v["zones"]]      # age depends on the wall clock
    return json.dumps({**{k: v[k] for k in ("op_rev", "counts", "mode", "phase", "assignments", "pending")}, "zones": zs}, sort_keys=True, default=str)


# ------------------------------------------------------------------ R01 · real callsigns / sources reach analysis (no 422)
def test_r01_typed_and_mic_payloads_with_valid_callsigns_reach_analysis(svc):
    u = new(svc)
    for src, cs in (("typed", "Alpha"), ("mic", "Warden Bravo"), ("typed", "Coordinator")):
        p = svc.analyze_report({"session_uuid": u, "request_id": rid(), "source": src, "engine": "rules", "transcript": "Earth Room clear.",
                                "expected_op_rev": svc.sessions[u].op_rev, "callsign": cs})
        assert p["status"] == "READY_TO_APPLY"
    from app.service import ApiError
    with pytest.raises(ApiError) as e:                         # presentation labels are not API identifiers
        svc.analyze_report({"session_uuid": u, "request_id": rid(), "source": "typed", "transcript": "Earth Room clear.", "expected_op_rev": 0, "callsign": "Coordinator (live)"})
    assert e.value.status == 422
    with pytest.raises(ApiError) as e:                         # unknown sessions are rejected, never silently created
        svc.analyze_report({"session_uuid": str(uuid.uuid4()), "request_id": rid(), "source": "typed", "transcript": "x", "expected_op_rev": 0})
    assert e.value.status == 404


# ------------------------------------------------------------------ R02 / A01 · a question in Ask never mutates
def test_r02_assistant_question_with_report_wording_changes_nothing(svc):
    from app import assistant as AS
    u = new(svc)
    before = snapshot_of(svc, u)
    for q in ("Earth Room clear.", "What is happening?", "Where should people go?", "Mars Room — person inside!"):
        r = AS.answer(svc, u, q, "en", use_model=False)
        assert r["snapshot_op_rev"] == svc.sessions[u].op_rev and r["stale"] is False and r["source"] in ("template", "fallback")
    r = AS.answer(svc, u, "Что сейчас происходит?", "ru", use_model=False)
    assert any("Ѐ" <= ch <= "ӿ" for ch in r["answer"])
    assert snapshot_of(svc, u) == before


# ------------------------------------------------------------------ R03 · analyze then cancel: zero mutation anywhere
def test_r03_analysis_is_side_effect_free(svc, signer):
    from app import transfer as TR
    u = new(svc, signer=signer); s = svc.sessions[u]
    before = (snapshot_of(svc, u), len(svc.store.session_events(u)), s.op_rev, s.revision, dict(s.facts))
    p = analyze(svc, u, CANON["smoke_person"][0])
    assert p["status"] == "READY_TO_APPLY" and {i["name"] for i in p["items"]} == {"Elevator Lobby", "Mars Room"}
    assert (snapshot_of(svc, u), len(svc.store.session_events(u)), s.op_rev, s.revision, dict(s.facts)) == before
    t = TR.build(svc, signer, u)                                # an outgoing packet still describes the committed state only
    assert t["status"]["op_rev"] == before[2] and all(c == 0 for c in t["status"]["codes"][:2] + t["status"]["codes"][3:10])


# ------------------------------------------------------------------ R04 · apply once, retry idempotent, stale needs reanalysis
def test_r04_apply_retry_and_stale_proposal(svc):
    from app.service import ApiError
    u = new(svc); s = svc.sessions[u]
    p = analyze(svc, u, CANON["correction"][0])
    body = {"session_uuid": u, "proposal_id": p["proposal_id"], "expected_op_rev": s.op_rev, "request_id": rid("cm")}
    a = svc.commit_report(body); op = s.op_rev
    b = svc.commit_report(body)
    assert a["outcome"] == "ACCEPTED" and not a["duplicate"] and b["duplicate"] and s.op_rev == op and len(svc.store.session_events(u)) == 1
    p1 = analyze(svc, u, "Earth Room clear.")
    apply(svc, u, "Jupiter Room clear.")                        # another report commits first
    with pytest.raises(ApiError) as e:
        svc.commit_report({"session_uuid": u, "proposal_id": p1["proposal_id"], "expected_op_rev": s.op_rev, "request_id": rid("cm")})
    assert e.value.status == 409 and "analyze again" in e.value.message
    # an unrelated operational event (assignment) keeps the proposal valid after server-side revalidation
    p2 = analyze(svc, u, "Earth Room clear.")
    svc.assign(u, {"request_id": rid("as"), "expected_op_rev": s.op_rev, "slot": 5, "task": "inspect", "assignee": "Alpha"})
    c = svc.commit_report({"session_uuid": u, "proposal_id": p2["proposal_id"], "expected_op_rev": s.op_rev, "request_id": rid("cm")})
    assert c["outcome"] == "ACCEPTED" and c["revalidated"] is True


# ------------------------------------------------------------------ R05 · EN + RU language cases, exact evidence spans
@pytest.mark.parametrize("lang", [0, 1], ids=["en", "ru"])
def test_r05_language_cases(svc, lang):
    expect = {"named_clear": ("READY_TO_APPLY", {"Earth Room": "REPORTED_CLEAR"}),
              "correction": ("READY_TO_APPLY", {"Podcast Studio": "UNCONFIRMED"}),
              "two_rooms": ("READY_TO_APPLY", {"Earth Room": "REPORTED_CLEAR", "Jupiter Room": "UNCONFIRMED"}),
              "smoke_person": ("READY_TO_APPLY", {"Elevator Lobby": "UNCONFIRMED", "Mars Room": "PERSON_INSIDE"}),
              "negation": ("READY_TO_APPLY", {"Earth Room": "UNCONFIRMED"}),
              "hypothetical": ("REJECTED", {}), "question": ("REJECTED", {}), "uncertain": ("REJECTED", {}), "vague": ("REJECTED", {})}
    for k, texts in CANON.items():
        u = new(svc); tr = texts[lang]
        p = analyze(svc, u, tr)
        st, rooms = expect[k]
        assert p["status"] == st, (k, tr, p)
        assert {i["name"]: i["after"]["inspection"] for i in p["items"]} == rooms, (k, tr, p["items"])
        for i in p["items"]:
            assert i["quote"] and tr[i["start_cp"]:i["end_cp"]] == i["quote"]
        if k == "correction":
            it = p["items"][0]; assert it["correction"] and it["after"]["door"] == "LOCKED" and "REPORTED_CLEAR" != it["after"]["inspection"]
        if k == "smoke_person":
            d = {i["name"]: i for i in p["items"]}; assert d["Elevator Lobby"]["after"]["smoke"] and not d["Mars Room"]["after"]["smoke"]
        if st == "REJECTED":                                      # recording a rejection changes zero rooms
            c = svc.commit_report({"session_uuid": u, "proposal_id": p["proposal_id"], "expected_op_rev": svc.sessions[u].op_rev, "request_id": rid("cm")})
            assert c["outcome"] != "ACCEPTED" and svc.view(u)["counts"]["NO_REPORT"] == 12


# ------------------------------------------------------------------ R06 · person + locked + smoke coexist; clear never erases them
def test_r06_orthogonal_facts_survive(svc):
    from app.service import ApiError
    u = new(svc); s = svc.sessions[u]
    apply(svc, u, "A person is in Mars Room. Mars Room door is locked, I couldn't get in. Mars Room has smoke.")
    z = svc.view(u)["zones"][10]
    assert z["inspection"] == "PERSON_INSIDE" and z["door"] == "LOCKED" and z["smoke"] and z["access_label"] == "DOOR_LOCKED_AND_SMOKE"
    with pytest.raises(ApiError):
        svc.submit_report({"session_uuid": u, "report_id": rid(), "slot": 10, "intent": "clear"})
    p = analyze(svc, u, "Mars Room clear.")
    assert p["status"] != "READY_TO_APPLY" or all(i["after"]["inspection"] != "REPORTED_CLEAR" for i in p["items"])
    z = svc.view(u)["zones"][10]
    assert z["inspection"] == "PERSON_INSIDE" and z["door"] == "LOCKED" and z["smoke"]
    # route never transits a forbidden room
    apply(svc, u, "The Atrium Stage has smoke.")
    pol = svc.view(u)["policy"]
    for k, r in pol["by_source"].items():
        if r.get("zones"):
            assert not set(r["zones"][1:]) & {8, 10}, (k, r["zones"])


def test_legacy_projection_mapping_smoke_is_not_a_locked_door(svc):
    u = new(svc)
    apply(svc, u, "Elevator Lobby has smoke.")
    s = svc.sessions[u]
    assert s.state[2]["door_access"] == "LOCKED"                 # legacy compressed projection (code 4) preserved for 0x0x / v4.2
    z = svc.view(u)["zones"][2]
    assert z["door"] is None and z["smoke"] and z["access_label"] == "SMOKE_NO_PASSAGE"
    apply(svc, u, "Podcast Studio is locked, I couldn't get in.")
    z7 = svc.view(u)["zones"][7]
    assert z7["door"] == "LOCKED" and not z7["smoke"] and z7["access_label"] == "DOOR_LOCKED"


# ------------------------------------------------------------------ R07 · exact partition at every revision, replay point and venue
def test_r07_partition_sums_to_n_everywhere(svc):
    from app.manifest import PRESET_IDS
    for pid in PRESET_IDS:
        u = new(svc, pid); assert sum(svc.view(u)["counts"].values()) == svc.sessions[u].n
    u = new(svc)
    for t in (CANON["correction"][0], CANON["smoke_person"][0], "Jupiter Room clear."):
        apply(svc, u, t)
    svc.protocols.set(svc.sessions[u], "shelter")
    for e in svc.timeline(u):
        v = svc.view(u, e["op_rev"])
        assert v["counts_sum"] == 12 and sum(v["counts"].values()) == 12 and v["replay"] is True


# ------------------------------------------------------------------ P01 · mode change keeps observations, advances revision
def test_p01_mode_change_retains_observations_and_changes_policy(svc):
    u = new(svc); s = svc.sessions[u]
    apply(svc, u, CANON["smoke_person"][0])
    zones = [(z["inspection"], z["smoke"], z["door"]) for z in svc.view(u)["zones"]]
    seen = [s.op_rev]
    goals = []
    for m, ph in (("fire", None), ("shelter", None), ("earthquake", "active_shaking"), ("earthquake", "post_shaking"), ("blackout", None), ("none", None)):
        svc.protocols.set(s, m, ph); v = svc.view(u)
        seen.append(v["op_rev"]); goals.append(v["policy"]["goal"])
        assert [(z["inspection"], z["smoke"], z["door"]) for z in v["zones"]] == zones
    assert seen == sorted(seen) and len(set(seen)) == len(seen)
    assert goals == ["exit", "shelter", "hold", "exit", "inspect", "inspect"]


# ------------------------------------------------------------------ P02 · explicit unavailable / hold / no-topology results
def test_p02_no_guessed_paths_or_shelters(svc, qa_dir):
    u = new(svc); s = svc.sessions[u]
    svc.protocols.set(s, "shelter")
    v = svc.view(u)
    assert v["policy"]["targets"] == [6, 11] and v["policy"]["provenance"] == "DEMO_ASSUMPTION"
    apply(svc, u, "Call Booths is locked, I couldn't get in.")
    v = svc.view(u); assert v["policy"]["targets"] == [11] and v["policy"]["blocked_targets"] == [6]
    apply(svc, u, "Jupiter Room has smoke.")
    v = svc.view(u); assert v["policy"]["targets"] == [] and v["policy"]["by_source"]["0"]["status"] == "UNAVAILABLE"
    svc.protocols.set(s, "earthquake", "active_shaking")
    assert {r["status"] for r in svc.view(u)["policy"]["by_source"].values()} == {"HOLD"}
    a = new(svc, "a320-mro-12"); svc.protocols.set(svc.sessions[a], "shelter")
    assert svc.view(a)["policy"]["by_source"]["0"]["status"] == "UNAVAILABLE"            # no designated target in that profile
    from conftest import make_manifest
    m = svc.create_session({"manifest": make_manifest(8)})["session_uuid"]                # imported plan: no operational topology
    svc.protocols.set(svc.sessions[m], "fire")
    vm = svc.view(m)
    assert vm["profile"] is None and vm["policy"]["provenance"] == "NO_TOPOLOGY" and all(r["status"] == "UNAVAILABLE" for r in vm["policy"]["by_source"].values())


# ------------------------------------------------------------------ P03 · restart reconstructs identical state + history
def test_p03_restart_reconstructs_snapshot_history_assignments(qa_dir):
    from app.service import Service
    from app.store import Store
    st = Store(str(qa_dir / "chdb")); svc = Service(st)
    u = new(svc); s = svc.sessions[u]
    apply(svc, u, CANON["correction"][0]); apply(svc, u, CANON["smoke_person"][0])
    svc.protocols.set(s, "shelter")
    a = svc.assign(u, {"request_id": rid("as"), "expected_op_rev": s.op_rev, "slot": 10, "task": "escort", "assignee": "Alpha"})["assignment"]
    svc.assign(u, {"request_id": rid("as"), "expected_op_rev": s.op_rev, "assignment_id": a["id"], "state": "acknowledged"})
    before = (snapshot_of(svc, u), [(e["op_rev"], e["kind"]) for e in svc.timeline(u)])
    st.close()
    st2 = Store(str(qa_dir / "chdb")); svc2 = Service(st2)
    after = (snapshot_of(svc2, u), [(e["op_rev"], e["kind"]) for e in svc2.timeline(u)])
    st2.close()
    assert after == before


# ------------------------------------------------------------------ P04 · assistant during a concurrent commit: stale flag, no crash
def test_p04_assistant_marks_stale_instead_of_asserting(svc, monkeypatch):
    from app import assistant as AS
    u = new(svc)
    orig = AS._status

    def slow_status(f, lang):
        apply(svc, u, "Earth Room clear.")                         # a legitimate report commits during "inference"
        return orig(f, lang)
    monkeypatch.setattr(AS, "_status", slow_status)
    r = AS.answer(svc, u, "What is happening right now?", "en", use_model=False)
    assert r["stale"] is True and r["snapshot_op_rev"] < r["live_op_rev"]


# ------------------------------------------------------------------ H04 · context binding: tamper / expiry / wrong profile / wrong frame
def test_h04_context_roundtrip_and_rejections(svc, signer):
    from app import codec
    from app import transfer as TR
    u = new(svc, signer=signer)
    apply(svc, u, CANON["smoke_person"][0])
    t = TR.build(svc, signer, u)
    st, cx = t["status"], t["context"]
    assert st["chars"] == 112 and len(codec.b64u_decode(st["payload"])) == 84 and cx["chars"] <= TR.CTX_MAX_CHARS
    pub = bytes.fromhex(signer.public_hex)
    d = TR.decode_context(cx["payload"], pub)
    prof = svc.sessions[u].profile
    TR.check_binding(d, st["payload"], svc.sessions[u].sha, prof["_sha256"])
    assert d["mode"] == "fire" and d["flags"][10] & TR.F_PERSON and d["flags"][2] & TR.F_SMOKE and d["frame_sha256"] == hashlib.sha256(codec.b64u_decode(st["payload"])).hexdigest()
    raw = bytearray(codec.b64u_decode(cx["payload"]))
    for i in (5, 30, 156):                                     # tamper anywhere -> signature invalid
        bad = bytearray(raw); bad[i] ^= 1
        with pytest.raises(TR.ContextError):
            TR.decode_context(codec.b64u(bytes(bad)), pub)
    bad = bytearray(raw); bad[2] = 2
    with pytest.raises(TR.ContextError, match="version"):
        TR.decode_context(codec.b64u(bytes(bad)), pub)
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    other = Ed25519PrivateKey.generate().public_key().public_bytes(__import__("cryptography.hazmat.primitives.serialization", fromlist=["Encoding"]).Encoding.Raw,
                                                                   __import__("cryptography.hazmat.primitives.serialization", fromlist=["PublicFormat"]).PublicFormat.Raw)
    with pytest.raises(TR.ContextError, match="unknown key"):
        TR.decode_context(cx["payload"], other)
    with pytest.raises(TR.ContextError, match="expired"):
        TR.check_binding(d, st["payload"], svc.sessions[u].sha, prof["_sha256"], now=d["expires_at"] + 1)
    with pytest.raises(TR.ContextError, match="profile"):
        TR.check_binding(d, st["payload"], svc.sessions[u].sha, "0" * 64)
    with pytest.raises(TR.ContextError, match="venue"):
        TR.check_binding(d, st["payload"], "0" * 64, prof["_sha256"])
    apply(svc, u, "Jupiter Room clear.")                       # a newer frame never matches the old context
    t2 = TR.build(svc, signer, u)
    with pytest.raises(TR.ContextError, match="different status frame"):
        TR.check_binding(d, t2["status"]["payload"], svc.sessions[u].sha, prof["_sha256"])
    # signing old observations again does not refresh their age byte (saturating minutes, 254 = no observation)
    assert TR.age_byte(None) == 254 and TR.age_byte(59) == 0 and TR.age_byte(120) == 2 and TR.age_byte(10 ** 6) == 253


def test_h04_policy_and_profile_bytes_are_the_hashed_bytes():
    from app import operational_profiles as OP
    assert (ROOT_PROFILES / "policy.json").read_bytes() == OP.canonical(OP.POLICY)
    assert hashlib.sha256((ROOT_PROFILES / "policy.json").read_bytes()).hexdigest() == OP.POLICY_SHA256


def test_profiles_are_bound_validated_and_demo_labelled():
    from app import operational_profiles as OP
    from app.manifest import PRESET_IDS, fingerprint, load_preset
    for pid in PRESET_IDS:
        m = load_preset(pid); sha, _ = fingerprint(m)
        p = OP.load_for(m, sha)
        assert p and p["provenance"] == "DEMO_ASSUMPTION" and p["review"]["status"] == "NOT_REVIEWED" and p["exits"]
        assert all(c["provenance"] == "DEMO_ASSUMPTION" for c in p["connectors"])
        bad = copy.deepcopy(p); bad["provenance"] = "VENUE_REVIEWED"
        with pytest.raises(OP.ProfileError, match="evidence"):
            OP.validate_profile(bad, m, sha)
        assert OP.load_for(m, "0" * 64) is None                 # a changed plan never inherits a profile


# ------------------------------------------------------------------ H06 · 26-zone venue: console works, compact transfer limit explicit
def test_h06_large_venue_transfer_limit(svc, signer):
    from app import transfer as TR
    u = new(svc, "power-block-26", signer)
    apply(svc, u, "Turbine Unit 1 clear.")
    t = TR.build(svc, signer, u)
    assert t["status"] is None and t["context"] is None and t["limit"] == "Compact signed transfer supports up to 16 zones; this venue has 26"
    assert svc.view(u)["counts_sum"] == 26


# ------------------------------------------------------------------ H08 / H08b · bound return: dedupe, pending, Confirm -> RECHECK, newer person wins
def _return(svc, signer, u, slot, q=None):
    from app import transfer as TR
    t = TR.build(svc, signer, u)
    s = svc.sessions[u]
    return TR.encode_return({"t": "SWEEP_RESPONDER_RETURN", "v": 1, "i": u, "m": s.sha, "d": t["status"]["frame_sha256"], "r": t["status"]["op_rev"],
                             "z": slot, "q": q or uuid.uuid4().hex[:16], "a": "PERSON_EVACUATED", "c": "Rescue1"})


def test_h08_return_pending_dedup_confirm_recheck(svc, signer):
    from app import transfer as TR
    from app.service import ApiError
    u = new(svc, signer=signer); s = svc.sessions[u]
    apply(svc, u, "A person is in Mars Room. Mars Room has smoke.")
    code = _return(svc, signer, u, 10)
    a = TR.accept_return(svc, u, code); b = TR.accept_return(svc, u, code)
    assert a["outcome"] == "RESPONDER_REPORT_PENDING" and b["outcome"] == "DUPLICATE" and len(svc.view(u)["pending"]) == 1
    assert svc.view(u)["zones"][10]["inspection"] == "PERSON_INSIDE"          # pending is not clearance
    with pytest.raises(ApiError):                                              # bound to the reviewed revision
        svc.field.responder_decide(s, a["item"]["id"], "confirm", reviewed_op_rev=s.op_rev - 1)
    svc.field.responder_decide(s, a["item"]["id"], "confirm", reviewed_op_rev=s.op_rev)
    z = svc.view(u)["zones"][10]
    assert z["inspection"] == "UNCONFIRMED" and z["smoke"]                     # RECHECK, smoke retained, never clear
    with pytest.raises(ApiError):                                              # terminal decisions cannot be replayed
        svc.field.responder_decide(s, a["item"]["id"], "confirm")
    # wrong incident / venue / unknown snapshot / malformed are rejected before review
    other = new(svc, signer=signer)
    with pytest.raises(ApiError, match="different incident"):
        TR.accept_return(svc, other, _return(svc, signer, u, 10))
    bad = TR.encode_return({"t": "SWEEP_RESPONDER_RETURN", "v": 1, "i": u, "m": s.sha, "d": "0" * 64, "r": 1, "z": 10, "q": "abcdefgh12", "a": "PERSON_EVACUATED", "c": "R"})
    with pytest.raises(ApiError, match="did not issue"):
        TR.accept_return(svc, u, bad)
    with pytest.raises(ApiError):
        TR.accept_return(svc, u, "SRR1.e30")


def test_h08b_newer_person_report_cannot_be_downgraded(svc, signer):
    from app import transfer as TR
    from app.service import ApiError
    u = new(svc, signer=signer); s = svc.sessions[u]
    apply(svc, u, "A person is in Mars Room.")
    a = TR.accept_return(svc, u, _return(svc, signer, u, 10))
    apply(svc, u, "Someone is still trapped in Mars Room.")              # newer person evidence after the return
    with pytest.raises(ApiError, match="newer person report"):
        svc.field.responder_decide(s, a["item"]["id"], "confirm", reviewed_op_rev=s.op_rev)
    assert svc.view(u)["zones"][10]["inspection"] == "PERSON_INSIDE"
    svc.field.responder_decide(s, a["item"]["id"], "dismiss", reviewed_op_rev=s.op_rev)


# ------------------------------------------------------------------ assignments are revision-checked local records
def test_assignments_lifecycle(svc):
    from app.service import ApiError
    u = new(svc); s = svc.sessions[u]
    r = svc.assign(u, {"request_id": "req-asg-0001", "expected_op_rev": s.op_rev, "slot": 7, "task": "recheck", "assignee": "Alpha"})
    dup = svc.assign(u, {"request_id": "req-asg-0001", "expected_op_rev": 0, "slot": 7, "task": "recheck", "assignee": "Alpha"})
    assert dup["duplicate"] and dup["assignment"]["id"] == r["assignment"]["id"]
    with pytest.raises(ApiError):
        svc.assign(u, {"request_id": rid("as"), "expected_op_rev": s.op_rev - 1, "slot": 7, "task": "recheck", "assignee": "Alpha"})
    a = r["assignment"]
    svc.assign(u, {"request_id": rid("as"), "expected_op_rev": s.op_rev, "assignment_id": a["id"], "state": "closed"})
    with pytest.raises(ApiError):
        svc.assign(u, {"request_id": rid("as"), "expected_op_rev": s.op_rev, "assignment_id": a["id"], "state": "acknowledged"})
    assert svc.view(u)["zones"][7]["inspection"] == "NO_REPORT"            # an assignment is not proof of inspection


# ------------------------------------------------------------------ JS / Python route parity vectors (consumed by tests/js/route.test.cjs)
def test_route_vectors_for_js(svc):
    from app.manifest import fingerprint, load_preset
    from app import operational_profiles as OP
    out = []
    for pid, facts, mode in (("delta-campus-12", {}, "fire"), ("delta-campus-12", {2: {"smoke": True}, 7: {"door": "LOCKED"}}, "fire"),
                             ("delta-campus-12", {6: {"door": "LOCKED"}}, "shelter"), ("campus-12", {1: {"smoke": True}}, "fire"),
                             ("hotel-12", {3: {"smoke": True}}, "fire"), ("training-8", {}, "fire")):
        m = load_preset(pid); sha, _ = fingerprint(m); p = OP.load_for(m, sha)
        st = {i: {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for i in range(len(m["zones"]))}
        r = OP.evaluate(m, p, st, facts, mode, None)
        out.append({"site": pid, "mode": mode, "facts": {str(k): v for k, v in facts.items()},
                    "routes": {k: {"status": v["status"], "zones": v.get("zones"), "connectors": v.get("connectors"), "end": v.get("end")} for k, v in r["by_source"].items()}})
    p = __import__("pathlib").Path(__file__).resolve().parent / "js" / "route_vectors.json"
    p.write_text(json.dumps(out, indent=0))
    assert len(out) == 6


def test_context_vector_for_js(svc, signer):
    """Python-signed context + its 0x05 frame, consumed by tests/js/context.test.cjs (positive + negative vectors)."""
    from app import transfer as TR
    u = new(svc, signer=signer)
    apply(svc, u, CANON["smoke_person"][0])
    t = TR.build(svc, signer, u)
    vec = {"public_key_hex": signer.public_hex, "status": t["status"]["payload"], "context": t["context"]["payload"],
           "frame_sha256": t["status"]["frame_sha256"], "manifest_sha256": svc.sessions[u].sha, "profile_sha256": svc.sessions[u].profile["_sha256"],
           "incident": u, "op_rev": t["status"]["op_rev"], "mode": "fire", "flags": TR.decode_context(t["context"]["payload"], bytes.fromhex(signer.public_hex))["flags"]}
    p = __import__("pathlib").Path(__file__).resolve().parent / "js" / "context_vector.json"
    p.write_text(json.dumps(vec, indent=0))
    assert vec["flags"][10] & TR.F_PERSON
