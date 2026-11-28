"""Atlas build: local plan import (label normalisation, homography registration, drafts → approved floor model), drill session,
assistant intents (read-only, replay revision), responder handoff preview (nothing signed)."""
import json
import shutil
import sys
import time
from pathlib import Path

import pytest

from test_v10_rebuild import analyze, apply, new
from test_variant_b import snap

FULL = "kalle-code-1og-full"
DARWIN_TOOLS = sys.platform == "darwin" and shutil.which("swiftc") is not None


# ---------------------------------------------------------------- labels
def test_label_normalisation_keeps_codes_distinct():
    from app import plan_import as PI
    assert PI.norm_label("Houston A. 14")[0] == "Houston A.14"
    t, notes = PI.norm_label("Cape Canaveral 8.15")
    assert t == "Cape Canaveral B.15" and notes                       # flagged for review, never silent
    assert PI.room_code("Babylon A.1") == "A.1" and PI.room_code("Houston A.14") == "A.14"
    assert PI.slug("A22 MREI") != PI.slug("A25 MREI")
    assert PI.is_annotation("Feuerlöscher benutzen") and PI.is_annotation("Meetin") and not PI.is_annotation("Meeting North")
    assert not PI.is_annotation("Babylon A.1") and PI.is_room_like("B21")


def test_stacked_ocr_lines_join_in_reading_order():
    from app import plan_import as PI
    items = [{"text": "A.1", "conf": 1.0, "box": [100, 130, 30, 20]}, {"text": "Babylon", "conf": 1.0, "box": [92, 105, 50, 20]},
             {"text": "Jungle", "conf": 1.0, "box": [400, 105, 50, 20]}]
    labels = PI.cluster_labels(items)
    texts = sorted(L["text"] for L in labels)
    assert texts == ["Babylon A.1", "Jungle"]


def test_sniff_accepts_only_supported_images():
    from app import plan_import as PI
    assert PI.sniff(b"\xff\xd8\xff\xe0" + b"0" * 10)[0] == "image/jpeg"
    assert PI.sniff(b"\x89PNG\r\n\x1a\n" + b"0" * 10)[0] == "image/png"
    assert PI.sniff(b"\x00\x00\x00\x18ftypheic" + b"0" * 10)[0] == "image/heic"
    with pytest.raises(PI.PlanImportError):
        PI.sniff(b"%PDF-1.7 ...")


# ---------------------------------------------------------------- registration
def test_homography_recovers_a_known_perspective_and_reports_validation_error():
    import numpy as np
    from app import plan_import as PI
    H = np.array([[0.9, 0.08, 30.0], [-0.05, 1.1, -12.0], [0.0002, -0.0001, 1.0]])
    pts = [[10, 10], [900, 40], [880, 700], [30, 650], [450, 380], [200, 500]]
    pairs = [{"a": p, "b": PI.apply_h(H, p)} for p in pts[:5]]
    r = PI.register(pairs, [{"a": pts[5], "b": PI.apply_h(H, pts[5]), "name": "check"}])
    assert r["fit_rms_px"] < 1e-3 and r["validation"][0]["error_px"] < 1e-3 and r["reflection"] is False
    mirrored = [{"a": p, "b": [1000 - p[0], p[1]]} for p in pts[:5]]
    assert PI.register(mirrored, [])["reflection"] is True
    with pytest.raises(PI.PlanImportError):
        PI.register(pairs[:3], [])
    with pytest.raises(PI.PlanImportError):
        PI.register([{"a": [i, i], "b": [i, i]} for i in range(5)], [])        # collinear


# ---------------------------------------------------------------- drafts → approved model (macOS Vision required)
def synthetic_plan(path: Path):
    from PIL import Image, ImageDraw, ImageFont
    W, H = 1600, 1100
    img = Image.new("RGB", (W, H), (250, 250, 247)); d = ImageDraw.Draw(img)
    try:
        f = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial Bold.ttf", 44)
    except OSError:
        f = ImageFont.load_default()
    names = [["Lab 1", "Lab 2", "Server Room"], ["Office 4", "Meeting North", "Kitchen"]]
    xs, ys = [100, 560, 1040, 1500], [100, 560, 1000]
    d.rectangle([100, 100, 1500, 1000], outline=(20, 20, 20), width=12)
    for i in range(2):
        for j in range(3):
            d.rectangle([xs[j], ys[i], xs[j + 1], ys[i + 1]], outline=(20, 20, 20), width=10)
            t = names[i][j]; tw = d.textlength(t, font=f)
            d.text(((xs[j] + xs[j + 1] - tw) / 2, (ys[i] + ys[i + 1]) / 2 - 22), t, fill=(20, 20, 20), font=f)
    img.save(path)


@pytest.mark.skipif(not DARWIN_TOOLS, reason="needs macOS Vision / swiftc")
def test_unrelated_plan_imports_locally_and_never_becomes_kalle(qa_dir, svc):
    from app import plan_import as PI
    p = qa_dir / "plan.png"; synthetic_plan(p)
    D = PI.Drafts(qa_dir / "data")
    m = D.create(p.read_bytes(), "plan.png")
    assert m["status"] == "corners" and m["source"]["mime"] == "image/png" and len(m["source"]["sha256"]) == 64
    m = D.rectify(m["id"])
    names = {c["name"] for c in m["candidates"] if c["name"]}
    assert {"Lab 1", "Lab 2", "Server Room", "Office 4", "Meeting North", "Kitchen"} <= names
    assert m["template_match"] is None
    with pytest.raises(PI.PlanImportError):                         # nothing accepted yet: no silent model
        D.approve(m["id"], "QA", "Synthetic")
    cands = [{**c, "review": "accepted" if c["name"] else "rejected"} for c in m["candidates"]]
    D.update(m["id"], {"candidates": cands, "note": "accept named"})
    r = D.approve(m["id"], "QA reviewer", "Synthetic test plan")
    man, geo, ver = r["manifest"], r["geometry"], r["version"]
    assert "kalle" not in man["site_id"] and len(man["zones"]) == 6
    assert geo["manifest_sha256"] == ver["manifest_sha256"] and set(geo["rooms"]) == {z["id"] for z in man["zones"]} and geo["calibrated"] is False
    assert ver["reviewer"] == "QA reviewer" and ver["source_sha256"] == m["source"]["sha256"] and ver["corrections"]
    assert D.geometry(ver["manifest_sha256"]) == geo and D.plan_manifest(f"{ver['plan_id']}/v1") == man
    u = svc.create_session({"manifest": man})["session_uuid"]
    assert svc.view(u)["counts"]["NO_REPORT"] == 6                  # a new incident starts unknown everywhere


@pytest.mark.skipif(not DARWIN_TOOLS, reason="needs macOS Vision / swiftc")
def test_phone_photo_link_is_scoped_expiring_and_idempotent(qa_dir):
    from app import plan_import as PI
    p = qa_dir / "plan.png"; synthetic_plan(p)
    D = PI.Drafts(qa_dir / "data")
    t = D.mint_phone_token(ttl_s=60)
    a = D.phone_upload(t["token"], p.read_bytes(), "idem-1")
    b = D.phone_upload(t["token"], p.read_bytes(), "idem-1")
    assert b == {"draft": a["draft"], "duplicate": True}
    with pytest.raises(PI.PlanImportError):
        D.phone_upload("bogus", p.read_bytes(), "idem-2")
    D.phone_tokens[t["token"]]["exp"] = time.time() - 1
    with pytest.raises(PI.PlanImportError):
        D.phone_upload(t["token"], p.read_bytes(), "idem-3")


# ---------------------------------------------------------------- drill
def test_drill_is_an_isolated_rehearsal_with_samples_and_one_pending_report(svc, qa_dir):
    from app import drill as DR
    live = new(svc, FULL); before = snap(svc, live)
    d = DR.open_drill(svc, qa_dir)
    u = d["session_uuid"]
    assert svc.sessions[u].origin == "simulation" and svc.view(u)["op_rev"] == 3
    items = svc.inbox.coordinator_view(u, "all")["items"]
    assert len(items) == 1 and items[0]["callsign"] == "Alpha drill"
    assert snap(svc, live) == before                               # the live incident is untouched
    tok = svc.inbox.auth(svc.inbox.issue_token(live, "warden", "X", 60)["token"])
    with pytest.raises(Exception):
        svc.inbox.submit_drill(tok, "drill-abcdefgh", None, "Babylon clear")


# ---------------------------------------------------------------- assistant
def test_assistant_core_questions_are_grounded_and_read_only(svc):
    from app import assistant as AS
    u = new(svc, FULL)
    apply(svc, u, "A person is in Makers Space A.5.")
    apply(svc, u, "Babylon A.1 clear — correction, Babylon A.1 is locked, I couldn't get in.")
    op = svc.view(u)["op_rev"]
    h = AS.answer(svc, u, "Who needs help?", use_model=False)
    w = AS.answer(svc, u, "Why is Babylon marked for recheck?", use_model=False)
    c = AS.answer(svc, u, "What changed since revision 1?", use_model=False)
    assert h["kind"] == "help" and "Makers Space A.5" in h["answer"]
    assert w["kind"] == "why" and w["linked_rooms"][0]["name"] == "Babylon A.1" and "locked" in w["answer"] and w["linked_rooms"][0]["quotes"]
    assert c["kind"] == "changed" and "Babylon A.1" in c["answer"] and "Makers" not in c["answer"]
    old = AS.answer(svc, u, "Why is Babylon marked for recheck?", use_model=False, at=1)
    assert old["replay"] is True and "no report yet" in old["answer"]
    r = AS.answer(svc, u, "Почему Babylon на перепроверке?", lang="ru", use_model=False)
    assert "Babylon A.1" in r["answer"] and "Причина" in r["answer"]
    assert svc.view(u)["op_rev"] == op                              # asking never changes the incident
    assert AS.backend_state(False)["distil"]["state"] in ("planned", "measured", "ready")   # never a bare claim: see app/distil_status.py


# ---------------------------------------------------------------- responder preview
def test_handoff_preview_is_read_only_and_matches_the_grouping(svc):
    from app import transfer as TR
    u = new(svc, FULL)
    apply(svc, u, "A person is in Makers Space A.5.")
    op = svc.view(u)["op_rev"]
    p = TR.handoff_preview(svc, u)
    assert p["kind"] == "groups" and p["signed"] is False and len(p["groups"]) == 16 and p["group_counts"]["person"] == 1
    assert len(p["slot_group"]) == 39 and svc.view(u)["op_rev"] == op
    small = new(svc, "delta-campus-12")
    assert TR.handoff_preview(svc, small)["kind"] == "compact"


def test_kalle_geometry_sidecar_is_bound_to_the_manifest():
    from app.manifest import fingerprint, load_preset
    m = load_preset(FULL); sha, _ = fingerprint(m)
    g = json.loads((Path(__file__).resolve().parent.parent / "manifests" / "geometry" / f"{sha}.json").read_text())
    assert g["manifest_sha256"] == sha and set(g["rooms"]) == {z["id"] for z in m["zones"]} and g["calibrated"] is False
    assert {f["kind"] for f in g["features"]} >= {"courtyard", "lift", "stair"}
    assert len(g["rooms"]["tet_ris_a11_a12"]) == 6 and len(g["rooms"]["hive_project_space_a3"]) == 6      # L-shaped footprints kept


# ---------------------------------------------------------------- Saturday: area-wide all-clear is never pinned to one room
def test_model_cannot_pin_whole_floor_clear_to_the_last_reported_room():
    """Observed with local Qwen on 27.11: after a Babylon correction, “Whole floor is clear” came back bound to Babylon as a
    no-op reaffirmation (READY_TO_APPLY). An area-wide clear that names no room is a general claim, not evidence for one room."""
    from app import lexicon as L, pipeline as P
    from app.manifest import load_preset
    m = load_preset(FULL); lex = L.Lexicon(m)
    bab = next(z["slot"] for z in m["zones"] if z["name"].startswith("Babylon"))
    st = {z["slot"]: {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for z in m["zones"]}
    st[bab] = {"inspection_status": "UNCONFIRMED", "door_access": "LOCKED"}
    t = "Whole floor is clear"; ph = P.segment(t)[0]
    for ins, door in (("UNCONFIRMED", "KEEP"), ("KEEP", "LOCKED"), ("REPORTED_CLEAR", "KEEP")):
        out = {"ops": [{"slot": bab, "inspection": ins, "door": door, "quote": t}], "review": []}
        with pytest.raises(P.UnnamedAllClear):
            P.verify(t, ph, lex, st, [bab], out, len(m["zones"]), model_binding=True)
    named = "Babylon A.1 is locked, all doors shut"                # a named room with a general word still binds normally
    ops = P.verify(named, P.segment(named)[0], lex, st, [], {"ops": [{"slot": bab, "inspection": "KEEP", "door": "LOCKED", "quote": named}], "review": []}, len(m["zones"]), model_binding=True)
    assert ops and ops[0].slot == bab
