"""Company brief: the one-call, persisted summary the UI and API tokens read.

A brief = the stock pitch (verdict, thesis, pillars, risks, catalysts) plus
the base/bull/bear cases and sentiment evidence it was built from -- all LLM
output, generated in the background after news ingestion and stored in
`company_briefs` -- plus *live* headline/trend data read straight from the
DB on every request (cheap, no LLM).
"""
from __future__ import annotations

import json
import logging
import threading

from .db.database import Database, utcnow_iso
from .sentiment.ensemble import combine_article_sentiment
from .signals.pipeline import analyze_signals

logger = logging.getLogger(__name__)

STALE_AFTER_HOURS = 24
EXCERPT_CHARS = 700

# ticker -> {"status": "generating"|"error", "phase", "started_at", "error"}.
# In-memory like the other job state (single gunicorn worker, see DEPLOYMENT.md);
# the persisted brief itself survives restarts.
_jobs: dict[str, dict] = {}
_lock = threading.Lock()


# -- live, DB-only pieces ----------------------------------------------------

def _rank_label(rank):
    if rank is None:
        return None
    if rank >= 1.5:
        return "Bullish"
    if rank >= 0.5:
        return "Somewhat-Bullish"
    if rank > -0.5:
        return "Neutral"
    if rank > -1.5:
        return "Somewhat-Bearish"
    return "Bearish"


def sentiment_snapshot(db: Database, ticker: str) -> dict:
    """Current sentiment level + direction from the existing window stats."""
    sig = analyze_signals(ticker, db=db)
    w = sig["windows"]
    recent, mid = w["recent"], w["mid"]
    usable = lambda s: s["mean_rank"] is not None and not s["insufficient_data"]  # noqa: E731
    # Level = newest window with enough articles (thin recent data shouldn't blank it).
    level_src = next((x for x in (recent, mid, w["historical"]) if usable(x)), None)
    direction = None
    if usable(recent) and usable(mid):
        delta = recent["mean_rank"] - mid["mean_rank"]
        direction = "up" if delta > 0.3 else "down" if delta < -0.3 else "flat"
    return {
        "label": _rank_label(level_src["mean_rank"]) if level_src else None,
        "direction": direction,
        "windows": w,
        "signals": sig["signals"],
        "articles_scored": sig["articles_scored"],
    }


def build_headlines(db: Database, ticker: str, limit: int = 60) -> list[dict]:
    """Newest-first, de-duplicated headlines with their stored sentiment.
    Relevance-ordering is left to the client (it needs the flag, not a sort)."""
    with db.connect() as conn:
        articles = conn.execute(
            "SELECT id, title, url, source, published_at, summary, full_text FROM articles "
            "WHERE stage = 'B' AND query_context = ? ORDER BY published_at DESC",
            (ticker,),
        ).fetchall()
        rows = conn.execute("SELECT * FROM article_sentiment WHERE ticker = ?", (ticker,)).fetchall()

    by_article: dict[int, list[dict]] = {}
    for r in rows:
        by_article.setdefault(r["article_id"], []).append(dict(r))

    seen, out = set(), []
    for a in articles:
        key = (a["title"] or "").strip().lower()
        if not key or key in seen:
            continue
        seen.add(key)
        combined = combine_article_sentiment(by_article.get(a["id"], []))
        text = a["full_text"] or a["summary"] or ""
        out.append({
            "id": a["id"],
            "title": a["title"],
            "url": a["url"],
            "source": a["source"],
            "published_at": a["published_at"],
            "excerpt": text[:EXCERPT_CHARS],
            "label": combined["label"] if combined else None,
            "relevance": combined["relevance"] if combined else None,
            "relevance_reason": (combined["llm"] or {}).get("relevance_reason") if combined else None,
        })
        if len(out) >= limit:
            break
    return out


# -- persisted LLM brief ----------------------------------------------------

def _load_stored(db: Database, ticker: str):
    with db.connect() as conn:
        row = conn.execute(
            "SELECT payload, generated_at FROM company_briefs WHERE ticker = ?", (ticker,)
        ).fetchone()
    if not row:
        return None, None
    return json.loads(row["payload"]), row["generated_at"]


def _store(db: Database, ticker: str, payload: dict):
    # Track verdict flips across refreshes: remember the previous verdict when
    # it changes, otherwise carry the last recorded change forward.
    prev, _ = _load_stored(db, ticker)
    if prev:
        old, new = prev.get("recommendation"), payload.get("recommendation")
        if old and new and old != new:
            payload["verdict_change"] = {"from": old, "to": new, "at": utcnow_iso()}
        elif prev.get("verdict_change"):
            payload["verdict_change"] = prev["verdict_change"]
    with db.connect() as conn:
        conn.execute(
            "INSERT INTO company_briefs (ticker, payload, generated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(ticker) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at",
            (ticker, json.dumps(payload, default=str), utcnow_iso()),
        )


def _is_stale(generated_at) -> bool:
    if not generated_at:
        return False
    from datetime import datetime, timezone
    try:
        dt = datetime.fromisoformat(generated_at.replace("Z", "+00:00"))
    except ValueError:
        return False
    return (datetime.now(timezone.utc) - dt).total_seconds() > STALE_AFTER_HOURS * 3600


def _has_articles(db: Database, ticker: str) -> bool:
    with db.connect() as conn:
        return conn.execute(
            "SELECT 1 FROM articles WHERE stage = 'B' AND query_context = ? LIMIT 1", (ticker,)
        ).fetchone() is not None


def _run_refresh(ticker: str, company_name: str, db: Database):
    from .sentiment.llm_sentiment import LLMSentimentAnalyzer
    from .sentiment.pipeline import run_sentiment_analysis
    from .valuation.pitch import generate_stock_pitch
    from .valuation.thesis import generate_investment_thesis

    try:
        # 1. make sure every article is scored (idempotent, LLM-only by default)
        with _lock:
            _jobs[ticker]["phase"] = "scoring"
        run_sentiment_analysis(ticker, company_name, db=db, llm_analyzer=LLMSentimentAnalyzer())
        # 2. rebuild evidence + pitch from scratch
        with _lock:
            _jobs[ticker]["phase"] = "writing"
        generate_investment_thesis(ticker, db=db, refresh=True)
        pitch = generate_stock_pitch(ticker, db=db, refresh=True)
        _store(db, ticker, pitch)
        with _lock:
            _jobs.pop(ticker, None)
    except Exception as exc:  # keep the old brief; surface the error
        logger.exception("brief refresh failed for %s", ticker)
        with _lock:
            _jobs[ticker] = {**_jobs.get(ticker, {}), "status": "error", "error": str(exc)}


def start_refresh(ticker: str, company_name: str, db: Database) -> bool:
    """Kick off background (re)generation. False if one is already running or
    there is nothing to summarise yet."""
    ticker = ticker.upper()
    if not _has_articles(db, ticker):
        return False
    with _lock:
        if _jobs.get(ticker, {}).get("status") == "generating":
            return False
        _jobs[ticker] = {"status": "generating", "phase": "queued", "started_at": utcnow_iso(), "error": None}
    threading.Thread(target=_run_refresh, args=(ticker, company_name, db), daemon=True).start()
    return True


def get_brief(ticker: str, company_name: str, db: Database, auto_start: bool = True) -> dict:
    """Everything the company page / an API token needs, in one call. Starts
    background generation if there's no brief yet (never blocks on the LLM)."""
    ticker = ticker.upper()
    stored, generated_at = _load_stored(db, ticker)
    if stored is None and auto_start:
        start_refresh(ticker, company_name, db)

    with _lock:
        job = dict(_jobs.get(ticker) or {})

    has_articles = _has_articles(db, ticker)
    if stored is not None:
        status = "ready"
    elif job.get("status") == "generating":
        status = "generating"
    elif job.get("status") == "error":
        status = "error"
    else:
        status = "none"

    brief = {
        "ticker": ticker,
        # Prefer the tracked/NER name; the stored one came from yfinance and
        # falls back to the bare ticker when that lookup fails.
        "company_name": company_name if company_name != ticker else ((stored or {}).get("company_name") or company_name),
        "status": status,
        "refreshing": job.get("status") == "generating" and stored is not None,
        "phase": job.get("phase") if job.get("status") == "generating" else None,
        "error": job.get("error") if job.get("status") == "error" else None,
        "as_of": generated_at,
        "stale": _is_stale(generated_at),
        "has_articles": has_articles,
        "verdict": None, "cases": None, "sentiment_evidence": None, "peers": None,
    }
    if stored is not None:
        brief["verdict"] = {
            "recommendation": stored["recommendation"],
            "thesis_statement": stored["thesis_statement"],
            "pillars": stored["pillars"],
            "key_risks": stored["key_risks"],
            "catalysts_to_watch": stored["catalysts_to_watch"],
            "change": stored.get("verdict_change"),
        }
        brief["cases"] = {k: stored.get(f"{k}_case") for k in ("base", "bull", "bear")}
        brief["sentiment_evidence"] = stored.get("sentiment")
        brief["peers"] = stored.get("peers")

    snap = sentiment_snapshot(db, ticker) if has_articles else None
    brief["sentiment"] = snap
    brief["headlines"] = build_headlines(db, ticker) if has_articles else []
    return brief


def watchlist_summary(db: Database, ticker: str) -> dict:
    """Light per-ticker facts for the watchlist cards (no LLM, no full brief)."""
    stored, generated_at = _load_stored(db, ticker)
    with _lock:
        job = dict(_jobs.get(ticker) or {})
    snap = sentiment_snapshot(db, ticker)
    with db.connect() as conn:
        latest = conn.execute(
            "SELECT title, source, published_at FROM articles WHERE stage = 'B' AND query_context = ? "
            "ORDER BY published_at DESC LIMIT 1", (ticker,)
        ).fetchone()
    w = snap["windows"]
    recent, mid = w["recent"], w["mid"]
    usable = lambda x: x["mean_rank"] is not None and not x["insufficient_data"]  # noqa: E731
    moved = usable(recent) and usable(mid)
    return {
        "verdict": stored["recommendation"] if stored else None,
        "verdict_change": stored.get("verdict_change") if stored else None,
        "sentiment_recent_label": _rank_label(recent["mean_rank"]) if moved else None,
        "sentiment_prior_label": _rank_label(mid["mean_rank"]) if moved else None,
        "sentiment_delta": round(recent["mean_rank"] - mid["mean_rank"], 2) if moved else None,
        "brief_as_of": generated_at,
        "brief_status": "generating" if job.get("status") == "generating" else ("error" if job.get("status") == "error" else None),
        "sentiment_label": snap["label"],
        "sentiment_direction": snap["direction"],
        "latest_headline": dict(latest) if latest else None,
    }


# -- cross-watchlist feed ----------------------------------------------------

def build_feed(db: Database, exclude: set | None = None, limit: int = 100) -> list[dict]:
    """Newest-first headlines across every tracked ticker, de-duplicated by
    title (a story that hit several tickers is one row listing all of them),
    each with its stored sentiment/relevance for the ticker it was filed under."""
    exclude = exclude or set()
    with db.connect() as conn:
        articles = conn.execute(
            "SELECT id, title, url, source, published_at, query_context AS ticker FROM articles "
            "WHERE stage = 'B' AND title IS NOT NULL AND title != '' AND published_at IS NOT NULL "
            "ORDER BY published_at DESC LIMIT ?",
            (max(limit * 6, 300),),
        ).fetchall()
        ids = [a["id"] for a in articles if a["ticker"] not in exclude]
        sent: dict[tuple, list[dict]] = {}
        for i in range(0, len(ids), 500):
            chunk = ids[i:i + 500]
            marks = ",".join("?" * len(chunk))
            for r in conn.execute(f"SELECT * FROM article_sentiment WHERE article_id IN ({marks})", chunk):
                sent.setdefault((r["article_id"], r["ticker"]), []).append(dict(r))

    by_title: dict[str, dict] = {}
    out: list[dict] = []
    for a in articles:
        if a["ticker"] in exclude:
            continue
        key = a["title"].strip().lower()
        if key in by_title:
            if a["ticker"] not in by_title[key]["tickers"]:
                by_title[key]["tickers"].append(a["ticker"])
            continue
        combined = combine_article_sentiment(sent.get((a["id"], a["ticker"]), []))
        item = {
            "id": a["id"], "ticker": a["ticker"], "tickers": [a["ticker"]], "title": a["title"],
            "url": a["url"], "source": a["source"], "published_at": a["published_at"],
            "label": combined["label"] if combined else None,
            "relevance": combined["relevance"] if combined else None,
        }
        by_title[key] = item
        out.append(item)
        if len(out) >= limit:
            break
    return out
