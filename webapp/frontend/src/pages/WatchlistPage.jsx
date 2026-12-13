import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { getCompanies, getStageBStatus, hideTicker, searchCompanies, triggerStageB } from '../lib/api'
import { Badge } from '../components/Badge'
import { SentimentDirection, VerdictChange, VerdictChip } from '../components/brief/Verdict'
import { shortLabel, signedRank, timeAgo } from '../lib/format'

function AddCompany({ tracked, onStarted }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [open, setOpen] = useState(false)
  const [searching, setSearching] = useState(false)
  const [message, setMessage] = useState('')
  const [manualName, setManualName] = useState('')
  const debounceRef = useRef(null)
  const containerRef = useRef(null)

  useEffect(() => {
    const onDown = (e) => containerRef.current && !containerRef.current.contains(e.target) && setOpen(false)
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  function onChange(e) {
    const value = e.target.value
    setQuery(value)
    setMessage('')
    clearTimeout(debounceRef.current)
    if (!value.trim()) { setResults([]); setOpen(false); return }
    debounceRef.current = setTimeout(() => {
      setSearching(true)
      searchCompanies(value.trim())
        .then((d) => { setResults(d.results); setOpen(true) })
        .catch(() => { setResults([]); setOpen(true) })
        .finally(() => setSearching(false))
    }, 250)
  }

  function add(c) {
    setOpen(false); setQuery(''); setResults([]); setManualName('')
    triggerStageB([{ ticker: c.ticker, company_name: c.company_name }])
      .then(() => { setMessage(`Added ${c.ticker} — fetching news and writing the first brief…`); onStarted?.() })
      .catch((err) => setMessage(`Couldn't add ${c.ticker}: ${err.message}`))
  }

  // The ticker list is a periodic SEC snapshot, so very new listings can be
  // missing. If the query looks like a ticker and isn't in the results, let
  // the user add it by hand (the company name drives the news search).
  const typed = query.trim().toUpperCase()
  const canAddManually = !searching && /^[A-Z][A-Z.\-]{0,5}$/.test(typed) && !results.some((r) => r.ticker.toUpperCase() === typed)

  return (
    <div ref={containerRef} className="relative mb-8">
      <label htmlFor="add-company" className="sr-only">Add a company by ticker or name</label>
      <input
        id="add-company"
        type="text"
        value={query}
        onChange={onChange}
        onFocus={() => results.length > 0 && setOpen(true)}
        placeholder="Add a company — type a ticker or name (e.g. MU, Micron)"
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls="add-company-list"
        className="w-full max-w-lg px-4 py-3 rounded-lg border border-hairline bg-surface text-ink placeholder:text-ink-muted text-sm focus:outline-none focus:ring-2 focus:ring-series-1/50"
      />
      {open && (
        <ul id="add-company-list" role="listbox" className="absolute z-10 mt-1 w-full max-w-lg border border-hairline rounded-lg bg-surface shadow-lg overflow-hidden">
          {searching ? (
            <li className="text-[12px] text-ink-muted px-4 py-3">Searching…</li>
          ) : results.length === 0 ? (
            <li className="text-[12px] text-ink-muted px-4 py-3">No matches.</li>
          ) : (
            results.map((c) => (
              <li key={c.ticker} role="option" aria-selected="false">
                <button
                  onClick={() => add(c)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-panel transition-colors border-t border-hairline first:border-t-0 cursor-pointer"
                >
                  <span className="min-w-0">
                    <span className="font-mono text-[12px] font-semibold text-series-1 mr-2">{c.ticker}</span>
                    <span className="text-[13px] text-ink-secondary truncate">{c.company_name}</span>
                  </span>
                  {tracked.has(c.ticker) && <Badge tone="neutral">on watchlist</Badge>}
                </button>
              </li>
            ))
          )}
          {canAddManually && (
            <li className="border-t border-hairline px-4 py-3" data-testid="manual-add">
              <p className="text-[12px] text-ink-muted mb-2">Not in the ticker list? Add <span className="font-mono font-semibold text-ink-secondary">{typed}</span> manually:</p>
              <div className="flex gap-2">
                <input
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Company name (e.g. Anthropic PBC)"
                  aria-label={`Company name for ${typed}`}
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-md border border-hairline bg-page text-[13px] text-ink placeholder:text-ink-muted focus:outline-none focus:ring-2 focus:ring-series-1/50"
                />
                <button
                  onClick={() => manualName.trim() && add({ ticker: typed, company_name: manualName.trim() })}
                  disabled={!manualName.trim()}
                  className="px-3 py-1.5 rounded-md bg-series-1 text-white text-[12px] font-medium disabled:opacity-40 cursor-pointer"
                >
                  Add
                </button>
              </div>
            </li>
          )}
        </ul>
      )}
      <p role="status" aria-live="polite" className="text-[12px] text-ink-secondary mt-2 min-h-[1rem]">{message}</p>
    </div>
  )
}

function CompanyCard({ c, onHide }) {
  const [confirming, setConfirming] = useState(false)
  const busy = c.status === 'running'
  const writing = c.brief_status === 'generating'
  const headline = c.latest_headline
  return (
    <li className="relative">
      <Link
        to={`/c/${c.ticker}`}
        data-testid="company-card"
        className="block h-full border border-hairline rounded-lg bg-surface px-5 py-4 hover:bg-panel/50 hover:border-ink-muted/40 transition-colors"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-[15px] font-semibold text-ink">{c.ticker}</p>
            <p className="text-[12px] text-ink-muted truncate">{c.company_name}</p>
          </div>
          {c.verdict ? <VerdictChip recommendation={c.verdict} /> : <Badge tone="neutral">no thesis yet</Badge>}
        </div>

        <p className="mt-3"><SentimentDirection label={c.sentiment_label} direction={c.sentiment_direction} /></p>
        <VerdictChange change={c.verdict_change} className="mt-1" />

        {headline && (
          <p className="mt-3 text-[13px] text-ink-secondary leading-snug line-clamp-2">
            {headline.title}
            <span className="block text-[11px] text-ink-muted mt-1">{timeAgo(headline.published_at)}</span>
          </p>
        )}

        <p className="mt-3 text-[11px] text-ink-muted" role="status">
          {busy ? 'Fetching news…' : writing ? 'Writing the thesis…' : c.brief_as_of ? `Thesis updated ${timeAgo(c.brief_as_of)}` : `${c.article_count} articles`}
        </p>
      </Link>
      {confirming ? (
        <div
          role="alertdialog"
          aria-label={`Hide ${c.ticker} from your watchlist?`}
          className="absolute top-2 right-2 flex items-center gap-2 rounded-md border border-hairline bg-panel px-2.5 py-1.5 shadow-lg text-[12px]"
        >
          <span className="text-ink-secondary">Hide {c.ticker}?</span>
          <button onClick={() => onHide(c.ticker)} data-testid="hide-confirm" className="font-medium text-critical hover:underline cursor-pointer">Hide</button>
          <button onClick={() => setConfirming(false)} className="text-ink-muted hover:text-ink cursor-pointer">Cancel</button>
        </div>
      ) : (
        <button
          onClick={() => setConfirming(true)}
          data-testid="hide-button"
          aria-label={`Hide ${c.ticker} from watchlist`}
          title="Hide from watchlist"
          className="absolute bottom-2 right-2 w-6 h-6 rounded text-ink-muted hover:text-ink hover:bg-panel text-[15px] leading-none cursor-pointer"
        >
          ×
        </button>
      )}
    </li>
  )
}

// Tickers whose news tone moved most: last 3 days vs the prior 2 weeks.
function SentimentMovers({ companies }) {
  const movers = companies
    .filter((c) => c.sentiment_delta != null && Math.abs(c.sentiment_delta) >= 0.3)
    .sort((a, b) => Math.abs(b.sentiment_delta) - Math.abs(a.sentiment_delta))
    .slice(0, 10)
  if (movers.length === 0) return null
  return (
    <section aria-labelledby="movers-heading" className="mb-8" data-testid="movers">
      <h2 id="movers-heading" className="text-[11px] uppercase tracking-wide text-ink-muted mb-2">
        Sentiment movers <span className="normal-case tracking-normal">· last 3 days vs prior 2 weeks</span>
      </h2>
      <ul className="flex flex-wrap gap-2">
        {movers.map((c) => {
          const up = c.sentiment_delta > 0
          return (
            <li key={c.ticker}>
              <Link
                to={`/c/${c.ticker}`}
                className="inline-flex items-center gap-2 rounded-full border border-hairline bg-surface hover:bg-panel px-3 py-1.5 text-[12px] transition-colors"
              >
                <span className="font-mono font-semibold text-ink">{c.ticker}</span>
                <span className={up ? 'text-good' : 'text-critical'}>
                  <span aria-hidden="true">{up ? '▲' : '▼'} </span>
                  {up ? 'improving' : 'weakening'}
                </span>
                <span className="text-ink-muted">
                  {c.sentiment_prior_label === c.sentiment_recent_label
                    ? `${shortLabel(c.sentiment_recent_label)} (${signedRank(c.sentiment_delta)})`
                    : `${shortLabel(c.sentiment_prior_label)} → ${shortLabel(c.sentiment_recent_label)}`}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export default function WatchlistPage() {
  const [companies, setCompanies] = useState([])
  const [jobs, setJobs] = useState({})
  const [hidden, setHidden] = useState([])
  const [loading, setLoading] = useState(true)
  const timerRef = useRef(null)

  const load = useCallback(() => {
    return Promise.all([getCompanies(), getStageBStatus()])
      .then(([cd, jd]) => { setCompanies(cd.companies); setHidden(cd.hidden ?? []); setJobs(jd); return { cd, jd } })
      .catch(() => null)
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      const res = await load()
      if (cancelled) return
      const busy = res && (Object.values(res.jd).some((j) => j.status === 'running') ||
        res.cd.companies.some((c) => c.brief_status === 'generating'))
      timerRef.current = setTimeout(tick, busy ? 3000 : 30000)
    }
    tick()
    return () => { cancelled = true; clearTimeout(timerRef.current) }
  }, [load])

  // Merge the persisted roster with in-memory job state so a company that was
  // just added shows up immediately, before any article has landed.
  const byTicker = {}
  for (const c of companies) byTicker[c.ticker] = { ...c }
  for (const [ticker, job] of Object.entries(jobs)) {
    if (hidden.includes(ticker)) continue
    byTicker[ticker] = {
      article_count: 0, ...byTicker[ticker], ticker,
      company_name: byTicker[ticker]?.company_name ?? job.company_name, status: job.status,
    }
  }
  function onHide(ticker) {
    setHidden((h) => [...h, ticker])
    setCompanies((cs) => cs.filter((c) => c.ticker !== ticker))
    hideTicker(ticker).catch(load)
  }

  const rows = Object.values(byTicker).sort((a, b) => a.ticker.localeCompare(b.ticker))

  return (
    <main id="main" className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Watchlist</h1>
        <p className="text-sm text-ink-secondary mt-1">
          The thesis, scenarios and headlines for each company you follow.
        </p>
      </header>

      <AddCompany tracked={new Set(rows.map((r) => r.ticker))} onStarted={load} />

      <SentimentMovers companies={companies} />

      {loading ? (
        <p role="status" className="text-sm text-ink-muted py-8">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-ink-muted py-8">Nothing here yet — add a company above to get started (adding a hidden ticker brings it back).</p>
      ) : (
        <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" data-testid="watchlist">
          {rows.map((c) => <CompanyCard key={c.ticker} c={c} onHide={onHide} />)}
        </ul>
      )}
    </main>
  )
}
