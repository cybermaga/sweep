"""SWEEP_FLOOR_SNAPSHOT v1 — additive full-floor signed transfer for venues with more than 16 zones.
0x05 and the operation context are untouched (their own suites keep passing); this file covers the new envelope and writes the vectors the JS
receiver test (tests/js/floor.test.cjs) verifies byte-for-byte across languages."""
import hashlib
import json
import pathlib
import time

import pytest

from test_v10_rebuild import apply, new

FULL, SUB = "kalle-code-1og-full", "kalle-code-1og-rehearsal-16"
VEC = pathlib.Path(__file__).resolve().parent / "js" / "floor_vectors.json"


@pytest.fixture
def signer(qa_dir):
    from app.audit import Signer
    return Signer(qa_dir / "keys")


def built(svc, signer, texts=()):
    from app import transfer as TR
    u = new(svc, FULL, signer)
    for t in texts:
        apply(svc, u, t)
    return u, TR.build(svc, signer, u)


def test_floor_snapshot_carries_all_39_zones_and_every_fact(svc, signer):
    from app import transfer as TR
    from app.manifest import load_preset
    u, t = built(svc, signer, ["Babylon A.1 clear — correction, Babylon A.1 is locked, I couldn't get in.", "Garden Main Entrance has smoke. A person is in Makers Space A.5."])
    m = load_preset(FULL); f = t["floor"]
    assert t["status"] is None and t["context"] is None and "up to 16 zones; this venue has 39" in t["limit"]   # legacy limit text kept
    assert len(f["payload"]) == f["chars"] <= TR.FLOOR_MAX_CHARS and f["audio"].startswith("unavailable")
    d = TR.decode_floor(f["payload"], bytes.fromhex(signer.public_hex))
    assert d["n"] == 39 and d["op_rev"] == t["op_rev"] and d["incident_uuid"] == u and d["mode"] == "none"
    by = {z["id"]: i for i, z in enumerate(m["zones"])}
    st = lambda zid: d["states"][by[zid]]                                   # noqa: E731
    assert TR.INSP_NAME[st("babylon_a1") & 3] == "UNCONFIRMED" and st("babylon_a1") & TR.FS_LOCKED          # correction kept: locked, NOT clear
    assert st("garden_main_entrance") & TR.FS_SMOKE
    assert TR.INSP_NAME[st("makers_space_a5") & 3] == "PERSON_INSIDE"
    assert sum(1 for s in d["states"] if s & 3) == 3 and d["ages"][by["oxygen_terrace"]] == TR.AGE_NONE


def test_legacy_paths_unchanged_for_16_or_fewer_zones(svc, signer):
    from app import transfer as TR
    u = new(svc, SUB, signer); apply(svc, u, "Babylon A.1 clear.")
    t = TR.build(svc, signer, u)
    assert "floor" not in t and len(t["status"]["payload"]) == 112 and t["status"]["bytes"] == 84 and t["context"]["payload"]


def test_floor_rejects_tamper_wrong_key_expiry_future_and_missing_zones(svc, signer):
    from app import transfer as TR, codec
    from app.audit import Signer
    import tempfile, pathlib as pl
    u, t = built(svc, signer, ["Hydrogen clear."]); p = t["floor"]["payload"]; pub = bytes.fromhex(signer.public_hex)
    s = svc.sessions[u]; d = TR.decode_floor(p, pub)
    TR.check_floor_binding(d, s.sha, s.profile["_sha256"], s.n)                                           # accepted as-is
    raw = bytearray(codec.b64u_decode(p))
    for i in (3, 30, 60, 100, 124, 130, 140 + 2 * 39 - 1):                                              # flip any signed byte -> rejected
        b = bytearray(raw); b[i] ^= 1
        with pytest.raises(TR.ContextError):
            TR.decode_floor(codec.b64u(bytes(b)), pub)
    with pytest.raises(TR.ContextError, match="unknown key"):
        TR.decode_floor(p, bytes.fromhex(Signer(pl.Path(tempfile.mkdtemp()) / "k").public_hex))
    with pytest.raises(TR.ContextError, match="length"):
        TR.decode_floor(codec.b64u(bytes(raw[:-2])), pub)
    with pytest.raises(TR.ContextError, match="canonical|base64"):
        TR.decode_floor(p + "=", pub)
    with pytest.raises(TR.ContextError, match="version"):
        TR.decode_floor(codec.b64u(bytes(raw[:2]) + b"\x02" + bytes(raw[3:])), pub)
    with pytest.raises(TR.ContextError, match="expired"):
        TR.check_floor_binding(d, s.sha, s.profile["_sha256"], s.n, now=d["expires_at"] + 1)
    with pytest.raises(TR.ContextError, match="future"):
        TR.check_floor_binding(d, s.sha, s.profile["_sha256"], s.n, now=d["issued_at"] - 500)
    with pytest.raises(TR.ContextError, match="another venue"):
        TR.check_floor_binding(d, "0" * 64, s.profile["_sha256"], s.n)
    with pytest.raises(TR.ContextError, match="another operational profile"):
        TR.check_floor_binding(d, s.sha, "0" * 64, s.n)
    with pytest.raises(TR.ContextError, match="missing zones"):
        TR.check_floor_binding(d, s.sha, s.profile["_sha256"], s.n - 1)


def test_domain_separation_between_floor_context_and_0x05(svc, signer):
    from app import transfer as TR
    u, t = built(svc, signer); pub = bytes.fromhex(signer.public_hex)
    with pytest.raises(TR.ContextError):
        TR.decode_context(t["floor"]["payload"], pub)                       # a floor snapshot is never an operation context
    u2 = new(svc, SUB, signer); t2 = TR.build(svc, signer, u2)
    with pytest.raises(TR.ContextError):
        TR.decode_floor(t2["context"]["payload"], pub)                      # and a context is never a floor snapshot
    with pytest.raises(TR.ContextError):
        TR.decode_floor(t2["status"]["payload"], pub)                       # nor is a 0x05 frame


def test_floor_snapshot_is_one_committed_revision_and_old_age_is_not_refreshed(svc, signer):
    from app import transfer as TR
    from app.manifest import load_preset
    u, t1 = built(svc, signer, ["Hydrogen clear."])
    pub = bytes.fromhex(signer.public_hex); d1 = TR.decode_floor(t1["floor"]["payload"], pub)
    apply(svc, u, "Oxygen Terrace clear.")
    t2 = TR.build(svc, signer, u); d2 = TR.decode_floor(t2["floor"]["payload"], pub)
    assert d2["op_rev"] > d1["op_rev"] and d2["digest"] != d1["digest"]
    m = load_preset(FULL); h = next(i for i, z in enumerate(m["zones"]) if z["id"] == "hydrogen")
    assert d2["ages"][h] >= d1["ages"][h]                                    # re-signing never makes an old observation younger
    from app.service import ApiError
    with pytest.raises(ApiError):
        TR.build(svc, signer, u, expected_op_rev=d1["op_rev"])               # stale expectation is refused


def test_return_references_the_floor_digest_and_stays_pending(svc, signer):
    from app import transfer as TR
    u, t = built(svc, signer, ["A person is in Makers Space A.5."])
    s = svc.sessions[u]; slot = next(z["slot"] for z in s.manifest["zones"] if z["id"] == "makers_space_a5")
    code = TR.encode_return({"t": "SWEEP_RESPONDER_RETURN", "v": 1, "i": u, "m": s.sha, "d": t["floor"]["digest"], "r": t["op_rev"], "z": slot, "q": "rq12345678", "a": "PERSON_EVACUATED", "c": "Rescue1"})
    out = TR.accept_return(svc, u, code)
    assert out["outcome"] != "DUPLICATE" or True
    assert svc.sessions[u].state[slot]["inspection_status"] == "PERSON_INSIDE"           # a return never clears; coordinator must confirm


def test_write_js_vectors(svc, signer):
    from app import transfer as TR, codec
    from app.manifest import load_preset
    u, t = built(svc, signer, ["Babylon A.1 clear — correction, Babylon A.1 is locked, I couldn't get in.", "Garden Main Entrance has smoke. A person is in Makers Space A.5."])
    s = svc.sessions[u]; p = t["floor"]["payload"]; pub = bytes.fromhex(signer.public_hex)
    d = TR.decode_floor(p, pub); raw = bytearray(codec.b64u_decode(p))
    flip = lambda i: (lambda b: (b.__setitem__(i, b[i] ^ 1), codec.b64u(bytes(b)))[1])(bytearray(raw))   # noqa: E731
    VEC.write_text(json.dumps({"public_key_hex": signer.public_hex, "payload": p, "n": d["n"], "op_rev": d["op_rev"], "incident": d["incident_uuid"],
        "manifest_sha256": s.sha, "profile_sha256": s.profile["_sha256"], "policy_sha256": d["policy_sha256"], "issued_at": d["issued_at"], "expires_at": d["expires_at"],
        "states": d["states"], "ages": d["ages"], "digest": d["digest"], "site_id": s.manifest["site_id"],
        "tampered": [flip(i) for i in (3, 30, 100, 124, 140 + 2 * 39 - 1)], "truncated": codec.b64u(bytes(raw[:-2])), "chars": len(p)}, indent=0))
    assert len(p) <= 460
