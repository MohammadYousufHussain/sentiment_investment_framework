from __future__ import annotations

import json
import logging
import os
import threading
import time

from .. import config
from ..ingestion.http_utils import get_with_retry

logger = logging.getLogger(__name__)

BASE_URL = "https://www.alphavantage.co/query"

# Each statement type only changes once a quarter, so cache aggressively
# (in memory, and persisted below) rather than spending quota on repeat fetches.
# One cache dict shared by function name (INCOME_STATEMENT / BALANCE_SHEET /
# CASH_FLOW / EARNINGS), keyed by ticker.
_statement_cache: dict[tuple[str, str], tuple[float, dict]] = {}
_cache_lock = threading.Lock()
CACHE_TTL_SECONDS = 24 * 60 * 60
# Quarterly statements only change once a quarter, and the free tier is
# 25 requests/day, so a persisted copy this young is served without a call.
DB_FRESH_SECONDS = 7 * 24 * 60 * 60

# The Comparables tab fires several tickers' statements at once -- serialise
# and space out network calls so we never trip AV's burst limit.
_net_lock = threading.Lock()
_last_call = 0.0
# Paid plans allow ~5 req/s; a free key trips AV's burst message, which the retry below backs off from.
MIN_INTERVAL_SECONDS = float(os.environ.get("ALPHA_VANTAGE_MIN_INTERVAL", "0.3"))
# Set when AV says the daily quota is gone; skip network calls until then
# (stale data is served instead) so we neither hammer it nor make users wait.
_quota_blocked_until = 0.0
QUOTA_BLOCK_SECONDS = 3600

_db_singleton = None


def _db():
    global _db_singleton
    if _db_singleton is None:
        from ..db.database import Database
        _db_singleton = Database()
    return _db_singleton


def _db_load(function: str, ticker: str):
    try:
        with _db().connect() as conn:
            row = conn.execute(
                "SELECT fetched_at, payload FROM fundamentals_cache WHERE function = ? AND ticker = ?",
                (function, ticker),
            ).fetchone()
        return (row["fetched_at"], json.loads(row["payload"])) if row else None
    except Exception:
        logger.exception("fundamentals_cache read failed")
        return None


def _db_store(function: str, ticker: str, fetched_at: float, data: dict):
    try:
        with _db().connect() as conn:
            conn.execute(
                "INSERT INTO fundamentals_cache (function, ticker, fetched_at, payload) VALUES (?, ?, ?, ?) "
                "ON CONFLICT(function, ticker) DO UPDATE SET fetched_at = excluded.fetched_at, payload = excluded.payload",
                (function, ticker, fetched_at, json.dumps(data)),
            )
    except Exception:
        logger.exception("fundamentals_cache write failed")


def _to_float(v):
    if v in (None, "None", ""):
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _fetch_statement(function: str, ticker: str, api_key: str = None,
                      success_keys: tuple[str, ...] = ("annualReports", "quarterlyReports")) -> dict:
    """Shared fetch/cache/error-handling for AV's fundamental data endpoints.
    INCOME_STATEMENT/BALANCE_SHEET/CASH_FLOW share one response shape
    ({symbol, annualReports, quarterlyReports}); EARNINGS uses different key
    names (annualEarnings/quarterlyEarnings), hence `success_keys`. Same
    failure mode either way: a rate-limit/error response has neither of its
    expected keys, and must raise clearly rather than be silently read as
    "no data exists"."""
    global _last_call, _quota_blocked_until
    ticker = ticker.upper()
    cache_key = (function, ticker)
    now = time.time()
    with _cache_lock:
        cached = _statement_cache.get(cache_key)
        if cached and now - cached[0] < CACHE_TTL_SECONDS:
            return cached[1]
    persisted = _db_load(function, ticker)  # (fetched_at, data) or None, any age
    if persisted and now - persisted[0] < DB_FRESH_SECONDS:
        with _cache_lock:
            _statement_cache[cache_key] = (now, persisted[1])
        return persisted[1]

    def stale_or_raise(exc: Exception):
        # Anything is better than an error page: fall back to the last good
        # copy (however old) and say so in the log.
        if persisted:
            logger.warning("serving stale %s for %s (%s)", function, ticker, exc)
            return persisted[1]
        raise exc

    api_key = api_key or config.ALPHA_VANTAGE_API_KEY
    if not api_key:
        return stale_or_raise(ValueError("ALPHA_VANTAGE_API_KEY not set (check .env)"))
    if now < _quota_blocked_until:
        return stale_or_raise(RuntimeError(
            f"Alpha Vantage daily request limit reached; {function} for {ticker} isn't cached yet. Try again later."
        ))

    data = None
    last_error = None
    for attempt in range(3):
        try:
            with _net_lock:
                wait = MIN_INTERVAL_SECONDS - (time.time() - _last_call)
                if wait > 0:
                    time.sleep(wait)
                try:
                    resp = get_with_retry(BASE_URL, params={"function": function, "symbol": ticker, "apikey": api_key}, tries=2, backoff_seconds=2.0)
                finally:
                    _last_call = time.time()
            data = resp.json()
        except Exception as exc:  # network / HTTP error
            last_error = exc
            continue
        if any(key in data for key in success_keys):
            break
        message = data.get("Information") or data.get("Note") or data.get("Error Message") or str(data)
        last_error = RuntimeError(f"Alpha Vantage {function} failed for {ticker}: {message}")
        data = None
        lowered = message.lower()
        if "per second" in lowered or "burst" in lowered:
            time.sleep(1.5)  # transient burst limit: back off and retry
            continue
        if "per day" in lowered or "rate limit" in lowered or "premium" in lowered:
            _quota_blocked_until = time.time() + QUOTA_BLOCK_SECONDS
        break  # invalid symbol / quota: retrying won't help

    if data is None:
        return stale_or_raise(last_error or RuntimeError(f"Alpha Vantage {function} failed for {ticker}"))

    fetched = time.time()
    with _cache_lock:
        _statement_cache[cache_key] = (fetched, data)
    _db_store(function, ticker, fetched, data)
    return data


def fetch_income_statement(ticker: str, api_key: str = None) -> dict:
    """Raw AV INCOME_STATEMENT response: {symbol, annualReports, quarterlyReports}.
    Confirmed empirically to return up to ~19 annual and ~65 quarterly reports
    per ticker -- real multi-period statement data, not just a single TTM
    snapshot like yfinance's `.info`. Cached 24h -- see module docstring."""
    return _fetch_statement("INCOME_STATEMENT", ticker, api_key)


def fetch_balance_sheet(ticker: str, api_key: str = None) -> dict:
    """Raw AV BALANCE_SHEET response -- same shape/depth as the income
    statement. Confirmed fields: totalShareholderEquity, totalAssets,
    shortLongTermDebtTotal, per quarter."""
    return _fetch_statement("BALANCE_SHEET", ticker, api_key)


def fetch_cash_flow(ticker: str, api_key: str = None) -> dict:
    """Raw AV CASH_FLOW response -- same shape/depth. Confirmed fields:
    operatingCashflow, capitalExpenditures, dividendPayout, per quarter.
    Note paymentsForRepurchaseOfCommonStock came back consistently null in
    testing (at least for some tickers) -- AV's buyback-specific field looks
    unreliable, so it isn't relied on here."""
    return _fetch_statement("CASH_FLOW", ticker, api_key)


def fetch_earnings(ticker: str, api_key: str = None) -> dict:
    """Raw AV EARNINGS response: {symbol, annualEarnings, quarterlyEarnings}.
    Confirmed empirically to return ~122 quarterly reports for a mega-cap --
    deeper than the other three statement endpoints. INCOME_STATEMENT has no
    per-share EPS field at all, so this is the only source for it. Fields:
    reportedEPS, estimatedEPS, surprise, surprisePercentage, reportedDate."""
    return _fetch_statement("EARNINGS", ticker, api_key, success_keys=("annualEarnings", "quarterlyEarnings"))


def compute_profitability_series(income_statement: dict, period: str = "annual", limit: int = 5) -> list[dict]:
    """period: 'annual' or 'quarterly'. Returns periods oldest-to-newest, each
    with revenue, YoY revenue growth, gross/operating/net margin -- all
    standardized to the same (revenue-denominated) basis so periods are
    directly comparable to each other.

    Growth is always year-over-year (vs. the prior annual report, or 4
    quarters back for quarterly data) rather than period-over-period, since
    sequential quarterly growth is dominated by seasonality for most
    businesses and wouldn't be a meaningful trend signal."""
    key = "annualReports" if period == "annual" else "quarterlyReports"
    reports = income_statement.get(key, [])

    parsed = []
    for r in reports:
        parsed.append({
            "fiscal_date": r.get("fiscalDateEnding"),
            "revenue": _to_float(r.get("totalRevenue")),
            "gross_profit": _to_float(r.get("grossProfit")),
            "operating_income": _to_float(r.get("operatingIncome")),
            "net_income": _to_float(r.get("netIncome")),
        })
    parsed.sort(key=lambda x: x["fiscal_date"] or "")

    lookback = 1 if period == "annual" else 4
    series = []
    for i, row in enumerate(parsed):
        revenue = row["revenue"]
        gross_margin = round(row["gross_profit"] / revenue, 4) if row["gross_profit"] is not None and revenue else None
        operating_margin = round(row["operating_income"] / revenue, 4) if row["operating_income"] is not None and revenue else None
        net_margin = round(row["net_income"] / revenue, 4) if row["net_income"] is not None and revenue else None

        revenue_growth = None
        if i >= lookback:
            prior_revenue = parsed[i - lookback]["revenue"]
            if prior_revenue and revenue is not None:
                revenue_growth = round((revenue - prior_revenue) / prior_revenue, 4)

        series.append({
            "fiscal_date": row["fiscal_date"],
            "revenue": revenue,
            "revenue_growth": revenue_growth,
            "gross_margin": gross_margin,
            "operating_margin": operating_margin,
            "net_margin": net_margin,
        })

    return series[-limit:]


_MESSAGE_KEYS = ("Information", "Note", "Error Message")


def av_get(params: dict, api_key: str = None) -> dict:
    """Generic, rate-limit-safe Alpha Vantage GET (shares the spacing lock and
    the daily-quota block with the statement fetcher). Returns the parsed JSON;
    raises RuntimeError with AV's own message when it answers with a notice
    instead of data (bad symbol, not entitled, quota)."""
    global _last_call, _quota_blocked_until
    api_key = api_key or config.ALPHA_VANTAGE_API_KEY
    if not api_key:
        raise ValueError("ALPHA_VANTAGE_API_KEY not set")
    if time.time() < _quota_blocked_until:
        raise RuntimeError("Alpha Vantage request limit reached; try again later.")
    last_error = None
    for attempt in range(3):
        try:
            with _net_lock:
                wait = MIN_INTERVAL_SECONDS - (time.time() - _last_call)
                if wait > 0:
                    time.sleep(wait)
                try:
                    resp = get_with_retry(BASE_URL, params={**params, "apikey": api_key}, tries=2, backoff_seconds=2.0, timeout=40)
                finally:
                    _last_call = time.time()
            data = resp.json()
        except Exception as exc:
            last_error = exc
            continue
        if isinstance(data, dict) and any(k in data for k in _MESSAGE_KEYS) and len(data) <= 2:
            message = data.get("Information") or data.get("Note") or data.get("Error Message")
            last_error = RuntimeError(f"Alpha Vantage {params.get('function')}: {message}")
            lowered = message.lower()
            if "per second" in lowered or "burst" in lowered:
                time.sleep(1.5)
                continue
            if "per day" in lowered or "rate limit" in lowered:
                _quota_blocked_until = time.time() + QUOTA_BLOCK_SECONDS
            break
        return data
    raise last_error or RuntimeError("Alpha Vantage request failed")
