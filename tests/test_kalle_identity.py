"""KALLE · CODE 1. OG — distinct physical spaces are distinct canonical zones; a report about one never mutates a neighbour.
Covers the alias-conflation blocker (Cape Canaveral B.15 / Otter Space B.16 under Dark Matter B.14, MF Room under Alexandria,
Hydrogen under COSMOS) on the new versioned manifests, the >16-zone transfer limit and the 16-room rehearsal subset."""
import uuid
import pytest

from test_v10_rebuild import analyze, apply, new, rid

FULL, SUB = "kalle-code-1og-full", "kalle-code-1og-rehearsal-16"


def slot(m, zid):
    return next(z["slot"] for z in m["zones"] if z["id"] == zid)


def insp(svc, u):
    return {z["slot"]: z["inspection"] for z in svc.view(u)["zones"]}


def test_manifest_has_no_cross_aliases_and_old_one_is_superseded():
    from app.manifest import load_preset, SUPERSEDED_PRESETS
    m = load_preset(FULL)
    assert len(m["zones"]) > 16                                  # not truncated, not grouped
    seen = {}
    for z in m["zones"]:
        for k in [z["name"].lower(), *[a.lower() for a in z["aliases"]]]:
            assert seen.setdefault(k, z["id"]) == z["id"], f"alias {k!r} belongs to both {seen[k]} and {z['id']}"
    for zid in ("cape_canaveral_b15", "otter_space_b16", "dark_matter_b14", "mf_room_b10", "alexandria_library", "hydrogen", "cosmos_community_space", "the_middle"):
        assert zid in {z["id"] for z in m["zones"]}
    assert "kalle-code-1og-16" in SUPERSEDED_PRESETS            # kept loadable for old incidents, never offered as a venue


@pytest.mark.parametrize("said,target,untouched", [
    ("Dark Matter B.14 clear.", "dark_matter_b14", ["cape_canaveral_b15", "otter_space_b16"]),
    ("Cape Canaveral B.15 clear.", "cape_canaveral_b15", ["dark_matter_b14", "otter_space_b16"]),
    ("Otter Space B.16 clear.", "otter_space_b16", ["dark_matter_b14", "cape_canaveral_b15"]),
    ("MF Room B.10 clear.", "mf_room_b10", ["alexandria_library", "the_middle"]),
    ("Alexandria Library clear.", "alexandria_library", ["mf_room_b10", "hans_zimmer_b12", "the_middle"]),
    ("Hydrogen clear.", "hydrogen", ["cosmos_community_space"]),
    ("COSMOS Community Space clear.", "cosmos_community_space", ["hydrogen"]),
])
def test_clear_never_leaks_to_a_neighbouring_named_space(svc, said, target, untouched):
    from app.manifest import load_preset
    m = load_preset(FULL); u = new(svc, FULL)
    before = insp(svc, u)
    apply(svc, u, said)
    after = insp(svc, u)
    assert after[slot(m, target)] == "REPORTED_CLEAR", said
    for z in untouched:
        assert after[slot(m, z)] == before[slot(m, z)] == "NO_REPORT", f"{said!r} must not touch {z}"
    assert sum(1 for k, v in after.items() if v != "NO_REPORT") == 1


def test_unmappable_or_vague_names_change_nothing(svc):
    u = new(svc, FULL)
    snap = insp(svc, u)
    for said in ("The whole floor is clear.", "Ground floor all clear!", "The room next to the kitchen is clear."):
        p = analyze(svc, u, said)
        assert p["status"] != "READY_TO_APPLY" or all(i.get("after", {}).get("inspection") in (None, "NO_REPORT") for i in p.get("items", []))
    assert insp(svc, u) == snap


def test_four_counts_sum_to_n_and_restrictions_are_independent(svc):
    from app.manifest import load_preset
    m = load_preset(FULL); u = new(svc, FULL); n = len(m["zones"])
    apply(svc, u, "Babylon A.1 clear — correction, Babylon A.1 is locked, I couldn't get in.")
    apply(svc, u, "Garden Main Entrance has smoke. A person is in Makers Space A.5.")
    v = svc.view(u)
    assert sum(v["counts"].values()) == n == 39
    z = {x["slot"]: x for x in v["zones"]}
    assert z[slot(m, "babylon_a1")]["inspection"] != "REPORTED_CLEAR" and z[slot(m, "babylon_a1")]["door"] == "LOCKED"
    assert z[slot(m, "garden_main_entrance")]["smoke"] and z[slot(m, "makers_space_a5")]["inspection"] == "PERSON_INSIDE"


def test_over_16_zones_has_no_compact_transfer_but_rehearsal_subset_has(svc, qa_dir):
    from app import transfer as TR
    from app.audit import Signer
    signer = Signer(qa_dir / "keys")
    from app.manifest import load_preset
    assert len(load_preset(SUB)["zones"]) == 16
    u_full = new(svc, FULL, signer); apply(svc, u_full, "Babylon A.1 clear.")
    t = TR.build(svc, signer, u_full)
    assert t["status"] is None and t["context"] is None and t["limit"] == "Compact signed transfer supports up to 16 zones; this venue has 39"
    u_sub = new(svc, SUB, signer); apply(svc, u_sub, "Babylon A.1 clear.")
    t2 = TR.build(svc, signer, u_sub)
    assert t2["status"] is not None and len(t2["status"]["payload"]) == 112 and not t2.get("limit")


def test_fire_with_smoke_in_garden_reroutes_or_reports_no_path_never_guesses():
    from app.manifest import load_preset, fingerprint
    from app import operational_profiles as OP
    m = load_preset(FULL); sha, _ = fingerprint(m); p = OP.load_for(m, sha); n = len(m["zones"]); g = slot(m, "garden_main_entrance")
    st = {i: {"inspection_status": "NO_REPORT"} for i in range(n)}
    base = OP.evaluate(m, p, st, {}, "fire", None); smoke = OP.evaluate(m, p, st, {g: {"smoke": True}}, "fire", None)
    for i in range(n):
        r = smoke["by_source"][str(i)]
        assert r["status"] in ("SIMULATED_PATH", "CONDITIONAL_PATH", "UNAVAILABLE")
        if r.get("zones") and i != g:
            assert g not in r["zones"][1:]                      # a smoke-excluded room is never traversed
    assert base["provenance"] == "DEMO_ASSUMPTION" and p["review"]["status"] == "NOT_REVIEWED"


def test_shelter_without_designated_target_is_unavailable():
    from app.manifest import load_preset, fingerprint
    from app import operational_profiles as OP
    m = load_preset(FULL); sha, _ = fingerprint(m); p = OP.load_for(m, sha); n = len(m["zones"])
    st = {i: {"inspection_status": "NO_REPORT"} for i in range(n)}
    r = OP.evaluate(m, p, st, {}, "shelter", None)
    assert r["targets"] == [] and all(v["status"] == "UNAVAILABLE" for v in r["by_source"].values())


def test_photo_traced_venues_never_guess_shelters_or_inner_rooms_from_names():
    from app.manifest import load_preset
    from app.protocols import resolve
    for site in (FULL, SUB):
        m = load_preset(site)
        names = [z["name"] for z in m["zones"]]
        for mode, ph in (("fire", None), ("earthquake", "post_shaking"), ("earthquake", "active_shaking"), ("shelter", None), ("blackout", None)):
            r = resolve(m, mode, ph)
            text = r["advisory"] + " " + " ".join(c["text"] for c in r["checklist"])
            assert not any(n in text for n in names), f"{site} {mode}: room name inferred into guidance: {text}"
            assert r["shelter_targets"] == [] and r["exposed"] == []
