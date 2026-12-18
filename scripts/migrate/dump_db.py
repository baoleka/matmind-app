#!/usr/bin/env python3
"""Dump the legacy SQLite DB (data/bjj.db) to legacy-db.json (SPEC §12).

python3 stdlib only. Timestamps are dumped NAIVE exactly as stored (legacy
wrote `datetime.now().isoformat()` in Europe/Paris local time); migrate.ts
performs the Europe/Paris -> UTC ISO Z conversion.

Usage:
    python3 scripts/migrate/dump_db.py [db_path] [out_path]
"""

import json
import os
import sqlite3
import sys
from pathlib import Path

DEFAULT_DB = Path(os.environ.get("LEGACY_DIR") or Path.home() / "bjj-study-tools") / "data" / "bjj.db"
DEFAULT_OUT = Path(__file__).resolve().parent / "legacy-db.json"

CARD_COLUMNS = (
    "id, source_file, section_id, technique_name, position_name, "
    "ease_factor, interval_days, repetitions, next_review, last_review, created_at"
)
REVIEW_COLUMNS = "id, card_id, quality, reviewed_at"


def main(argv: list[str]) -> int:
    db_path = Path(argv[1]) if len(argv) > 1 else DEFAULT_DB
    out_path = Path(argv[2]) if len(argv) > 2 else DEFAULT_OUT

    if not db_path.exists():
        print(f"error: legacy db not found at {db_path}", file=sys.stderr)
        return 1

    con = sqlite3.connect(str(db_path))
    con.row_factory = sqlite3.Row
    try:
        cards = [
            dict(row)
            for row in con.execute(f"SELECT {CARD_COLUMNS} FROM cards ORDER BY id")
        ]
        review_log = [
            dict(row)
            for row in con.execute(
                f"SELECT {REVIEW_COLUMNS} FROM review_log ORDER BY id"
            )
        ]
    finally:
        con.close()

    payload = {"cards": cards, "review_log": review_log}
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n")
    print(f"wrote {out_path}: {len(cards)} cards, {len(review_log)} review_log rows")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
