#!/usr/bin/env python3
"""API + static server for the Stage A news ingestion console.

The frontend is a React/Vite/Tailwind SPA built to webapp/dist/ (see
webapp/frontend/). This file is a pure JSON/SSE API plus a static file server
for that built bundle -- no server-rendered HTML.

Run with:
    python3 webapp/app.py
Then open http://127.0.0.1:5000

If you're actively changing the frontend, run the Vite dev server instead
(cd webapp/frontend && npm run dev) -- it proxies /api to this Flask process
(see frontend/vite.config.js) and gives you hot reload.
"""
import hashlib
import logging
import json
import os
import re
import secrets
import sys
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

from flask import Flask, Response, jsonify, request, send_from_directory, session, stream_with_context
from werkzeug.security import check_password_hash, generate_password_hash

from src import brief as brief_mod
from src.db.database import Database, utcnow_iso
from src.ingestion.pipeline import STAGE_A_SOURCES, run_stage_a_iter, run_stage_b_iter
from src.ner.pipeline import run_entity_extraction

DIST_DIR = Path(__file__).parent / "dist"

app = Flask(__name__, static_folder=None)

# Session cookies sign the logged-in user id. FLASK_SECRET_KEY must be set in
# production (Railway Service Variable) or every deploy/restart with the dev
# fallback invalidates existing sessions and makes cookies forgeable.
app.secret_key = os.environ.get("FLASK_SECRET_KEY") or "dev-only-insecure-secret"
if app.secret_key == "dev-only-insecure-secret":
    print("WARNING: FLASK_SECRET_KEY not set -- using insecure dev fallback", file=sys.stderr)
app.config.update(
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_HTTPONLY=True,
    PERMANENT_SESSION_LIFETIME=timedelta(days=30),
)

db = Database()

# Stage B can take minutes across several tickers, and the user should be
# able to navigate away from whatever page started it and check back later --
# so it runs in a background thread with status tracked in memory (this is a
# single-process dev server; a DB-backed job table would be the production
# equivalent) rather than a page-scoped SSE stream that dies on navigation.
_stage_b_lock = threading.Lock()
_stage_b_jobs = {}  # ticker -> {company_name, status, sources: {name: {...}}, started_at, finished_at}


def _run_stage_b_background(items):
    """items: [(ticker, company_name), ...]. Processed sequentially, not in
    parallel, so concurrent tickers don't contend for the same rate-limited
    API keys (Alpha Vantage, Benzinga) at once."""
    for ticker, company_name in items:
        with db.connect() as conn:
            conn.execute("INSERT OR REPLACE INTO tracked_companies (ticker, company_name) VALUES (?, ?)",
                         (ticker, company_name))
        with _stage_b_lock:
            _stage_b_jobs[ticker] = {
                "company_name": company_name, "status": "running",
                "sources": {}, "started_at": None, "finished_at": None,
            }
        try:
            for result in run_stage_b_iter(ticker, company_name, db=db):
                source = result.pop("source")
                result.pop("articles", None)
                with _stage_b_lock:
                    _stage_b_jobs[ticker]["sources"][source] = result
            with _stage_b_lock:
                _stage_b_jobs[ticker]["status"] = "done"
                total_new = sum((r.get("new") or 0) for r in _stage_b_jobs[ticker]["sources"].values())
            # Regenerate the persisted brief in the background -- but only if
            # something actually changed (or none exists yet), so a fetch that
            # finds nothing new doesn't burn LLM calls.
            if total_new > 0 or not brief_mod._load_stored(db, ticker)[0]:
                brief_mod.start_refresh(ticker, company_name, db)
        except Exception as exc:
            with _stage_b_lock:
                _stage_b_jobs[ticker]["status"] = "error"
                _stage_b_jobs[ticker]["error"] = str(exc)

# Shared across NER and the company-search box below -- the SEC EDGAR index
# alone is cheap to build (just a JSON load + fuzzy index), but there's no
# reason to build it twice when both features want the same reference data.
_company_reference_lock = threading.Lock()
_company_reference_singleton = {}


def get_company_reference():
    with _company_reference_lock:
        if "ref" not in _company_reference_singleton:
            from src.ner.reference_data import CompanyReference

            _company_reference_singleton["ref"] = CompanyReference()
        return _company_reference_singleton["ref"]


# The spaCy transformer model and Gemini client are expensive to construct
# (model load alone is ~1-4s) -- lazy-loaded once on first /api/entities call
# and reused for every request after, rather than rebuilt per-request.
_ner_lock = threading.Lock()
_ner_singletons = {}


def get_ner_extractors():
    with _ner_lock:
        if "llm" not in _ner_singletons:
            from src import config as _cfg
            from src.ner.llm_extractor import GeminiExtractor

            reference = get_company_reference()
            spacy_extractor = None
            if _cfg.NER_SPACY_ENABLED:
                from src.ner.spacy_fuzzy import SpacyFuzzyExtractor
                spacy_extractor = SpacyFuzzyExtractor(reference=reference)
            _ner_singletons["spacy"] = spacy_extractor
            _ner_singletons["llm"] = GeminiExtractor(reference=reference)
        return _ner_singletons["spacy"], _ner_singletons["llm"]


# Same lazy-singleton pattern as NER -- FinBERT's model load is expensive
# enough to avoid repeating per-request.
_sentiment_lock = threading.Lock()
_sentiment_singletons = {}


def get_sentiment_analyzers():
    with _sentiment_lock:
        if "llm" not in _sentiment_singletons:
            from src import config as _cfg
            from src.sentiment.llm_sentiment import LLMSentimentAnalyzer

            finbert = None
            if _cfg.FINBERT_ENABLED:
                from src.sentiment.finbert_analyzer import FinBertAnalyzer
                finbert = FinBertAnalyzer()
            _sentiment_singletons["finbert"] = finbert
            _sentiment_singletons["llm"] = LLMSentimentAnalyzer()
        return _sentiment_singletons["finbert"], _sentiment_singletons["llm"]


def _lookup_company_name(conn, ticker):
    row = conn.execute("SELECT company_name FROM tracked_companies WHERE ticker = ?", (ticker,)).fetchone()
    if row:
        return row["company_name"]
    row = conn.execute("SELECT company_name FROM article_entities WHERE ticker = ? LIMIT 1", (ticker,)).fetchone()
    return row["company_name"] if row else ticker


AGE_BUCKETS = [(3, "0-3d"), (7, "4-7d"), (14, "8-14d"), (30, "15-30d")]


def compute_age_histogram(published_ats: list) -> dict:
    """Buckets articles by age from now, so the UI can show how front-loaded
    (vs. genuinely historical) a ticker's coverage is -- directly informs how
    much signal a daily time series would actually have per bucket."""
    now = datetime.now(timezone.utc)
    counts = {label: 0 for _, label in AGE_BUCKETS}
    counts["30d+"] = 0

    for raw in published_ats:
        if not raw:
            continue
        try:
            dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            continue
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        age_days = (now - dt).total_seconds() / 86400

        for max_days, label in AGE_BUCKETS:
            if age_days <= max_days:
                counts[label] += 1
                break
        else:
            counts["30d+"] += 1

    return counts


# -- Auth -------------------------------------------------------------------
# Free accounts, email + password only. The SPA shell itself is served to
# anyone (the landing/login pages live in it); every data endpoint under /api
# except the auth ones requires a signed-in session.

def _public_user(row):
    return {"id": row["id"], "email": row["email"], "name": row["name"]}


# Read-only API tokens (for agents/scripts) may call only these GET routes --
# an allowlist rather than "any GET", since some GETs (e.g. /sentiment) kick
# off LLM work, and tokens must never trigger writes or refreshes.
_TOKEN_ALLOWED = re.compile(r"^/api/(companies(/[A-Za-z0-9.\-]+/brief)?|feed|market/(indices|news|movers|insiders|congress))$")


def _token_user_id():
    header = request.headers.get("Authorization", "")
    if not header.startswith("Bearer "):
        return None
    digest = hashlib.sha256(header[7:].strip().encode()).hexdigest()
    with db.connect() as conn:
        row = conn.execute(
            "SELECT id, user_id FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL", (digest,)
        ).fetchone()
        if row is None:
            return None
        conn.execute("UPDATE api_tokens SET last_used_at = ? WHERE id = ?", (utcnow_iso(), row["id"]))
    return row["user_id"]


@app.before_request
def require_login_for_api():
    if not request.path.startswith("/api/") or request.path.startswith("/api/auth/"):
        return None
    if "user_id" in session:
        return None
    if request.headers.get("Authorization"):
        if request.method == "GET" and _TOKEN_ALLOWED.match(request.path) and _token_user_id() is not None:
            return None
        return jsonify({"error": "invalid_or_unauthorized_token"}), 401
    return jsonify({"error": "auth_required"}), 401


@app.route("/api/auth/signup", methods=["POST"])
def auth_signup():
    payload = request.get_json(silent=True) or {}
    name = (payload.get("name") or "").strip()
    email = (payload.get("email") or "").strip().lower()
    password = payload.get("password") or ""

    if not name or not email or "@" not in email:
        return jsonify({"error": "A name and a valid email are required."}), 400
    if len(password) < 8:
        return jsonify({"error": "Password must be at least 8 characters."}), 400

    with db.connect() as conn:
        existing = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
        if existing:
            return jsonify({"error": "An account with this email already exists."}), 409
        cur = conn.execute(
            "INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)",
            # pbkdf2 rather than werkzeug's scrypt default -- macOS system
            # Python builds lack hashlib.scrypt, and pbkdf2 hashes verify
            # identically everywhere.
            (email, name, generate_password_hash(password, method="pbkdf2:sha256")),
        )
        user = conn.execute("SELECT * FROM users WHERE id = ?", (cur.lastrowid,)).fetchone()

    session.permanent = True
    session["user_id"] = user["id"]
    return jsonify({"user": _public_user(user)})


@app.route("/api/auth/login", methods=["POST"])
def auth_login():
    payload = request.get_json(silent=True) or {}
    email = (payload.get("email") or "").strip().lower()
    password = payload.get("password") or ""

    with db.connect() as conn:
        user = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    if user is None or not check_password_hash(user["password_hash"], password):
        return jsonify({"error": "Incorrect email or password."}), 401

    session.permanent = True
    session["user_id"] = user["id"]
    return jsonify({"user": _public_user(user)})


@app.route("/api/auth/logout", methods=["POST"])
def auth_logout():
    session.pop("user_id", None)
    return jsonify({"ok": True})


@app.route("/api/auth/me")
def auth_me():
    if "user_id" not in session:
        return jsonify({"error": "auth_required"}), 401
    with db.connect() as conn:
        user = conn.execute("SELECT * FROM users WHERE id = ?", (session["user_id"],)).fetchone()
    if user is None:
        session.pop("user_id", None)
        return jsonify({"error": "auth_required"}), 401
    return jsonify({"user": _public_user(user)})


@app.route("/api/filters")
def api_filters():
    with db.connect() as conn:
        sources = [r["source"] for r in conn.execute("SELECT DISTINCT source FROM articles ORDER BY source")]
        queries = [r["query_context"] for r in conn.execute("SELECT DISTINCT query_context FROM articles ORDER BY query_context")]
        total = conn.execute("SELECT COUNT(*) c FROM articles").fetchone()["c"]
        counts_by_source = {
            r["source"]: r["c"]
            for r in conn.execute("SELECT source, COUNT(*) c FROM articles GROUP BY source")
        }
    return jsonify({"sources": sources, "queries": queries, "total": total, "counts_by_source": counts_by_source})


@app.route("/api/articles")
def api_articles():
    source_filter = request.args.get("source", "").strip()
    query_filter = request.args.get("query", "").strip()
    limit = min(int(request.args.get("limit", 30) or 30), 200)

    sql = "SELECT * FROM articles WHERE 1=1"
    params = []
    if source_filter:
        sql += " AND source = ?"
        params.append(source_filter)
    if query_filter:
        sql += " AND query_context = ?"
        params.append(query_filter)
    sql += " ORDER BY id DESC LIMIT ?"
    params.append(limit)

    with db.connect() as conn:
        articles = [dict(r) for r in conn.execute(sql, params)]

    for a in articles:
        a["summary_len"] = len(a["summary"]) if a.get("summary") else 0
        a["full_text_len"] = len(a["full_text"]) if a.get("full_text") else 0
        a.pop("raw_payload", None)

    return jsonify({"articles": articles})


@app.route("/api/entities")
def api_entities():
    query = request.args.get("query", "").strip()
    if not query:
        return jsonify({"error": "query parameter required"}), 400

    spacy_extractor, llm_extractor = get_ner_extractors()
    result = run_entity_extraction(query, db=db, spacy_extractor=spacy_extractor, llm_extractor=llm_extractor)
    return jsonify(result)


@app.route("/api/company-search")
def api_company_search():
    query = request.args.get("q", "").strip()
    if not query:
        return jsonify({"results": []})

    reference = get_company_reference()
    results = reference.search(query)
    return jsonify({"results": [{"ticker": e.ticker, "company_name": e.company_name} for e in results]})


@app.route("/api/stage-b/trigger", methods=["POST"])
def api_stage_b_trigger():
    payload = request.get_json(force=True) or {}
    tickers = payload.get("tickers", [])
    items = [(t["ticker"], t["company_name"]) for t in tickers if t.get("ticker")]
    if not items:
        return jsonify({"error": "tickers required"}), 400

    uid = session.get("user_id")
    if uid is not None:
        with db.connect() as conn:
            conn.executemany(
                "DELETE FROM hidden_tickers WHERE user_id = ? AND ticker = ?",
                [(uid, t) for t, _ in items],
            )
    threading.Thread(target=_run_stage_b_background, args=(items,), daemon=True).start()
    return jsonify({"started": [t for t, _ in items]})


@app.route("/api/stage-b/status")
def api_stage_b_status():
    with _stage_b_lock:
        return jsonify(dict(_stage_b_jobs))


def _hidden_tickers(conn) -> set:
    uid = session.get("user_id")
    if uid is None:
        return set()
    return {r["ticker"] for r in conn.execute("SELECT ticker FROM hidden_tickers WHERE user_id = ?", (uid,))}


@app.route("/api/watchlist/<ticker>/hide", methods=["POST"])
def api_watchlist_hide(ticker):
    uid = session.get("user_id")
    if uid is None:
        return jsonify({"error": "auth_required"}), 401
    ticker = ticker.strip().upper()
    with db.connect() as conn:
        conn.execute("INSERT OR IGNORE INTO hidden_tickers (user_id, ticker) VALUES (?, ?)", (uid, ticker))
    return jsonify({"hidden": ticker})


@app.route("/api/watchlist/<ticker>/unhide", methods=["POST"])
def api_watchlist_unhide(ticker):
    uid = session.get("user_id")
    if uid is None:
        return jsonify({"error": "auth_required"}), 401
    with db.connect() as conn:
        conn.execute("DELETE FROM hidden_tickers WHERE user_id = ? AND ticker = ?", (uid, ticker.strip().upper()))
    return jsonify({"unhidden": ticker.strip().upper()})


@app.route("/api/feed")
def api_feed():
    """Cross-watchlist headline feed (the "Today" page)."""
    try:
        limit = max(1, min(int(request.args.get("limit", 100)), 300))
    except ValueError:
        limit = 100
    with db.connect() as conn:
        hidden = _hidden_tickers(conn)
    return jsonify({"items": brief_mod.build_feed(db, exclude=hidden, limit=limit)})


# -- Market overview (the home page) ------------------------------------------
# Each endpoint is independent so one upstream failing never blanks the page.

def _watch_tickers() -> list[str]:
    with db.connect() as conn:
        hidden = _hidden_tickers(conn)
        rows = conn.execute("SELECT DISTINCT query_context AS t FROM articles WHERE stage = 'B'").fetchall()
    return sorted(r["t"] for r in rows if r["t"] and r["t"] not in hidden)


def _market_response(fn, *args):
    from src import market_data  # noqa: F401  (import errors surface as 502, not a crash)
    try:
        return jsonify(fn(*args))
    except Exception as exc:
        logging.getLogger(__name__).warning("market endpoint failed: %s", exc)
        return jsonify({"error": str(exc)}), 502


@app.route("/api/market/indices")
def api_market_indices():
    from src import market_data
    return _market_response(market_data.get_indices)


@app.route("/api/market/news")
def api_market_news():
    from src import market_data
    return _market_response(market_data.get_news, request.args.get("topic") or None)


@app.route("/api/market/movers")
def api_market_movers():
    from src import market_data

    def go():
        return {**market_data.get_movers(), "watchlist": _watch_tickers()}
    return _market_response(go)


@app.route("/api/market/insiders")
def api_market_insiders():
    from src import market_data
    return _market_response(lambda: market_data.get_trades("INSIDER_TX", _watch_tickers()))


@app.route("/api/market/congress")
def api_market_congress():
    from src import market_data
    return _market_response(lambda: market_data.get_trades("CONGRESS", _watch_tickers()))


@app.route("/api/news-ticker")
def api_news_ticker():
    """Most recent headlines across the caller's visible watchlist, for the header tape."""
    with db.connect() as conn:
        hidden = _hidden_tickers(conn)
        rows = conn.execute(
            "SELECT query_context AS ticker, title, source, published_at FROM articles "
            "WHERE stage = 'B' AND title IS NOT NULL AND title != '' AND published_at IS NOT NULL "
            "ORDER BY published_at DESC LIMIT 600"
        ).fetchall()
    seen, per_ticker, items = set(), {}, []
    for r in rows:
        t = r["ticker"]
        key = (r["title"] or "").strip().lower()
        if t in hidden or key in seen or per_ticker.get(t, 0) >= 3:
            continue
        seen.add(key)
        per_ticker[t] = per_ticker.get(t, 0) + 1
        items.append({"ticker": t, "title": r["title"], "source": r["source"], "published_at": r["published_at"]})
        if len(items) >= 30:
            break
    return jsonify({"items": items})


@app.route("/api/companies")
def api_companies():
    with db.connect() as conn:
        hidden = _hidden_tickers(conn)
        rows = conn.execute("""
            SELECT query_context AS ticker, COUNT(*) AS article_count,
                   MIN(published_at) AS earliest, MAX(published_at) AS latest
            FROM articles WHERE stage = 'B' GROUP BY query_context
        """).fetchall()
        rows = [r for r in rows if r["ticker"] not in hidden]

        companies = []
        for r in rows:
            ticker = r["ticker"]
            company_name = _lookup_company_name(conn, ticker)
            themes = [t["query_context"] for t in conn.execute("""
                SELECT DISTINCT a.query_context FROM article_entities ae
                JOIN articles a ON a.id = ae.article_id
                WHERE ae.ticker = ? AND a.stage = 'A'
            """, (ticker,))]
            companies.append({
                "ticker": ticker,
                "company_name": company_name,
                "article_count": r["article_count"],
                "earliest": r["earliest"],
                "latest": r["latest"],
                "themes": themes,
            })

    for c in companies:
        try:
            c.update(brief_mod.watchlist_summary(db, c["ticker"]))
        except Exception:
            pass
    return jsonify({"companies": companies, "hidden": sorted(hidden)})


@app.route("/api/companies/<ticker>")
def api_company_detail(ticker):
    with db.connect() as conn:
        articles = [dict(r) for r in conn.execute(
            "SELECT * FROM articles WHERE stage = 'B' AND query_context = ? ORDER BY published_at DESC",
            (ticker,),
        )]
        company_name = _lookup_company_name(conn, ticker)
        themes = [t["query_context"] for t in conn.execute("""
            SELECT DISTINCT a.query_context FROM article_entities ae
            JOIN articles a ON a.id = ae.article_id
            WHERE ae.ticker = ? AND a.stage = 'A'
        """, (ticker,))]
        source_counts = {
            r["source"]: r["c"] for r in conn.execute(
                "SELECT source, COUNT(*) c FROM articles WHERE stage='B' AND query_context=? GROUP BY source",
                (ticker,),
            )
        }
        # The most recent persisted ingestion_runs row per source -- this is
        # what lets the dashboard tell "ran and genuinely found 0 articles"
        # (e.g. Benzinga's tickers= filter often returns nothing for a given
        # name) apart from "never attempted", since in-memory job status
        # (_stage_b_jobs) is lost on every dev-server restart.
        source_runs = {
            r["source"]: {"status": r["status"], "fetched": r["articles_fetched"],
                           "new": r["articles_new"], "finished_at": r["finished_at"],
                           "error": r["error_message"]}
            for r in conn.execute("""
                SELECT source, status, articles_fetched, articles_new, finished_at, error_message
                FROM ingestion_runs ir
                WHERE stage='B' AND query=?
                AND id = (SELECT MAX(id) FROM ingestion_runs WHERE source=ir.source AND stage='B' AND query=ir.query)
            """, (ticker,))
        }

    for a in articles:
        a["summary_len"] = len(a["summary"]) if a.get("summary") else 0
        a["full_text_len"] = len(a["full_text"]) if a.get("full_text") else 0
        a.pop("raw_payload", None)

    if not articles and company_name == ticker:
        return jsonify({"error": "no data for this ticker"}), 404

    age_histogram = compute_age_histogram([a["published_at"] for a in articles])
    dates = [a["published_at"] for a in articles if a["published_at"]]

    return jsonify({
        "ticker": ticker,
        "company_name": company_name,
        "themes": themes,
        "source_counts": source_counts,
        "source_runs": source_runs,
        "articles": articles,
        "age_histogram": age_histogram,
        "earliest": min(dates) if dates else None,
        "latest": max(dates) if dates else None,
    })


@app.route("/api/companies/<ticker>/sentiment")
def api_company_sentiment(ticker):
    from src.sentiment.pipeline import run_sentiment_analysis

    with db.connect() as conn:
        company_name = _lookup_company_name(conn, ticker)

    finbert_analyzer, llm_analyzer = get_sentiment_analyzers()
    result = run_sentiment_analysis(ticker, company_name, db=db,
                                     finbert_analyzer=finbert_analyzer, llm_analyzer=llm_analyzer)
    return jsonify(result)


@app.route("/api/companies/<ticker>/sentiment-stream")
def api_company_sentiment_stream(ticker):
    """Same work as /sentiment, but streamed via SSE -- FinBERT + LLM scoring
    can take up to a minute, and the client can show real progress instead of
    a silent blocking wait (see run_sentiment_analysis_iter)."""
    from src.sentiment.pipeline import run_sentiment_analysis_iter

    with db.connect() as conn:
        company_name = _lookup_company_name(conn, ticker)

    finbert_analyzer, llm_analyzer = get_sentiment_analyzers()

    def event(payload: dict) -> str:
        return f"data: {json.dumps(payload, default=str)}\n\n"

    def generate():
        for item in run_sentiment_analysis_iter(ticker, company_name, db=db,
                                                  finbert_analyzer=finbert_analyzer, llm_analyzer=llm_analyzer):
            yield event(item)

    return Response(
        stream_with_context(generate()),
        mimetype="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.route("/api/companies/<ticker>/valuation")
def api_company_valuation(ticker):
    from src.valuation.pipeline import get_valuation

    period = request.args.get("period", "annual")
    try:
        result = get_valuation(ticker, period=period)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502
    return jsonify(result)


@app.route("/api/companies/<ticker>/qis-factors")
def api_company_qis_factors(ticker):
    from src.valuation.qis_factors import build_factor_scorecard

    try:
        result = build_factor_scorecard(ticker)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502
    return jsonify(result)


@app.route("/api/companies/<ticker>/historical-factors")
def api_company_historical_factors(ticker):
    from src.valuation.historical_factors import build_historical_scorecard

    try:
        result = build_historical_scorecard(ticker)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502
    return jsonify(result)


@app.route("/api/companies/<ticker>/peers")
def api_company_peers(ticker):
    from src.valuation.peer_selection import suggest_peers

    refresh = request.args.get("refresh") == "true"
    try:
        result = suggest_peers(ticker, refresh=refresh)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502
    return jsonify(result)


@app.route("/api/companies/<ticker>/signals")
def api_company_signals(ticker):
    from src.signals.pipeline import analyze_signals
    return jsonify(analyze_signals(ticker, db=db))


@app.route("/api/companies/<ticker>/investment-thesis")
def api_investment_thesis(ticker):
    from src.valuation.thesis import generate_investment_thesis

    refresh = request.args.get("refresh") == "true"
    try:
        result = generate_investment_thesis(ticker, db=db, refresh=refresh)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502
    return jsonify(result)


@app.route("/api/companies/<ticker>/brief")
def api_company_brief(ticker):
    """One call: persisted thesis + cases + live headlines/sentiment. Never
    blocks on the LLM -- starts background generation if no brief exists yet
    and reports status ("ready" | "generating" | "error" | "none")."""
    ticker = ticker.upper()
    with db.connect() as conn:
        company_name = _lookup_company_name(conn, ticker)
    return jsonify(brief_mod.get_brief(ticker, company_name, db))


@app.route("/api/companies/<ticker>/brief/refresh", methods=["POST"])
def api_company_brief_refresh(ticker):
    ticker = ticker.upper()
    with db.connect() as conn:
        company_name = _lookup_company_name(conn, ticker)
    started = brief_mod.start_refresh(ticker, company_name, db)
    return jsonify({"started": started}), (202 if started else 200)


# -- API tokens (managed from the signed-in UI; usable read-only by agents) --

@app.route("/api/tokens", methods=["GET"])
def api_tokens_list():
    if "user_id" not in session:
        return jsonify({"error": "auth_required"}), 401
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT id, name, prefix, created_at, last_used_at, revoked_at FROM api_tokens "
            "WHERE user_id = ? ORDER BY id DESC", (session["user_id"],)
        ).fetchall()
    return jsonify({"tokens": [dict(r) for r in rows]})


@app.route("/api/tokens", methods=["POST"])
def api_tokens_create():
    if "user_id" not in session:
        return jsonify({"error": "auth_required"}), 401
    name = ((request.get_json(silent=True) or {}).get("name") or "").strip()[:60]
    if not name:
        return jsonify({"error": "A token name is required."}), 400
    token = "sx_" + secrets.token_urlsafe(32)
    with db.connect() as conn:
        conn.execute(
            "INSERT INTO api_tokens (user_id, name, token_hash, prefix) VALUES (?, ?, ?, ?)",
            (session["user_id"], name, hashlib.sha256(token.encode()).hexdigest(), token[:10]),
        )
    # The only time the raw token is ever returned.
    return jsonify({"token": token, "name": name}), 201


@app.route("/api/tokens/<int:token_id>", methods=["DELETE"])
def api_tokens_revoke(token_id):
    if "user_id" not in session:
        return jsonify({"error": "auth_required"}), 401
    with db.connect() as conn:
        cur = conn.execute(
            "UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
            (utcnow_iso(), token_id, session["user_id"]),
        )
    return jsonify({"revoked": cur.rowcount > 0})


@app.route("/api/companies/<ticker>/stock-pitch")
def api_stock_pitch(ticker):
    from src.valuation.pitch import STANCES, generate_stock_pitch

    stance = request.args.get("stance") or None
    if stance is not None and stance not in STANCES:
        return jsonify({"error": f"stance must be one of {STANCES}"}), 400
    refresh = request.args.get("refresh") == "true"

    try:
        result = generate_stock_pitch(ticker, stance=stance, db=db, refresh=refresh)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502
    return jsonify(result)


@app.route("/api/companies/<ticker>/comparables-rationale", methods=["POST"])
def api_comparables_rationale(ticker):
    """Two independent LLM calls run concurrently -- valuation (numeric
    metric comparison) and sentiment (news-article comparison) are different
    enough tasks that bundling them into one call would dilute both; see
    src/valuation/rationale.py and src/signals/rationale.py for why each is
    its own single call rather than one-per-factor."""
    from concurrent.futures import ThreadPoolExecutor

    from src.signals.rationale import generate_sentiment_rationale
    from src.valuation.rationale import generate_valuation_rationale

    peers = [p.upper() for p in (request.get_json(silent=True) or {}).get("peers", []) if p]

    # The two halves are independent: if one fails, still return the other
    # (with the reason) instead of failing the whole panel.
    result = {"valuation": None, "sentiment": None, "errors": {}}
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = {
            "valuation": pool.submit(generate_valuation_rationale, ticker, peers),
            "sentiment": pool.submit(generate_sentiment_rationale, ticker, peers, db),
        }
        for key, fut in futures.items():
            try:
                result[key] = fut.result()
            except Exception as exc:
                logging.getLogger(__name__).warning("comparables rationale (%s) failed for %s: %s", key, ticker, exc)
                result["errors"][key] = str(exc)
    if result["valuation"] is None and result["sentiment"] is None:
        return jsonify({"error": "; ".join(result["errors"].values()) or "rationale unavailable"}), 502
    return jsonify(result)


@app.route("/api/search-stream")
def search_stream():
    query = request.args.get("q", "").strip()
    max_results = int(request.args.get("max_results", 20))

    if not query:
        return Response("data: " + json.dumps({"type": "error", "message": "empty query"}) + "\n\n",
                         mimetype="text/event-stream")

    def event(payload: dict) -> str:
        return f"data: {json.dumps(payload, default=str)}\n\n"

    def generate():
        totals = {"fetched": 0, "new": 0}
        source_names = [s.name for s in STAGE_A_SOURCES]
        yield event({"type": "sources", "sources": source_names, "query": query})

        for result in run_stage_a_iter(query, max_results=max_results):
            totals["fetched"] += result.get("fetched", 0)
            totals["new"] += result.get("new", 0)
            result["articles"] = [{k: v for k, v in a.items() if k != "raw_payload"} for a in result.get("articles", [])]
            yield event({"type": "source_done", **result})

        yield event({"type": "complete", "query": query, **totals})

    return Response(
        stream_with_context(generate()),
        mimetype="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.route("/", defaults={"path": ""})
@app.route("/<path:path>")
def spa(path):
    """Serve the built React app, falling back to index.html for client-side
    routes (e.g. /browse) so a hard refresh on those URLs works."""
    full_path = DIST_DIR / path
    if path and full_path.is_file():
        return send_from_directory(DIST_DIR, path)
    return send_from_directory(DIST_DIR, "index.html")


if __name__ == "__main__":
    if not (DIST_DIR / "index.html").exists():
        print(f"No build found at {DIST_DIR}. Run: cd webapp/frontend && npm run build")
    app.run(debug=True, threaded=True, port=5000)
