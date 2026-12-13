"""Market-wide data for the Overview page: indices (Yahoo, with Alpha Vantage
ETF fallback), Alpha Intelligence news sentiment, top gainers/losers, and
insider / Congress trades for the watchlist.

Everything goes through `cached()`: memory -> persisted copy (fundamentals_cache)
-> network, with the last good copy served if the network fails, so the page
degrades to slightly-old data rather than to errors.
"""
from __future__ import annotations

import logging
import threading
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from .valuation import av_fundamentals as av
from .valuation.resilience import retry

logger = logging.getLogger(__name__)

_mem: dict[tuple[str, str], tuple[float, object]] = {}
_mem_lock = threading.Lock()
_key_locks: dict[tuple[str, str], threading.Lock] = defaultdict(threading.Lock)

INDICES_TTL = 300
NEWS_TTL = 600
MOVERS_TTL = 900
TRADES_TTL = 12 * 3600
NEG_TTL = 1800  # don't re-hammer a ticker that just failed


def peek(function: str, key: str):
    """(fetched_at, data) from memory or the persisted copy, any age; else None."""
    k = (function, key)
    with _mem_lock:
        hit = _mem.get(k)
    if hit:
        return hit
    db = av._db_load(function, key)
    if db:
        with _mem_lock:
            _mem[k] = db
    return db


def cached(function: str, key: str, ttl: float, fetch):
    """-> (data, fetched_at, stale). Serves a fresh copy, else fetches; if the
    fetch fails the last good copy (any age) is returned with stale=True."""
    k = (function, key)
    now = time.time()
    hit = peek(function, key)
    if hit and now - hit[0] < ttl:
        return hit[1], hit[0], False
    with _key_locks[k]:  # one fetch per key at a time
        hit = peek(function, key)
        if hit and time.time() - hit[0] < ttl:
            return hit[1], hit[0], False
        try:
            data = fetch()
        except Exception as exc:
            if hit:
                logger.warning("serving stale %s/%s (%s)", function, key, exc)
                return hit[1], hit[0], True
            raise
        fetched = time.time()
        with _mem_lock:
            _mem[k] = (fetched, data)
        av._db_store(function, key, fetched, data)
        return data, fetched, False


# -- indices ----------------------------------------------------------------

INDEX_DEFS = [
    # (yahoo symbol, label, Alpha Vantage ETF proxy used only if Yahoo fails)
    ("^GSPC", "S&P 500", "SPY"),
    ("^IXIC", "Nasdaq Composite", "ONEQ"),
    ("^DJI", "Dow Jones", "DIA"),
    ("^VIX", "VIX (volatility)", None),
]


def _index_yahoo(symbol: str, label: str) -> dict:
    import yfinance as yf

    def go():
        hist = yf.Ticker(symbol).history(period="3mo")
        closes = hist["Close"].dropna() if "Close" in hist.columns else None
        if closes is None or len(closes) < 2:
            raise RuntimeError("no data")
        return closes

    closes = retry(go, tries=3, base_delay=1.0, label=f"yahoo {symbol}")
    price, prev = float(closes.iloc[-1]), float(closes.iloc[-2])
    return {
        "symbol": symbol, "name": label, "price": round(price, 2),
        "change": round(price - prev, 2), "change_pct": round((price - prev) / prev * 100, 2),
        "as_of": closes.index[-1].strftime("%Y-%m-%d"),
        "spark": [round(float(x), 2) for x in closes.iloc[-60:]],
        "proxy": None,
    }


def _index_av_proxy(symbol: str, label: str, etf: str) -> dict:
    q = av.av_get({"function": "GLOBAL_QUOTE", "symbol": etf}).get("Global Quote") or {}
    price = float(q["05. price"])
    return {
        "symbol": symbol, "name": label, "price": round(price, 2),
        "change": round(float(q["09. change"]), 2),
        "change_pct": round(float(q["10. change percent"].rstrip("%")), 2),
        "as_of": q.get("07. latest trading day"), "spark": [], "proxy": etf,
    }


def _fetch_indices() -> list[dict]:
    def one(d):
        symbol, label, etf = d
        try:
            return _index_yahoo(symbol, label)
        except Exception as exc:
            logger.warning("index %s via Yahoo failed: %s", symbol, exc)
        if etf:
            try:
                return _index_av_proxy(symbol, label, etf)
            except Exception as exc:
                logger.warning("index %s via AV proxy failed: %s", symbol, exc)
        return None

    with ThreadPoolExecutor(max_workers=4) as pool:
        out = [r for r in pool.map(one, INDEX_DEFS) if r]
    if not out:
        raise RuntimeError("Index data is temporarily unavailable.")
    return out


def get_indices():
    data, at, stale = cached("INDICES", "all", INDICES_TTL, _fetch_indices)
    return {"indices": data, "as_of": at, "stale": stale}


# -- news sentiment (Alpha Intelligence) ------------------------------------

TOPICS = ["technology", "earnings", "financial_markets", "economy_macro", "economy_monetary", "ipo", "mergers_and_acquisitions"]


def _norm_label(label):
    return label.replace("_", "-") if label else None


def _iso(ts: str | None):
    try:
        return datetime.strptime(ts, "%Y%m%dT%H%M%S").replace(tzinfo=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    except (TypeError, ValueError):
        return None


def _fetch_news(topic: str | None) -> dict:
    params = {"function": "NEWS_SENTIMENT", "sort": "LATEST", "limit": 100}
    if topic:
        params["topics"] = topic
    data = av.av_get(params)
    feed = data.get("feed")
    if feed is None:
        raise RuntimeError("news feed unavailable")
    items, scores = [], []
    labels: dict[str, int] = defaultdict(int)
    for a in feed:
        label = _norm_label(a.get("overall_sentiment_label"))
        try:
            score = float(a.get("overall_sentiment_score"))
            scores.append(score)
        except (TypeError, ValueError):
            score = None
        if label:
            labels[label] += 1
        tickers = []
        for t in a.get("ticker_sentiment") or []:
            try:
                rel = float(t.get("relevance_score"))
            except (TypeError, ValueError):
                continue
            if rel >= 0.3 and ":" not in t.get("ticker", ""):
                tickers.append({"ticker": t["ticker"], "label": _norm_label(t.get("ticker_sentiment_label")), "relevance": round(rel, 2)})
        tickers.sort(key=lambda x: -x["relevance"])
        items.append({
            "title": a.get("title"), "url": a.get("url"), "source": a.get("source"),
            "published_at": _iso(a.get("time_published")), "summary": (a.get("summary") or "")[:300],
            "image": a.get("banner_image"), "label": label, "score": score, "tickers": tickers[:4],
        })
    return {
        "items": items[:40],
        "mood": {
            "avg_score": round(sum(scores) / len(scores), 3) if scores else None,
            "counts": dict(labels), "n": len(items),
        },
    }


def get_news(topic: str | None = None):
    topic = topic if topic in TOPICS else None
    data, at, stale = cached("NEWS_SENTIMENT", topic or "all", NEWS_TTL, lambda: _fetch_news(topic))
    return {**data, "topic": topic, "as_of": at, "stale": stale}


# -- gainers / losers --------------------------------------------------------

def _fetch_movers() -> dict:
    data = av.av_get({"function": "TOP_GAINERS_LOSERS"})
    if "top_gainers" not in data:
        raise RuntimeError("movers unavailable")

    def clean(rows):
        out = []
        for r in rows:
            try:
                out.append({
                    "ticker": r["ticker"], "price": float(r["price"]),
                    "change": float(r["change_amount"]),
                    "change_pct": float(str(r["change_percentage"]).rstrip("%")),
                    "volume": int(float(r["volume"])),
                })
            except (KeyError, ValueError, TypeError):
                continue
        return out

    return {
        "last_updated": data.get("last_updated"),
        "gainers": clean(data["top_gainers"]),
        "losers": clean(data["top_losers"]),
        "active": clean(data.get("most_actively_traded", [])),
    }


def get_movers():
    data, at, stale = cached("TOP_GAINERS_LOSERS", "all", MOVERS_TTL, _fetch_movers)
    return {**data, "as_of": at, "stale": stale}


# -- insider & Congress trades (per watchlist ticker, refreshed in background) --

def _fetch_insiders(ticker: str) -> list[dict]:
    since = (datetime.now(timezone.utc) - timedelta(days=90)).strftime("%Y-%m-%d")
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    data = av.av_get({"function": "INSIDER_TRANSACTIONS", "symbol": ticker, "from": since})
    rows = []
    for r in data.get("data") or []:
        kind = r.get("acquisition_or_disposal")
        date = r.get("transaction_date") or ""
        if kind not in ("P", "S") or not date or date > today:  # open-market buys/sells only; skip junk future dates
            continue
        try:
            shares, price = float(r.get("shares")), float(r.get("share_price"))
        except (TypeError, ValueError):
            continue
        rows.append({
            "ticker": ticker, "date": date, "insider": r.get("executive"), "title": r.get("executive_title"),
            "type": "BUY" if kind == "P" else "SELL", "shares": shares, "price": price, "value": round(shares * price),
        })
    # An exec's same-day sells often arrive as several small lots; show one row per (insider, day, side).
    merged: dict[tuple, dict] = {}
    for r in rows:
        k = (r["date"], r["insider"], r["type"])
        m = merged.get(k)
        if m is None:
            merged[k] = dict(r)
        else:
            m["shares"] += r["shares"]
            m["value"] += r["value"]
            m["price"] = round(m["value"] / m["shares"], 2) if m["shares"] else m["price"]
    rows = sorted(merged.values(), key=lambda x: (x["date"], x["value"]), reverse=True)
    return rows[:60]


def _fetch_congress(ticker: str) -> list[dict]:
    since = (datetime.now(timezone.utc) - timedelta(days=120)).strftime("%Y-%m-%d")
    data = av.av_get({"function": "CONGRESS_TRADES", "symbol": ticker})
    rows = []
    for r in data.get("trades") or []:
        date = r.get("transaction_date") or ""
        if not date or date < since:
            continue
        def num(v):
            try:
                return float(v)
            except (TypeError, ValueError):
                return None
        rows.append({
            "ticker": ticker, "date": date, "filed": r.get("filed_date"),
            "politician": r.get("politician_canonical") or r.get("politician"),
            "party": r.get("party"), "state": r.get("state"), "chamber": r.get("chamber"),
            "type": (r.get("transaction_type") or "").upper(), "min": num(r.get("amount_min")), "max": num(r.get("amount_max")),
            "owner": r.get("owner_code"),
        })
    rows.sort(key=lambda x: x["date"], reverse=True)
    return rows[:40]


_FETCHERS = {"INSIDER_TX": _fetch_insiders, "CONGRESS": _fetch_congress}

_queue: list[tuple[str, str]] = []
_queued: set[tuple[str, str]] = set()
_neg: dict[tuple[str, str], float] = {}
_worker_running = False
_q_lock = threading.Lock()


def _worker():
    global _worker_running
    while True:
        with _q_lock:
            if not _queue:
                _worker_running = False
                return
            function, ticker = _queue.pop(0)
        try:
            cached(function, ticker, TRADES_TTL, lambda: _FETCHERS[function](ticker))
        except Exception as exc:
            logger.warning("%s refresh failed for %s: %s", function, ticker, exc)
            _neg[(function, ticker)] = time.time()
        finally:
            with _q_lock:
                _queued.discard((function, ticker))


def _enqueue(function: str, ticker: str):
    global _worker_running
    k = (function, ticker)
    if time.time() - _neg.get(k, 0) < NEG_TTL:
        return
    with _q_lock:
        if k in _queued:
            return
        _queued.add(k)
        _queue.append(k)
        if not _worker_running:
            _worker_running = True
            threading.Thread(target=_worker, daemon=True).start()


def get_trades(function: str, tickers: list[str], limit: int = 60) -> dict:
    """Merged trades for the watchlist from whatever is cached (any age);
    tickers that are missing or past their TTL are refreshed in the background
    and reported as `pending` so the UI can poll."""
    now = time.time()
    rows, pending, newest = [], 0, 0.0
    for t in tickers:
        hit = peek(function, t)
        if hit:
            rows.extend(hit[1])
            newest = max(newest, hit[0])
        if not hit or now - hit[0] >= TRADES_TTL:
            if time.time() - _neg.get((function, t), 0) >= NEG_TTL:
                pending += 1
            _enqueue(function, t)
    rows.sort(key=lambda x: x["date"], reverse=True)
    return {"items": rows[:limit], "pending": pending, "as_of": newest or None, "tickers": len(tickers)}
