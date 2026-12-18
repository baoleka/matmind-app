#!/usr/bin/env python3
"""Golden SM-2 parity grid (SPEC §9) — owned by F1.

Imports the LEGACY `schedule_review` from
~/bjj-study-tools/tools/quiz.py and dumps:

- `cases`: a sampled grid (q 0-5 x ef 1.3-3.0 x interval 0-400 x reps 0-5)
  plus explicit half-exact rounding inputs (q=4 keeps ef bit-exact, so
  ef=2.5 with an odd interval produces products like 2.5 / 7.5 / 12.5 that
  exercise Python's round-half-to-EVEN);
- `rounds`: raw Python round() results, including exact .5 halves where
  JS Math.round diverges (2.5 -> 2, 7.5 -> 8, 12.5 -> 12, -2.5 -> -2).

Output: tests/golden-sm2.json. vitest (tests/sm2.test.ts) asserts the TS
port matches every case EXACTLY (===, no tolerance).

Run with the legacy venv python (has rich installed):

    ~/bjj-study-tools/.venv/bin/python3 scripts/migrate/gen_golden_sm2.py

A plain python3 also works: rich is stubbed before importing quiz.py.
"""

import importlib.util
import json
import os
import sys
import types
from pathlib import Path

LEGACY_TOOLS = Path(os.environ.get("LEGACY_DIR") or Path.home() / "bjj-study-tools") / "tools"
OUT_PATH = Path(__file__).resolve().parents[2] / "tests" / "golden-sm2.json"


def _stub_rich() -> None:
    """quiz.py imports rich at module level; stub it when not installed."""
    if importlib.util.find_spec("rich") is not None:
        return
    rich = types.ModuleType("rich")
    for submodule, attr in [
        ("console", "Console"),
        ("panel", "Panel"),
        ("table", "Table"),
        ("text", "Text"),
    ]:
        module = types.ModuleType(f"rich.{submodule}")
        setattr(module, attr, type(attr, (), {"__init__": lambda self, *a, **k: None}))
        sys.modules[f"rich.{submodule}"] = module
        setattr(rich, submodule, module)
    sys.modules["rich"] = rich


def main() -> None:
    _stub_rich()
    sys.path.insert(0, str(LEGACY_TOOLS))
    import quiz  # noqa: E402  (legacy module, imported for schedule_review)

    qualities = range(6)
    eases = [1.3, 1.4, 1.5, 1.7, 1.9, 2.1, 2.3, 2.5, 2.6, 2.8, 3.0]
    intervals = [0, 1, 2, 3, 4, 5, 6, 7, 10, 13, 21, 30, 45, 90, 180, 400]
    reps_values = range(6)

    inputs = [
        (q, ef, interval, reps)
        for q in qualities
        for ef in eases
        for interval in intervals
        for reps in reps_values
    ]

    # Explicit half-exact rounding cases. q=4 leaves ef unchanged bit-for-bit
    # (0.1 - 1*(0.08 + 1*0.02) == 0.0 in IEEE-754), so ef=2.5 with odd
    # intervals yields exact .5 products; ef=1.5 likewise. q=5 with ef=2.4
    # gives ef'=2.5 exactly (2.4 + 0.1 rounds to 2.5).
    for interval in [1, 3, 5, 7, 9, 11, 13, 25, 101]:
        inputs.append((4, 2.5, interval, 2))
        inputs.append((4, 1.5, interval, 3))
        inputs.append((5, 2.4, interval, 2))

    cases = []
    for q, ef, interval, reps in inputs:
        new_ef, new_interval, new_reps = quiz.schedule_review(q, ef, interval, reps)
        cases.append(
            {
                "q": q,
                "ef": ef,
                "interval": interval,
                "reps": reps,
                "out": {"ef": new_ef, "interval": new_interval, "reps": new_reps},
            }
        )

    round_inputs = [
        0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 10.5, 12.5, 22.5, 45.5, 101.5,
        -0.5, -1.5, -2.5, -3.5,
        0.49999999999999994, 2.4999999999999996, 7.500000000000001, 9.1,
        1.0, 0.0, 400.0,
    ]
    rounds = [{"value": value, "rounded": round(value)} for value in round_inputs]

    payload = json.dumps({"cases": cases, "rounds": rounds}, separators=(",", ":"))
    OUT_PATH.write_text(payload + "\n")
    print(f"wrote {len(cases)} schedule_review cases + {len(rounds)} round cases -> {OUT_PATH}")


if __name__ == "__main__":
    main()
