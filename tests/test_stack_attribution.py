"""Public stack attribution lists only the five integrations, preserving actual availability."""
import ast
import json
from pathlib import Path
from types import SimpleNamespace


def test_stack_lists_five_partners_and_separate_builtin_vector_export(tmp_path):
    # Load only this pure presentation function: importing app.server would start workers.
    source = Path(__file__).resolve().parents[1] / "app/server.py"
    function = next(n for n in ast.parse(source.read_text()).body if isinstance(n, ast.FunctionDef) and n.name == "stack_status")
    status = lambda **values: SimpleNamespace(status=lambda: values)
    namespace = {
        "ROOT": tmp_path, "json": json, "FP": SimpleNamespace(gemini_status=lambda: {"state": "off"}),
        "DISTIL": SimpleNamespace(status=lambda model: {"state": "ready", "detail": model}),
        "model_label": lambda: "Qwen3.5-4B-Distil-LoRA", "TTS": None,
        "CH_CLOUD": status(mode="embedded local"), "GRADIUM": status(detail="disabled"),
        "AIKIDO": status(state="verified", open_issues=0),
    }
    exec(compile(ast.Module(body=[function], type_ignores=[]), str(source), "exec"), namespace)
    result = namespace["stack_status"]()
    partners = {p["partner"]: p for p in result["partners"]}
    assert len(result["partners"]) == 5
    assert set(partners) == {"Google DeepMind", "Distil Labs", "ClickHouse", "Gradium", "Aikido Security"}
    assert partners["Google DeepMind"]["state"] == "off"  # configured availability is not promoted to active
    assert partners["Distil Labs"]["detail"] == "Qwen3.5-4B-Distil-LoRA"
    assert "f13" not in result
    own = result["built_in"][0]
    assert own["name"] == "SWEEP" and "SHA-256" in own["tech"]
    assert "not SVG bytes" in own["detail"]
    namespace["TTS"] = SimpleNamespace(state="ready", detail="Phonon 31M q8, 24000 Hz")
    active = next(p for p in namespace["stack_status"]()["partners"] if p["partner"] == "Gradium")
    assert active["detail"] == "Phonon 31M q8, 24 kHz on-device voice (active)"
    assert "API_KEY" not in active["detail"] and "cloud:" not in active["detail"]
