"""Refresh config/sec_company_tickers.json (the company-search / NER reference list).

The SEC requires a contact in the User-Agent; set SEC_CONTACT (e.g. an email).
    SEC_CONTACT=you@example.com python scripts/refresh_sec_tickers.py
Refuses to overwrite if the download looks truncated.
"""
import json
import os
import sys
import urllib.request
from pathlib import Path

URL = "https://www.sec.gov/files/company_tickers.json"
DEST = Path(__file__).resolve().parent.parent / "config" / "sec_company_tickers.json"


def main() -> int:
    contact = os.environ.get("SEC_CONTACT")
    if not contact:
        print("Set SEC_CONTACT to a contact email/name (SEC requires it).", file=sys.stderr)
        return 2
    req = urllib.request.Request(URL, headers={"User-Agent": f"Sentix {contact}"})
    data = json.load(urllib.request.urlopen(req, timeout=60))
    if len(data) < 5000:
        print(f"Only {len(data)} entries downloaded; not overwriting.", file=sys.stderr)
        return 1
    old = len(json.loads(DEST.read_text())) if DEST.exists() else 0
    DEST.write_text(json.dumps(data))
    print(f"Updated {DEST.name}: {old} -> {len(data)} entries")
    return 0


if __name__ == "__main__":
    sys.exit(main())
