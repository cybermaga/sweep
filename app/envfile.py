"""Load the project's local .env (KEY=VALUE lines) without overriding the real environment. Values are never logged."""
from __future__ import annotations

import os
import re
from pathlib import Path

_LINE = re.compile(r"^\s*(?:export\s+)?([A-Z][A-Z0-9_]{0,63})\s*=\s*(.*?)\s*$")


def load(path: str | Path, env=None) -> list[str]:
    """Returns the names that were set. Existing variables win; quotes around a value are removed; comments are ignored."""
    env = os.environ if env is None else env
    p = Path(path)
    try:
        if not p.is_file() or p.is_symlink() or p.stat().st_size > 64_000:
            return []
        text = p.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return []
    names = []
    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        m = _LINE.match(line)
        if not m:
            continue
        key, val = m.group(1), m.group(2)
        if len(val) >= 2 and val[0] == val[-1] and val[0] in "\"'":
            val = val[1:-1]
        elif " #" in val:
            val = val.split(" #", 1)[0].rstrip()
        if key not in env and val:
            env[key] = val
            names.append(key)
    return names
