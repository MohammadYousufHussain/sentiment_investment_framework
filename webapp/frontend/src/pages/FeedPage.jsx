import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { getCompanies, getFeed } from '../lib/api'
import { SentimentMovers, VerdictChanges } from '../components/MarketSignals'
import { SentimentBadge } from '../components/Badge'
import { SOURCE_LABEL, dayLabel, timeAgo } from '../lib/format'

const PAGE = 100

function Toggle({ pressed, onClick, children, testId }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={pressed}
      data-testid={testId}
      className={`px-3 py-1.5 rounded-md border text-[12px] font-medium cursor-pointer transition-colors ${
        pressed ? 'border-series-1/60 bg-series-1/15 text-series-1' : 'border-hairline text-ink-secondary hover:text-ink hover:bg-panel'
      }`}
    >
      {children}
    </button>
  )
}

function FeedRow({ item, onPickTicker }) {
  const dim = item.relevance === 'Incidental'
  return (
    <li data-testid="feed-item" className="flex items-start gap-3 px-4 py-3 border-t border-hairline first:border-t-0 hover:bg-panel/40 transition-colors">
      <span className="w-24 shrink-0 pt-0.5">
        {item.label ? <SentimentBadge label={item.label} /> : <span className="text-[11px] text-ink-muted">unscored</span>}
      </span>
      <span className="min-w-0 flex-1">
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className={`block text-[14px] leading-snug hover:underline ${dim ? 'text-ink-secondary' : 'text-ink'}`}
        >
          {item.title}
        </a>
        <span className="block text-[11px] text-ink-muted mt-1">
          {SOURCE_LABEL[item.source] ?? item.source}
          {' · '}
          <time dateTime={item.published_at}>{timeAgo(item.published_at)}</time>
          {dim && ' · mentioned in passing'}
        </span>
      </span>
      <span className="flex flex-wrap justify-end gap-1 max-w-[9rem] shrink-0">
        {item.tickers.map((t) => (
          <button
            key={t}
            onClick={() => onPickTicker(t)}
            title={`Show only ${t}`}
            className="font-mono text-[11px] font-semibold text-series-1 bg-series-1/10 hover:bg-series-1/20 rounded px-1.5 py-0.5 cursor-pointer"
          >
            {t}
          </button>
        ))}
      </span>
    </li>
  )
}

export default function FeedPage() {
  const [limit, setLimit] = useState(PAGE)
  const [items, setItems] = useState(null)
  const [error, setError] = useState(false)
  const [hideNeutral, setHideNeutral] = useState(false)
  const [primaryOnly, setPrimaryOnly] = useState(false)
  const [ticker, setTicker] = useState(null)
  const [companies, setCompanies] = useState([])

  useEffect(() => { getCompanies().then((d) => setCompanies(d.companies)).catch(() => {}) }, [])

  useEffect(() => {
    let cancelled = false
    const load = () => getFeed(limit)
      .then((d) => { if (!cancelled) { setItems(d.items); setError(false) } })
      .catch(() => !cancelled && setError(true))
    load()
    const id = setInterval(load, 60000)
    return () => { cancelled = true; clearInterval(id) }
  }, [limit])

  const visible = useMemo(() => (items ?? []).filter((i) =>
    (!hideNeutral || (i.label && i.label !== 'Neutral')) &&
    (!primaryOnly || i.relevance === 'Primary') &&
    (!ticker || i.tickers.includes(ticker))
  ), [items, hideNeutral, primaryOnly, ticker])

  const groups = useMemo(() => {
    const out = []
    for (const i of visible) {
      const day = dayLabel(i.published_at)
      if (out.length === 0 || out[out.length - 1].day !== day) out.push({ day, rows: [] })
      out[out.length - 1].rows.push(i)
    }
    return out
  }, [visible])

  return (
    <main id="main" className="max-w-6xl xl:max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10">
      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight">Today</h1>
        <p className="text-sm text-ink-secondary mt-1">Every headline across your watchlist, newest first, with how the news reads for each stock.</p>
      </header>

      <div className="grid xl:grid-cols-[minmax(0,1fr)_320px] gap-x-10 gap-y-8 items-start">
        <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 mb-5" role="group" aria-label="Feed filters">
          <Toggle pressed={hideNeutral} onClick={() => setHideNeutral((v) => !v)} testId="filter-hide-neutral">Hide neutral</Toggle>
          <Toggle pressed={primaryOnly} onClick={() => setPrimaryOnly((v) => !v)} testId="filter-primary">About the company</Toggle>
          {ticker && (
            <button
              onClick={() => setTicker(null)}
              className="px-3 py-1.5 rounded-md border border-series-1/60 bg-series-1/15 text-series-1 text-[12px] font-medium cursor-pointer"
            >
              {ticker} ✕
            </button>
          )}
        </div>

        {error && items === null ? (
          <p role="alert" className="text-sm text-critical py-8">Couldn't load the feed. Try again in a moment.</p>
        ) : items === null ? (
          <p role="status" className="text-sm text-ink-muted py-8">Loading…</p>
        ) : groups.length === 0 ? (
          <p className="text-sm text-ink-muted py-8">No headlines match these filters.</p>
        ) : (
          <div className="space-y-6" data-testid="feed">
            {groups.map((g) => (
              <section key={g.day} aria-label={g.day}>
                <h2 className="text-[11px] uppercase tracking-wide text-ink-muted mb-2">{g.day}</h2>
                <ul className="border border-hairline rounded-lg bg-surface overflow-hidden">
                  {g.rows.map((i) => <FeedRow key={i.id} item={i} onPickTicker={setTicker} />)}
                </ul>
              </section>
            ))}
            {items.length >= limit && (
              <button
                onClick={() => setLimit((l) => l + PAGE)}
                className="rounded-md border border-hairline px-4 py-2 text-[12px] font-medium text-ink-secondary hover:text-ink hover:bg-panel cursor-pointer"
              >
                Show more
              </button>
            )}
          </div>
        )}
        </div>

        <aside aria-label="Signals" className="xl:sticky xl:top-[4.5rem] space-y-6">
          <section aria-labelledby="rail-movers" className="border border-hairline rounded-lg bg-surface px-4 py-3">
            <h2 id="rail-movers" className="text-[11px] uppercase tracking-wide text-ink-muted mb-1">Sentiment movers</h2>
            <p className="text-[11px] text-ink-muted mb-2">Last 3 days vs prior 2 weeks</p>
            <SentimentMovers companies={companies} layout="stack" />
          </section>
          <section aria-labelledby="rail-verdicts" className="border border-hairline rounded-lg bg-surface px-4 py-3">
            <h2 id="rail-verdicts" className="text-[11px] uppercase tracking-wide text-ink-muted mb-2">Verdict changes</h2>
            <VerdictChanges companies={companies} />
          </section>
        </aside>
      </div>
    </main>
  )
}
