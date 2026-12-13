from __future__ import annotations

import threading
import time

from pydantic import BaseModel

from .. import config
from .qis_factors import _fetch_snapshot_cached
from .resilience import retry
from .sector_peers import SECTOR_PEERS

# Same model already in production use for article sentiment (src/sentiment/
# llm_sentiment.py) -- kept as its own literal here rather than a shared
# import so the valuation and sentiment subpackages stay independent of
# each other; if the model choice drifts between the two uses that's fine,
# they're unrelated calls.
MODEL_NAME = config.GEMINI_MODEL

# Peer relationships don't shift week to week the way sentiment or price
# does -- cached far longer than the qis_factors snapshot cache (15min) to
# avoid burning an LLM call on every Comparables page view.
CACHE_TTL_SECONDS = 6 * 3600

_cache: dict[str, tuple[float, dict]] = {}
_cache_lock = threading.Lock()

PROMPT = """You are selecting comparable peer companies for equity analysis.

Subject company: {company_name} (ticker: {ticker})
Sector: {sector}
Industry: {industry}

Candidate peers from the same broad sector (a curated large/mid-cap list, not \
exhaustive): {candidates}

Suggest exactly {n} peer companies that are the most relevant, direct comparables for \
{company_name} -- prefer companies in the same specific industry / sub-sector and \
business model over ones that merely share the broad sector above. You may pick from \
the candidate list, or suggest a better comparable if you know one, as long as it is a \
real, currently publicly-listed company with a valid stock ticker. Do not suggest \
{company_name} itself.

For each, give:
- ticker: the stock ticker
- company_name: the company's common name
- reason: one short sentence on why it's a relevant comp for {company_name}
"""


class PeerSuggestion(BaseModel):
    ticker: str
    company_name: str
    reason: str


class PeerSuggestions(BaseModel):
    peers: list[PeerSuggestion]


def _call_llm(company_name: str, ticker: str, sector: str | None, industry: str | None, candidates: list[str], n: int) -> list[dict]:
    from google import genai

    client = genai.Client(api_key=config.GOOGLE_API_KEY)
    prompt = PROMPT.format(
        company_name=company_name, ticker=ticker,
        sector=sector or "Unknown", industry=industry or "Unknown",
        candidates=", ".join(candidates) if candidates else "(none available)",
        n=n,
    )
    response = client.models.generate_content(
        model=MODEL_NAME,
        contents=prompt,
        config={"response_mime_type": "application/json", "response_schema": PeerSuggestions},
    )
    parsed = response.parsed
    if parsed is None:  # structured parse failed -- try the raw text before giving up
        parsed = PeerSuggestions.model_validate_json(response.text)
    return [p.model_dump() for p in parsed.peers]


def _clean_peers(raw: list[dict], ticker: str, n: int) -> list[dict]:
    """Drop self/duplicates/blank tickers the model may have returned."""
    seen, out = {ticker}, []
    for p in raw:
        t = (p.get("ticker") or "").strip().upper()
        if not t or t in seen or len(t) > 8:
            continue
        seen.add(t)
        out.append({"ticker": t, "company_name": p.get("company_name") or t, "reason": p.get("reason") or ""})
        if len(out) >= n:
            break
    return out


def _fallback_peers(ticker: str, candidates: list[str], n: int, have: list[dict]) -> list[dict]:
    """No usable LLM answer: top up from the curated sector list so the
    Comparables tab still works (the user can edit any slot)."""
    taken = {p["ticker"] for p in have} | {ticker}
    out = list(have)
    for t in candidates:
        if len(out) >= n:
            break
        if t not in taken:
            taken.add(t)
            out.append({"ticker": t, "company_name": t, "reason": "Same sector (curated list)"})
    return out


def suggest_peers(ticker: str, n: int = 3, refresh: bool = False) -> dict:
    """Sector/industry as a light-touch rule-based candidate pool, refined by
    a single LLM call into the `n` most relevant direct comps -- not the
    ~10-name cross-sectional universe qis_factors z-scores against, a short,
    curated shortlist meant for a side-by-side comparison. Cached per ticker
    since peer relationships are slow-moving and this costs a real LLM call.

    Resilient by design: the LLM is retried, and if it still fails (rate limit,
    outage, bad output) we fall back to the curated sector list instead of
    erroring; if market data is down we serve the last good result."""
    ticker = ticker.upper()
    now = time.time()
    with _cache_lock:
        cached = _cache.get(ticker)
    if not refresh and cached and now - cached[0] < CACHE_TTL_SECONDS:
        return cached[1]

    try:
        snapshot = _fetch_snapshot_cached(ticker)
    except Exception:
        if cached:  # market data down: last good answer beats an error
            return {**cached[1], "stale": True}
        raise
    info = snapshot["info"]
    company_name = info.get("longName") or info.get("shortName") or ticker
    sector = info.get("sector")
    industry = info.get("industry")

    candidates = [t for t in SECTOR_PEERS.get(sector, []) if t != ticker]
    source = "llm"
    try:
        peers = _clean_peers(retry(lambda: _call_llm(company_name, ticker, sector, industry, candidates, n + 2),
                                    tries=3, base_delay=1.5, label=f"peer LLM {ticker}"), ticker, n)
    except Exception:
        peers = []
    if len(peers) < n:
        if cached and not peers:
            return {**cached[1], "stale": True}
        source = "fallback" if not peers else "llm+fallback"
        peers = _fallback_peers(ticker, candidates, n, peers)
    if not peers:
        raise RuntimeError(f"Couldn't find comparable companies for {ticker} right now. Enter peer tickers manually or try again.")

    result = {
        "ticker": ticker,
        "company_name": company_name,
        "sector": sector,
        "industry": industry,
        "peers": peers,
        "source": source,
    }
    # Only a genuine LLM answer is cached for the long TTL; a fallback is retried soon.
    with _cache_lock:
        _cache[ticker] = (now if source == "llm" else now - CACHE_TTL_SECONDS + 300, result)
    return result
