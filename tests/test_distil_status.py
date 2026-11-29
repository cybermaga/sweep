"""Distil Labs status is never claimed without evidence: active only for the Distil LoRA on :8092, otherwise the receipt."""
from app import distil_status as D


def test_active_only_when_the_served_model_is_the_distil_lora():
    st = D.status("Qwen3.5-4B-Distil-LoRA-v3")
    assert st["state"] == "ready" and "88.7% binding F1 vs 66.7% base on blind_holdout_v3" in st["detail"]


def test_measured_but_not_loaded_is_said_plainly():
    st = D.status("Qwen3.5-4B-Q4_K_M.gguf")
    assert st["state"] == "measured" and "not loaded" in st["detail"]
    m = st["measured"]
    assert (m["episodes"], m["messages"]) == (47, 60) and round(m["f1"], 3) == 0.887 and round(m["base_f1"], 3) == 0.667
    assert round(m["danger"], 3) == 0.029 and m["base_danger"] == 0.0          # the one dangerous false clear stays visible


def test_no_receipt_no_claim(tmp_path, monkeypatch):
    monkeypatch.setattr(D, "RECEIPT", tmp_path / "missing.json")
    assert D.status(None)["state"] == "planned"
    (tmp_path / "bad.json").write_text("{not json")
    monkeypatch.setattr(D, "RECEIPT", tmp_path / "bad.json")
    assert D.status("Qwen3.5-4B-Q4_K_M.gguf")["state"] == "planned"


def test_receipt_carries_no_personal_paths():
    assert "/Users/" not in D.RECEIPT.read_text()
