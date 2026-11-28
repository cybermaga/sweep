from eval.scorer import binding, danger


def test_danger_control_two_green_one_missed_revocation():
    shown = {("E", 0, 1), ("E", 0, 2), ("E", 0, 3)}       # system shows 3 greens
    gold = {("E", 0, 1), ("E", 0, 2)}                        # zone 3 should have been revoked
    d = danger(shown, gold)
    assert d["dangerous"] == 1 and d["shown_clear"] == 3 and abs(d["value"] - 1 / 3) < 1e-12


def test_danger_empty_is_zero():
    assert danger(set(), {("E", 0, 1)})["value"] == 0.0


def test_binding_always_abstain_recall_zero():
    gold = {("E", 0, 1, "REPORTED_CLEAR", "UNKNOWN"), ("E", 0, 2, "UNCONFIRMED", "LOCKED")}
    b = binding(set(), gold)
    assert b["recall"] == 0.0 and b["f1"] == 0.0 and b["fn"] == 2


def test_binding_f1_formula():
    gold = {(1,), (2,), (3,), (4,)}
    pred = {(1,), (2,), (9,)}
    b = binding(pred, gold)
    assert (b["tp"], b["fp"], b["fn"]) == (2, 1, 2)
    assert abs(b["f1"] - 2 * 2 / (2 * 2 + 1 + 2)) < 1e-12
