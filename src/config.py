import os
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).parent.parent
load_dotenv(PROJECT_ROOT / ".env")

NEWSAPI_KEY = os.environ.get("NEWSAPI_KEY")
ALPHA_VANTAGE_API_KEY = os.environ.get("ALPHA_VANTAGE_API_KEY")
BENZINGA_API_KEY = os.environ.get("BENZINGA_API_KEY")
GOOGLE_API_KEY = os.environ.get("GOOGLE_API_KEY")

DB_PATH = os.environ.get("DB_PATH") or str(PROJECT_ROOT / "data" / "sentiment_investment.db")
SP500_CONSTITUENTS_PATH = PROJECT_ROOT / "config" / "sp500_constituents.csv"
SEC_COMPANY_TICKERS_PATH = PROJECT_ROOT / "config" / "sec_company_tickers.json"

# Pinned concrete model: the "-latest" alias 404s on the v1 API that newer
# google-genai releases default to. Override with GEMINI_MODEL if needed.
GEMINI_MODEL = os.environ.get("GEMINI_MODEL") or "gemini-3.1-flash-lite"

# FinBERT (local transformer, ~0.5GB RAM) is paused by default. The overall
# sentiment score is LLM-only; FinBERT was only a cross-check column.
# Set FINBERT_ENABLED=true to turn it back on.
FINBERT_ENABLED = (os.environ.get("FINBERT_ENABLED") or "").lower() in ("1", "true", "yes")

# spaCy en_core_web_trf (+ torch) is off by default: it needs ~1GB+ RAM and
# mostly added incidental/false-positive matches on top of the LLM extractor,
# which already returns grounded, relevance-rated company mentions. Set
# NER_SPACY_ENABLED=true to run it alongside the LLM again (noisy-OR ensemble).
NER_SPACY_ENABLED = (os.environ.get("NER_SPACY_ENABLED") or "").lower() in ("1", "true", "yes")

# Benzinga is off by default (its key was returning 401 and every fetch just
# burned a call and logged an error). Set BENZINGA_ENABLED=true to restore it.
BENZINGA_ENABLED = (os.environ.get("BENZINGA_ENABLED") or "").lower() in ("1", "true", "yes")
