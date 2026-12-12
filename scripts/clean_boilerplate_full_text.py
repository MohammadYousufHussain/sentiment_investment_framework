#!/usr/bin/env python3
"""Reset full_text rows that hold cookie/consent-wall text so they can be
re-scraped (python3 scripts/backfill_full_text.py) or fall back to summaries.

Usage: python3 scripts/clean_boilerplate_full_text.py [--dry-run]
"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

from src.db.database import Database
from src.ingestion.full_text import looks_like_boilerplate

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    db = Database()
    with db.connect() as conn:
        rows = conn.execute("SELECT id, full_text FROM articles WHERE full_text IS NOT NULL").fetchall()
        bad = [r["id"] for r in rows if looks_like_boilerplate(r["full_text"])]
        print(f"{len(bad)} boilerplate rows of {len(rows)}")
        if not args.dry_run:
            for i in bad:
                conn.execute(
                    "UPDATE articles SET full_text = NULL, full_text_status = 'consent_wall' WHERE id = ?", (i,))
            conn.commit()
            print("Reset.")
