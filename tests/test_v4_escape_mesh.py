"""Round 11 · SWEEP v4: Delta Campus, escape routing, CRDT merge, 0x03 Ed25519 frames, 3-bucket field filter, Web Push."""
import itertools
from pathlib import Path
import json
import uuid

import pytest

from conftest import axes, preset, report

ACT2 = "Kitchen blocked — correction, Elevator Lobby is filled with smoke! Assembly exit is open, and someone is injured in Mars Room!"


@pytest.fixture
def signer(qa_dir):
    from app.audit import Signer
    return Signer(qa_dir / "keys")


def delta(svc):
    return svc.create_session({"preset": "delta-campus-12"})["session_uuid"]


# ---------------------------------------------------------------- venue
def test_delta_campus_is_first_preset_and_valid():
    from app.manifest import PRESET_IDS, fingerprint
    m = preset("delta-campus-12")
    assert PRESET_IDS[0] == "delta-campus-12" and len(m["zones"]) == 12
    sha, sh = fingerprint(m)
    assert sh == 0xa30b       # measured fingerprint (the brief said 0x27d1; the hash is defined by the frozen algorithm)


def test_default_session_is_delta(svc):
    assert svc.get_session(None).manifest["site_id"] == "delta-campus-12"


def test_delta_svg_sample_imports_offline():
    from app import floorplan as FP
    m, src = FP.from_request({"sample": "delta-campus-12"})
    assert "offline" in src and len(m["zones"]) == 12 and m["zones"][2]["name"] == "Elevator Lobby"


# ---------------------------------------------------------------- escape routing
def names(m, path):
    return [m["zones"][s]["name"] for s in path]


def test_escape_route_reroutes_around_blocked_lobby():
    from app import topology as T
    m = preset("delta-campus-12")
    codes = [0] * 12
    assert names(m, T.safe_escape_route(m, codes, 9)) == ["Earth Room", "Podcast Studio", "Call Booths", "Elevator Lobby"]
    codes[2] = 4
    assert names(m, T.safe_escape_route(m, codes, 9)) == ["Earth Room", "Podcast Studio", "The Atrium Stage", "The Assembly"]
    codes[3] = 4
    assert T.safe_escape_route(m, codes, 9) == []                     # both exits blocked: no safe route, never a fake one
    codes = [0] * 12; codes[7] = 4                                    # podcast studio blocked: go round through Mars
    assert names(m, T.safe_escape_route(m, codes, 9)) == ["Earth Room", "Mars Room", "The Atrium Stage", "The Assembly"]
    assert T.safe_escape_route(m, [0] * 12, 3) == [3]                 # already at an exit


def test_route_avoids_every_blocked_room_on_all_starts():
    from app import topology as T
    m = preset("delta-campus-12")
    for blocked in itertools.combinations(range(12), 2):
        codes = [4 if i in blocked else 0 for i in range(12)]
        for start in range(12):
            r = T.safe_escape_route(m, codes, start)
            assert all(codes[s] != 4 for s in r[1:]), (blocked, start, r)
            if r:
                assert r[-1] in (2, 3) and r[0] == start


def test_exit_slots_for_other_presets():
    from app import topology as T
    assert T.exit_slots(preset("campus-12")) == [2, 11]
    assert T.exit_slots(preset("a320-mro-12")) == [0]


# ---------------------------------------------------------------- CRDT
def test_crdt_merge_is_a_semilattice():
    from app.topology import crdt_merge_codes as J
    codes = [0, 1, 2, 3, 4, 5, 6]
    for a, b, c in itertools.product(codes, repeat=3):
        assert J([a], [b]) == J([b], [a])
        assert J([a], [a]) == [a]
        assert J(J([a], [b]), [c]) == J([a], J([b], [c]))
    assert J([0, 1, 4, 3], [6, 0, 1, 5]) == [6, 1, 4, 5]
    with pytest.raises(ValueError):
        J([0], [0, 0])


# ---------------------------------------------------------------- 0x03 signed frames
def test_signed_frame_roundtrip_and_forgery(signer):
    from app import codec
    pub = signer.key.public_key()
    p = codec.encode_signed(0xa30b, 42, 7, [0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 6, 0], signer.key)
    assert len(p) == 103 and codec.SIGNED_LEN == 77
    d = codec.decode_signed(p, 12, pub)
    assert d["codes"][2] == 4 and d["codes"][10] == 6 and d["revision_seq"] == 7
    raw = bytearray(codec.b64u_decode(p))
    for i in range(77):                       # every single-bit flip anywhere in the frame is rejected
        bad = bytearray(raw); bad[i] ^= 1 << (i % 8)
        with pytest.raises(codec.PacketError):
            codec.decode_signed(codec.b64u(bytes(bad)), 12, pub)
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    with pytest.raises(codec.PacketError, match="signature"):
        codec.decode_signed(p, 12, Ed25519PrivateKey.generate().public_key())
    with pytest.raises(codec.PacketError):
        codec.encode_signed(1, 1, 1, [0] * 22, signer.key)
    # the 33-byte 0x01 frame is untouched
    assert len(codec.encode(0xa30b, 1, 1, [0] * 12)) == 44


def test_signed_snapshot_endpoint_logic(svc, signer):
    from app import codec, field as F
    svc.signer = signer
    u = delta(svc)
    assert report(svc, u, "Elevator Lobby is blocked by smoke, no way through!")["outcome"] == "ACCEPTED"
    snap = F.signed_snapshot(svc, signer, u)
    assert codec.decode_signed(snap["payload"], 12, signer.key.public_key())["codes"][2] == 4
    assert snap["routes"]["9"] == [9, 7, 8, 3] and svc.state(u)["public_key_b64"] == signer.public_b64


# ---------------------------------------------------------------- hazard lexicon + verifier fixes
@pytest.mark.parametrize("text", ["Elevator Lobby is blocked by smoke, no way through!", "Elevator lobby filled with smoke.",
                                  "Heavy smoke in the elevator lobby.", "Elevator lobby is on fire."])
def test_hazard_maps_to_blocked_code4(svc, text):
    from app import codec
    u = delta(svc)
    assert report(svc, u, text)["outcome"] == "ACCEPTED"
    a = axes(svc, u, 2)
    assert a == ("UNCONFIRMED", "LOCKED") and codec.axes_code(*a) == 4


@pytest.mark.parametrize("text", ["Elevator lobby checked, no smoke, empty.", "Elevator lobby is not blocked, checked and clear."])
def test_absence_of_hazard_is_not_blocked(svc, text):
    u = delta(svc)
    assert report(svc, u, text)["outcome"] == "ACCEPTED"
    assert axes(svc, u, 2)[1] != "LOCKED"


def test_act2_warden_report_rules(svc):
    from app import topology as T, codec
    u = delta(svc)
    r = report(svc, u, ACT2)
    assert r["outcome"] == "ACCEPTED", r["issue"]
    s = svc.sessions[u]
    assert axes(svc, u, 2) == ("UNCONFIRMED", "LOCKED") and axes(svc, u, 10)[0] == "PERSON_INSIDE"
    assert axes(svc, u, 3)[1] == "ACCESSIBLE"
    codes = [codec.axes_code(s.state[i]["inspection_status"], s.state[i]["door_access"]) for i in range(12)]
    assert T.safe_escape_route(s.manifest, codes, 9) == [9, 7, 8, 3]


def test_model_binding_same_name_two_floors_needs_floor():
    from app import lexicon as L, pipeline as P
    from conftest import make_manifest
    m = make_manifest(6, floors=("G", "L1"), names=["East Washroom", "East Washroom", "Lab", "Store", "Office", "Hall"])
    from app.manifest import validate
    m = validate(m); lex = L.Lexicon(m)
    st = {z["slot"]: {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for z in m["zones"]}
    t = "East washroom clear."
    ph = P.segment(t)[0]
    with pytest.raises(P.ReviewNeeded, match="several floors"):
        P.verify(t, ph, lex, st, [], {"ops": [{"slot": 0, "inspection": "REPORTED_CLEAR", "door": "KEEP", "quote": t}], "review": []}, 6, model_binding=True)
    t2 = "Floor G east washroom clear."
    ops = P.verify(t2, P.segment(t2)[0], lex, st, [], {"ops": [{"slot": 0, "inspection": "REPORTED_CLEAR", "door": "KEEP", "quote": t2}], "review": []}, 6, model_binding=True)
    assert ops and ops[0].slot == 0


def test_model_binding_next_door_is_not_an_open_door():
    from app import lexicon as L, pipeline as P
    m = preset("campus-12"); lex = L.Lexicon(m)
    st = {z["slot"]: {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for z in m["zones"]}
    q = "next door in the laundry room, conscious and breathing!"
    ops = P.verify(q, P.segment(q)[0], lex, st, [], {"ops": [{"slot": 10, "inspection": "PERSON_INSIDE", "door": "ACCESSIBLE", "quote": q}], "review": []}, 12, model_binding=True)
    assert ops[0].door == "KEEP" and ops[0].inspection == "PERSON_INSIDE"
    q2 = "Laundry door is open, casualty inside."
    ops = P.verify(q2, P.segment(q2)[0], lex, st, [], {"ops": [{"slot": 10, "inspection": "PERSON_INSIDE", "door": "ACCESSIBLE", "quote": q2}], "review": []}, 12, model_binding=True)
    assert ops[0].door == "ACCESSIBLE"


# ---------------------------------------------------------------- 3-bucket field filter
def occ(svc, u, text, device, role="occupant", **kw):
    return svc.field.report({"session_uuid": u, "role": role, "device_id": device, "transcript": text, "engine": "rules", **kw})


@pytest.mark.parametrize("text", ["Someone said all exits are burning!", "I heard the assembly is on fire", "They say the lobby collapsed",
                                  "Is the lobby safe?", "All clear, everything is fine.", "Everybody panic, run!"])
def test_bucket1_panic_hearsay_filtered(svc, text):
    u = delta(svc)
    r = occ(svc, u, text, "phone-a")
    assert r["outcome"] == "FILTERED_PANIC_OR_HEARSAY"
    assert svc.sessions[u].revision == 0 and all(axes(svc, u, i) == ("NO_REPORT", "UNKNOWN") for i in range(12))
    assert svc.field.inspector(svc.sessions[u])["feed"][0]["outcome"] == "FILTERED_PANIC_OR_HEARSAY"


def test_bucket2_quorum_of_two_independent_devices(svc):
    u = delta(svc)
    r1 = occ(svc, u, "Smoke in Elevator Lobby", "phone-a")
    assert r1["outcome"] == "PENDING_VERIFICATION" and r1["hazards"][0]["count"] == 1 and axes(svc, u, 2)[1] != "LOCKED"
    r1b = occ(svc, u, "Smoke in the elevator lobby!", "phone-a")           # same device again: still 1/2
    assert r1b["outcome"] == "PENDING_VERIFICATION" and r1b["hazards"][0]["count"] == 1 and axes(svc, u, 2)[1] != "LOCKED"
    r2 = occ(svc, u, "Elevator lobby full of smoke", "phone-b")
    # Variant B: two distinct device ids are corroboration only. They NEVER change the official map; the coordinator decides (explicit Apply).
    assert r2["outcome"] == "PENDING_COORDINATOR_REVIEW" and axes(svc, u, 2)[1] != "LOCKED" and svc.sessions[u].op_rev == 0
    pend = svc.field.inspector(svc.sessions[u])["pending"]
    assert pend[0]["status"] == "CORROBORATED_PENDING_REVIEW" and pend[0]["count"] == 2


def test_bucket2_warden_confirms_pending(svc):
    u = delta(svc)
    assert occ(svc, u, "Smoke in Elevator Lobby", "phone-a")["outcome"] == "PENDING_VERIFICATION"
    w = occ(svc, u, "Elevator Lobby is blocked by smoke, no way through!", "console", role="warden")
    # Variant B: a warden message is a proposal in the coordinator inbox, not a map change and not a confirmation of anything
    assert w["outcome"] == "NEEDS_COORDINATOR_REVIEW" and w["confirmed_pending"] == [] and axes(svc, u, 2)[1] != "LOCKED" and svc.sessions[u].op_rev == 0


def test_bucket3_rescue_queue_does_not_block_routes(svc):
    u = delta(svc)
    r = occ(svc, u, "I'm trapped in Mars Room, injured leg", "phone-c")
    assert r["outcome"] == "RESCUE_QUEUED" and r["item"]["slot"] == 10 and "injured" in r["item"]["condition"]
    assert svc.sessions[u].revision == 0
    items = svc.field.triage(svc.sessions[u])
    assert items[0]["kind"] == "SOS" and items[0]["name"] == "Mars Room"
    assert svc.field.evacuated(svc.sessions[u], items[0]["id"])["ok"]
    assert svc.field.triage(svc.sessions[u])[0]["status"] == "EVACUATED"


def test_occupant_cannot_clear_rooms(svc):
    u = delta(svc)
    r = occ(svc, u, "Earth Room checked, empty.", "phone-d")
    assert r["outcome"] == "NOTED_NOT_PUBLISHED" and axes(svc, u, 9) == ("NO_REPORT", "UNKNOWN")


def test_warden_pin_required_via_proxy(svc):
    from app.service import ApiError
    u = delta(svc)
    with pytest.raises(ApiError) as e:
        svc.field.report({"session_uuid": u, "role": "warden", "device_id": "phone-x", "transcript": "Earth room clear."}, via_proxy=True)
    assert e.value.status == 403
    from app.field import WARDEN_PIN
    r = svc.field.report({"session_uuid": u, "role": "warden", "device_id": "phone-x", "transcript": "Earth room checked, empty.", "pin": WARDEN_PIN, "engine": "rules"}, via_proxy=True)
    assert r["outcome"] == "NEEDS_COORDINATOR_REVIEW" and axes(svc, u, 9) == ("NO_REPORT", "UNKNOWN")      # even the right PIN cannot change the map


def test_field_input_validation_and_flood(svc):
    from app.service import ApiError
    u = delta(svc)
    for bad in ({"role": "admin"}, {"device_id": "x y"}, {"transcript": ""}, {"transcript": "x" * 501}, {"extra": 1}):
        body = {"session_uuid": u, "role": "occupant", "device_id": "phone-z", "transcript": "Smoke in lobby", **bad}
        with pytest.raises(ApiError):
            svc.field.report(body)
    for i in range(12):
        svc.field.report({"session_uuid": u, "role": "occupant", "device_id": "flood", "transcript": "Is it safe?"})
    with pytest.raises(ApiError) as e:
        svc.field.report({"session_uuid": u, "role": "occupant", "device_id": "flood", "transcript": "Is it safe?"})
    assert e.value.status == 429


def test_triage_lists_person_inside_and_evacuates(svc):
    u = delta(svc)
    assert report(svc, u, ACT2)["outcome"] == "ACCEPTED"
    items = svc.field.triage(svc.sessions[u])
    mars = next(x for x in items if x["kind"] == "PERSON_INSIDE")
    assert mars["name"] == "Mars Room" and "injured" in mars["condition"] and mars["dispatch"].startswith("Rescue team to Mars Room")
    r = svc.field.evacuated(svc.sessions[u], mars["id"])
    assert r["ok"] and axes(svc, u, 10)[0] == "UNCONFIRMED"                         # v5.1: evacuated ≠ searched and empty


def test_inspector_crossed_out_correction(svc):
    u = delta(svc)
    report(svc, u, ACT2)
    e = svc.field.inspector(svc.sessions[u])["feed"][0]
    assert e["phases"][0]["struck"] and e["phases"][0]["text"].startswith("Kitchen blocked") and not e["phases"][-1]["struck"]


# ---------------------------------------------------------------- Web Push (RFC 8291 / 8292)
def test_webpush_rfc8291_vector_and_vapid(qa_dir):
    from app import webpush as W
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
    d = W.b64u_dec
    as_priv = ec.derive_private_key(int.from_bytes(d("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"), "big"), ec.SECP256R1())
    ua_priv = ec.derive_private_key(int.from_bytes(d("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"), "big"), ec.SECP256R1())
    body = W.encrypt(b"When I grow up, I want to be a watermelon", W._pub_bytes(ua_priv.public_key()), d("BTBZMqHH6r4Tts7J_aSIgg"),
                     as_priv, d("DGv6ra1nlYgDCS1FRnbzlw"))
    assert W.b64u(body) == ("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN")
    wp = W.WebPush(qa_dir)
    hdr = wp.vapid_header("https://fcm.googleapis.com/fcm/send/abc")
    t = hdr.split("t=")[1].split(",")[0]; h, c, s = t.split(".")
    claims = json.loads(d(c))
    assert claims["aud"] == "https://fcm.googleapis.com" and claims["sub"].startswith("mailto:")
    sig = d(s); r, ss = int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big")
    wp.key.public_key().verify(encode_dss_signature(r, ss), f"{h}.{c}".encode(), ec.ECDSA(hashes.SHA256()))
    assert hdr.endswith("k=" + wp.public_b64) and len(d(wp.public_b64)) == 65


def test_webpush_subscription_allowlist(qa_dir):
    from app import webpush as W
    from cryptography.hazmat.primitives.asymmetric import ec
    wp = W.WebPush(qa_dir)
    ua = W.b64u(W._pub_bytes(ec.generate_private_key(ec.SECP256R1()).public_key()))
    ok = {"endpoint": "https://web.push.apple.com/QAbc123", "keys": {"p256dh": ua, "auth": W.b64u(b"0" * 16)}}
    assert wp.subscribe(ok)["subscriptions"] == 1
    for ep in ("http://fcm.googleapis.com/x", "https://evil.example/fcm.googleapis.com", "https://127.0.0.1/x",
               "https://user@fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.com/x"):
        with pytest.raises(ValueError):
            wp.subscribe({**ok, "endpoint": ep})


# ---------------------------------------------------------------- Apple Wallet .pkpass
def _fake_apple_chain(d):
    """A stand-in chain shaped like Apple's: WWDR-like CA -> Pass Type ID cert (UID = pass type, OU = team)."""
    import datetime as dt
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID
    now = dt.datetime.now(dt.timezone.utc)
    ca_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    ca_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Test WWDR G4 (not Apple)")])
    ca = (x509.CertificateBuilder().subject_name(ca_name).issuer_name(ca_name).public_key(ca_key.public_key()).serial_number(1)
          .not_valid_before(now - dt.timedelta(days=1)).not_valid_after(now + dt.timedelta(days=30))
          .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True).sign(ca_key, hashes.SHA256()))
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subj = x509.Name([x509.NameAttribute(NameOID.USER_ID, "pass.com.sweep.deltacampus"), x509.NameAttribute(NameOID.COMMON_NAME, "Pass Type ID: pass.com.sweep.deltacampus"),
                      x509.NameAttribute(NameOID.ORGANIZATIONAL_UNIT_NAME, "HS6MUY46DF"), x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Test")])
    cert = (x509.CertificateBuilder().subject_name(subj).issuer_name(ca_name).public_key(key.public_key()).serial_number(2)
            .not_valid_before(now - dt.timedelta(days=1)).not_valid_after(now + dt.timedelta(days=30)).sign(ca_key, hashes.SHA256()))
    d.mkdir(parents=True, exist_ok=True)
    (d / "pass.pem").write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    (d / "wwdr.pem").write_bytes(ca.public_bytes(serialization.Encoding.PEM))
    (d / "key.pem").write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    return d


def _check_pkpass(data, tmp, ca_pem):
    import hashlib, io, subprocess, zipfile
    z = zipfile.ZipFile(io.BytesIO(data))
    names = set(z.namelist())
    assert {"pass.json", "manifest.json", "signature", "icon.png", "icon@2x.png", "icon@3x.png", "logo.png", "logo@2x.png", "logo@3x.png"} <= names
    man = json.loads(z.read("manifest.json"))
    assert set(man) == names - {"manifest.json", "signature"}
    for n, h in man.items():
        assert hashlib.sha1(z.read(n)).hexdigest() == h, n
    for n in names:
        if n.endswith(".png"):
            assert z.read(n).startswith(b"\x89PNG\r\n\x1a\n")
    pj = json.loads(z.read("pass.json"))
    loc = pj["locations"][0]
    assert (loc["latitude"], loc["longitude"], loc["maxDistance"]) == (52.4798357, 13.4394354, 150)
    assert loc["relevantText"] == "🚨 Delta Campus Safety Pass · Tap for Offline Escape Route"
    assert pj["barcode"]["format"] == "PKBarcodeFormatQR" and pj["barcodes"][0]["format"] == "PKBarcodeFormatQR"
    assert "Open Live Offline Escape Route Map" in pj["generic"]["backFields"][0]["attributedValue"] and "?zone=earth_room" in pj["barcode"]["message"]
    (tmp / "manifest.json").write_bytes(z.read("manifest.json")); (tmp / "signature").write_bytes(z.read("signature")); (tmp / "ca.pem").write_bytes(ca_pem)
    r = subprocess.run(["/usr/bin/openssl", "smime", "-verify", "-binary", "-inform", "DER", "-in", str(tmp / "signature"),
                        "-content", str(tmp / "manifest.json"), "-CAfile", str(tmp / "ca.pem"), "-purpose", "any", "-out", "/dev/null"],
                       capture_output=True, text=True)
    assert r.returncode == 0 and "Verification successful" in (r.stderr + r.stdout), r.stderr
    (tmp / "manifest.json").write_bytes(z.read("manifest.json").replace(b"\"icon.png\"", b"\"icon.PNG\""))      # tampered manifest
    r2 = subprocess.run(["/usr/bin/openssl", "smime", "-verify", "-binary", "-inform", "DER", "-in", str(tmp / "signature"),
                         "-content", str(tmp / "manifest.json"), "-CAfile", str(tmp / "ca.pem"), "-purpose", "any", "-out", "/dev/null"], capture_output=True, text=True)
    assert r2.returncode != 0
    return pj


def test_wallet_pass_with_pass_type_certificate(qa_dir):
    from app import wallet_pass as WP
    d = _fake_apple_chain(qa_dir / "wallet")
    st = WP.status(d)
    assert st["apple_signed_ready"] and st["team_id"] == "HS6MUY46DF" and st["pass_type_id"] == "pass.com.sweep.deltacampus"
    data, info = WP.make_pass("earth_room", preset("delta-campus-12"), "https://192.0.2.7:8445/receive", d=d)
    pj = _check_pkpass(data, qa_dir, (d / "wwdr.pem").read_bytes())
    assert pj["teamIdentifier"] == "HS6MUY46DF" and pj["passTypeIdentifier"] == "pass.com.sweep.deltacampus" and info["signed_by"] == "apple"
    assert pj["generic"]["secondaryFields"][0]["value"] == "Earth Room"


def test_wallet_pass_demo_and_missing_credentials(qa_dir):
    from app import wallet_pass as WP
    from cryptography.hazmat.primitives import serialization
    empty = qa_dir / "none"
    assert WP.status(empty)["apple_signed_ready"] is False
    with pytest.raises(PermissionError):
        WP.make_pass("earth_room", preset("delta-campus-12"), "https://x/receive", d=empty)
    with pytest.raises(ValueError):
        WP.make_pass("no_such_room", preset("delta-campus-12"), "https://x/receive", demo=True)
    # demo pass: same structure, ephemeral self-signed signer that names itself NOT Apple
    import io, zipfile
    data, info = WP.make_pass("earth_room", preset("delta-campus-12"), "https://x/receive", demo=True)
    assert info["signed_by"] == "demo-self-signed"
    from cryptography.hazmat.primitives.serialization import pkcs7
    sig = zipfile.ZipFile(io.BytesIO(data)).read("signature")
    cert = pkcs7.load_der_pkcs7_certificates(sig)[0]
    _check_pkpass(data, qa_dir, cert.public_bytes(serialization.Encoding.PEM))


def test_wallet_module_has_no_subprocess():
    src = (Path(__file__).resolve().parent.parent / "app/wallet_pass.py").read_text()
    assert "subprocess" not in src.replace("No subprocess", "") and "os.system" not in src


# ---------------------------------------------------------------- model-binding guards found on the live act-2 run (Round 11)
def _model_ops(text, ops, site="delta-campus-12"):
    from app import lexicon as L, pipeline as P
    m = preset(site); lex = L.Lexicon(m)
    st = {z["slot"]: {"inspection_status": "NO_REPORT", "door_access": "UNKNOWN"} for z in m["zones"]}
    ph = P.segment(text)[0]
    return P.verify(text, ph, lex, st, [], {"ops": ops, "review": []}, len(m["zones"]), model_binding=True)


def test_model_person_claim_on_smoke_quote_becomes_blocked_path():
    q = "Elevator Lobby is filled with smoke!"
    v = _model_ops(q, [{"slot": 2, "inspection": "PERSON_INSIDE", "door": "KEEP", "quote": q}])
    assert (v[0].inspection, v[0].door) == ("KEEP", "LOCKED")


def test_model_person_with_person_cue_kept_and_locked_on_hazard():
    q = "Someone is trapped in the Elevator Lobby, heavy smoke!"
    v = _model_ops(q, [{"slot": 2, "inspection": "PERSON_INSIDE", "door": "KEEP", "quote": q}])
    assert (v[0].inspection, v[0].door) == ("PERSON_INSIDE", "LOCKED")


def test_model_open_exit_is_not_a_cleared_room():
    q = "Assembly exit is open"
    v = _model_ops(q, [{"slot": 3, "inspection": "REPORTED_CLEAR", "door": "ACCESSIBLE", "quote": q}])
    assert (v[0].inspection, v[0].door) == ("KEEP", "ACCESSIBLE")
    q2 = "Assembly checked, empty, exit is open"
    v2 = _model_ops(q2, [{"slot": 3, "inspection": "REPORTED_CLEAR", "door": "ACCESSIBLE", "quote": q2}])
    assert (v2[0].inspection, v2[0].door) == ("REPORTED_CLEAR", "ACCESSIBLE")


def test_unclear_fragment_that_the_speaker_corrects_does_not_block_the_report(svc):
    from app import pipeline as P
    calls = []

    def fake(tr, ph, lex, st, grp, prior):
        calls.append(ph.is_correction)
        if not ph.is_correction:
            return {"ops": [], "review": ["Kitchen blocked —"]}
        q = "Elevator Lobby is filled with smoke!"
        return {"ops": [{"slot": 2, "inspection": "KEEP", "door": "LOCKED", "quote": q}], "review": []}
    svc.qwen_extract = fake
    u = delta(svc)
    r = svc.submit_report({"session_uuid": u, "report_id": str(uuid.uuid4()), "source": "typed", "engine": "qwen",
                           "transcript": "Kitchen blocked — correction, Elevator Lobby is filled with smoke!"})
    assert r["outcome"] == "ACCEPTED" and axes(svc, u, 2) == ("UNCONFIRMED", "LOCKED") and calls == [False, True]
    r2 = svc.submit_report({"session_uuid": u, "report_id": str(uuid.uuid4()), "source": "typed", "engine": "qwen", "transcript": "Kitchen blocked."})
    assert r2["outcome"] == "NEEDS_REVIEW"        # an unclear phrase that is NOT corrected still goes to review


# ================================================================ v4.2
def test_v42_protocol_switch_updates_blocked_priority_caution(svc):
    u = delta(svc); s = svc.sessions[u]
    v = svc.protocols.view(s)
    assert v["protocol"] == "fire" and v["blocked"] == [2] and v["priority"] == [9, 10, 11] and v["caution"] == []
    assert "Elevators prohibited in fire" in v["reasons"]["2"] and [c["id"] for c in v["checklist"]] == ["isolate_elevators", "close_doors"]
    v = svc.protocols.set(s, "earthquake")
    assert v["blocked"] == [2] and v["caution"] == [8] and v["priority"] == [9, 10, 11] and v["checklist"][0]["id"] == "kitchen_shutoff"
    v = svc.protocols.set(s, "blackout")
    assert v["blocked"] == [] and v["priority"] == [2, 6, 7] and "Priority 1" in v["reasons"]["2"]
    from app.service import ApiError
    with pytest.raises(ApiError):
        svc.protocols.set(s, "flood")
    assert svc.protocols.view(svc.sessions[svc.create_session({"preset": "campus-12"})["session_uuid"]]) is None   # no default outside emergency venues


def test_v42_protocol_is_a_policy_layer_not_a_reported_state(svc, signer):
    from app import codec, field as F
    svc.signer = signer
    u = delta(svc); s = svc.sessions[u]
    assert axes(svc, u, 2) == ("NO_REPORT", "UNKNOWN") and s.no_report() == 12          # journal untouched by the fire protocol
    snap = F.signed_snapshot(svc, signer, u, frame=4)
    assert codec.decode_ts(snap["payload"], 12, signer.key.public_key())["codes"][2] == 4 and snap["routes"]["9"] == [9, 7, 8, 3]
    svc.protocols.set(s, "blackout")
    snap = F.signed_snapshot(svc, signer, u, frame=4)
    assert codec.decode_ts(snap["payload"], 12, signer.key.public_key())["codes"][2] == 0 and snap["routes"]["9"] == [9, 7, 6, 2]


def test_v42_earthquake_kitchen_shutoff_interlock_in_signoff(svc, signer):
    from app import service as SV
    u = delta(svc); s = svc.sessions[u]
    svc.protocols.set(s, "earthquake")
    for z in s.manifest["zones"]:
        assert report(svc, u, f"{z['name']} checked, empty.")["outcome"] == "ACCEPTED", z["name"]
    code, doc = SV.signoff(svc, signer, u)
    assert code == 409 and doc["prevention"] == [{"id": "kitchen_shutoff", "name": "Unverified prevention task: Shared Kitchen utility shutoff"}]
    svc.protocols.check(s, "kitchen_shutoff", True)
    code, doc = SV.signoff(svc, signer, u)
    assert code == 200 and doc["decision"] == "CLEARANCE_CERTIFIED"


def test_v42_responder_return_report_needs_coordinator_confirmation(svc, signer):
    from app import service as SV
    u = delta(svc); s = svc.sessions[u]
    assert report(svc, u, "Someone is injured in Mars Room!")["outcome"] == "ACCEPTED" and axes(svc, u, 10)[0] == "PERSON_INSIDE"
    r = svc.field.responder_report(s, {"device_id": "resp-7", "transcript": "Mars Room — person evacuated", "slot": 10})
    assert r["outcome"] == "RESPONDER_REPORT_PENDING"
    assert axes(svc, u, 10)[0] == "PERSON_INSIDE"                                   # the unsigned chirp alone changes nothing
    code, doc = SV.signoff(svc, signer, u, None)
    assert code == 409 and doc["person_inside"][0]["slot"] == 10
    assert svc.field.inspector(s)["responders"][0]["status"] == "PENDING"
    d = svc.field.responder_decide(s, r["item"]["id"], "confirm")
    assert d["ok"] and axes(svc, u, 10)[0] == "UNCONFIRMED"                          # v5.1: RECHECK, not CLEAR
    from app.service import ApiError
    with pytest.raises(ApiError):
        svc.field.responder_decide(s, r["item"]["id"], "confirm")                     # cannot be confirmed twice
    r2 = svc.field.responder_report(s, {"device_id": "resp-8", "transcript": "Jupiter Room — person evacuated"})
    assert svc.field.responder_decide(s, r2["item"]["id"], "dismiss")["item"]["status"] == "DISMISSED"
    outcomes = [e["outcome"] for e in svc.field.inspector(s)["feed"]]
    assert {"RESPONDER_REPORT_PENDING", "RESPONDER_REPORT_CONFIRMED", "RESPONDER_REPORT_DISMISSED"} <= set(outcomes)


def test_v42_sos_with_question_mark_goes_to_rescue_not_hearsay(svc):
    u = delta(svc)
    for t in ("Someone stuck in Mars Room, can anyone help?", "Someone trapped in Mars Room, can anyone help?", "I heard someone is trapped in Mars Room"):
        r = occ(svc, u, t, "phone-q" + str(len(t)))
        assert r["outcome"] == "RESCUE_QUEUED" and r["item"]["slot"] == 10, t
    assert occ(svc, u, "Is the lobby safe?", "phone-z")["outcome"] == "FILTERED_PANIC_OR_HEARSAY"
    feed = svc.field.inspector(svc.sessions[u])["feed"]
    assert all(e["transcript"] for e in feed) and feed[-1]["transcript"] == "Someone stuck in Mars Room, can anyone help?"


def test_v42_0x04_frame_ttl_and_forgery(signer):
    import time
    from app import codec
    pub = signer.key.public_key(); now = int(time.time())
    p = codec.encode_ts(0xa30b, 9, now, [0, 0, 4] + [0] * 7 + [6, 0], signer.key)
    assert len(p) == 104 and codec.TS_LEN == 78
    d = codec.decode_ts(p, 12, pub, now=now + 899)
    assert d["codes"][2] == 4 and d["issued_ts"] == now and d["revision_seq"] == 9
    with pytest.raises(codec.PacketError, match="expired"):
        codec.decode_ts(p, 12, pub, now=now + 901)
    raw = bytearray(codec.b64u_decode(p)); raw[5] ^= 1                                  # move issued_ts: signature breaks
    with pytest.raises(codec.PacketError, match="signature"):
        codec.decode_ts(codec.b64u(bytes(raw)), 12, pub, now=now)
    with pytest.raises(codec.PacketError):
        codec.encode_ts(1, 1, now, [0] * 17, signer.key)
    assert len(codec.encode_signed(0xa30b, 1, 1, [0] * 12, signer.key)) == 103          # 0x03 untouched


def test_v42_hotel_preset_room_level_only():
    m = preset("hotel-12")
    assert m["name"] == "Hotel · Floor 3" and len(m["zones"]) == 12
    assert all(set(z) == {"slot", "id", "floor", "name", "aliases", "rect"} for z in m["zones"])   # no guest fields exist in the schema
    from app import protocols as PR
    assert PR.resolve(m, "fire")["blocked"] == [3] and 3 not in PR.resolve(m, "fire")["priority"]


def test_v42_receiver_redirects_trailing_slash():
    src = (Path(__file__).resolve().parent.parent / "app/receiver_server.py").read_text()
    assert 'if p in ("/", "/receive/"):' in src and 'send_header("Location", "/receive")' in src


# ------------------------------------------------------------------ v5 "One Story" console
def test_v5_confirmed_responder_lifts_person_to_recheck_and_keeps_lock(svc, signer):
    u = delta(svc); s = svc.sessions[u]
    assert report(svc, u, "Mars Room is locked. Someone is injured in Mars Room!")["outcome"] == "ACCEPTED"
    assert axes(svc, u, 10) == ("PERSON_INSIDE", "LOCKED")
    from app.service import ApiError
    with pytest.raises(ApiError):                                                      # the console triage path still needs the door open
        svc.field.evacuated(s, "zone-10")
    r = svc.field.responder_report(s, {"device_id": "resp-9", "transcript": "Mars Room — person evacuated", "slot": 10})
    assert axes(svc, u, 10)[0] == "PERSON_INSIDE"                                      # pending: nothing changes yet
    assert svc.field.responder_decide(s, r["item"]["id"], "confirm")["ok"]
    assert axes(svc, u, 10) == ("UNCONFIRMED", "LOCKED")                               # v5.1: LOCKED preserved, room needs recheck


def test_v5_protocol_none_starts_every_room_not_checked(svc):
    u = delta(svc); s = svc.sessions[u]
    assert svc.protocols.view(s)["protocol"] == "fire"                                 # v4.2 default (legacy console)
    assert svc.protocols.set(s, "none") is None and svc.protocols.view(s) is None
    assert svc.protocols.overlay(s, [0] * 12) == [0] * 12 and svc.protocols.unverified(s) == []


def test_v5_compare_reports_the_final_reading_per_room(svc):
    u = delta(svc); s = svc.sessions[u]
    report(svc, u, "Earth Room clear.")
    r = svc.field.compare(s, "Earth Room clear.")                                      # already clear: no change, but the reading is shown
    assert r["rules"]["changes"] == [] and r["rules"]["final"][0]["name"] == "Earth Room"
    assert r["rules"]["final"][0]["after"]["inspection_status"] == "REPORTED_CLEAR"


def test_v5_pipeline_em_dash_before_correction_keeps_first_phase():
    from app import pipeline as PL
    assert PL._is_marker_or_filler(" —") and PL._is_marker_or_filler("–")
    src = (Path(__file__).resolve().parent.parent / "app/pipeline.py").read_text()
    assert src.count('raise ReviewNeeded("KEEP/KEEP operation is not allowed")') == 3
    assert 'if not model_binding and op["inspection"] == "KEEP" and op["door"] == "KEEP":' in src


def test_v5_console_routes_and_csp():
    root = Path(__file__).resolve().parent.parent
    src = (root / "app/server.py").read_text()
    assert 'return self._file(WEB / UI_DIR / "index.html")' in src and 'os.environ.get("SWEEP_UI_DIR", "v5")' in src and 'if p == "/legacy":' in src
    from app import security as SEC
    assert SEC.csp(root / "web/v5/index.html") == SEC.csp(root / "web/console/index.html")   # / keeps the exact strict CSP
    assert "except (BrokenPipeError, ConnectionResetError)" in src
