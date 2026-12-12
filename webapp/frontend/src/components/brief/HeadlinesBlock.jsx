import { useMemo, useState } from 'react'
import { SentimentBadge } from '../Badge'
import { dayLabel, signedRank, timeAgo } from '../../lib/format'

const KEY_RELEVANCE = new Set(['Primary', 'Secondary'])
const PAGE = 12

const SOURCE_LABEL = {
  google_news_rss: 'Google News',
  newsapi: 'NewsAPI',
  alpha_vantage: 'Alpha Vantage',
  yahoo_ticker_news: 'Yahoo Finance',
  yahoo_search: 'Yahoo Finance',
  benzinga: 'Benzinga',
}

const WINDOWS = [
  { key: 'historical', label: '15d+' },
  { key: 'mid', label: '4–14d' },
  { key: 'recent', label: '0–3d' },
]

// Three chips left→right (oldest→newest) so the trend reads as a sentence:
// "15–30d +0.4 → 4–14d +0.9 → 0–3d +1.2".
function TrendStrip({ windows }) {
  if (!windows) return null
  return (
    <p className="text-[12px] text-ink-secondary flex flex-wrap items-center gap-x-2" data-testid="sentiment-trend"
       aria-label="Average sentiment on a −2 to +2 scale, oldest to newest">
      <span className="text-ink-muted">Avg sentiment (−2…+2):</span>
      {WINDOWS.map((w, i) => {
        const s = windows[w.key]
        const thin = !s || s.insufficient_data || s.mean_rank == null
        return (
          <span key={w.key} className="flex items-center gap-2">
            {i > 0 && <span aria-hidden="true" className="text-ink-muted">→</span>}
            <span className={thin ? 'text-ink-muted' : 'text-ink'}>
              {w.label} <span className="tabular font-medium">{thin ? 'n/a' : signedRank(s.mean_rank)}</span>
              <span className="text-ink-muted"> ({s?.count ?? 0})</span>
            </span>
          </span>
        )
      })}
    </p>
  )
}

function Headline({ h }) {
  const [open, setOpen] = useState(false)
  const bodyId = `headline-body-${h.id}`
  return (
    <li data-testid="headline-item" className="border-t border-hairline first:border-t-0">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={bodyId}
        className="w-full text-left px-4 py-3 hover:bg-panel/50 transition-colors cursor-pointer flex items-start gap-3"
      >
        <span className="w-24 shrink-0 pt-0.5">
          {h.label ? <SentimentBadge label={h.label} /> : <span className="text-[11px] text-ink-muted">unscored</span>}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] text-ink leading-snug">{h.title}</span>
          <span className="block text-[11px] text-ink-muted mt-1">
            {SOURCE_LABEL[h.source] ?? h.source}
            {h.published_at && (
              <>
                {' · '}
                <time dateTime={h.published_at}>{timeAgo(h.published_at)}</time>
              </>
            )}
            {h.relevance && <> · {h.relevance === 'Primary' ? 'About this company' : h.relevance === 'Secondary' ? 'Discussed' : 'Mentioned in passing'}</>}
          </span>
        </span>
        <span aria-hidden="true" className="text-ink-muted text-[11px] pt-1">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div id={bodyId} className="px-4 pb-4 pl-[7.75rem] space-y-2">
          {h.relevance_reason && (
            <p className="text-[12px] text-ink-secondary">
              <span className="font-semibold text-ink">Why it's rated this way: </span>
              {h.relevance_reason}
            </p>
          )}
          {h.excerpt && <p className="text-[12px] text-ink-muted leading-relaxed">{h.excerpt}{h.excerpt.length >= 700 ? '…' : ''}</p>}
          <a href={h.url} target="_blank" rel="noopener noreferrer" className="inline-block text-[12px] text-series-1 hover:underline">
            Read the original ↗
          </a>
        </div>
      )}
    </li>
  )
}

export default function HeadlinesBlock({ headlines, sentiment }) {
  const scoredCount = headlines.filter((h) => h.relevance).length
  const [mode, setMode] = useState('key')
  const [shown, setShown] = useState(PAGE)

  // "Key stories" hides incidental/unscored items -- but if nothing is scored
  // yet it would hide everything, so fall back to showing all.
  const effectiveMode = scoredCount === 0 ? 'all' : mode
  const filtered = useMemo(
    () => (effectiveMode === 'key' ? headlines.filter((h) => KEY_RELEVANCE.has(h.relevance)) : headlines),
    [headlines, effectiveMode],
  )
  const visible = filtered.slice(0, shown)

  const groups = []
  for (const h of visible) {
    const label = dayLabel(h.published_at)
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.items.push(h)
    else groups.push({ label, items: [h] })
  }

  return (
    <section aria-labelledby="headlines-heading" data-testid="headlines-section">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 mb-3">
        <h2 id="headlines-heading" className="text-[11px] uppercase tracking-wide text-ink-muted">
          Headlines <span className="tabular">({filtered.length})</span>
        </h2>
        {scoredCount > 0 && (
          <div role="group" aria-label="Filter headlines" className="flex gap-1 border border-hairline rounded-md p-0.5">
            {[['key', 'Key stories'], ['all', 'All']].map(([k, label]) => (
              <button
                key={k}
                onClick={() => { setMode(k); setShown(PAGE) }}
                aria-pressed={effectiveMode === k}
                className={`px-3 py-1 rounded text-[12px] font-medium cursor-pointer ${
                  effectiveMode === k ? 'bg-panel text-ink' : 'text-ink-muted hover:text-ink-secondary'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="mb-3"><TrendStrip windows={sentiment?.windows} /></div>

      {headlines.length === 0 ? (
        <div className="border border-hairline rounded-lg bg-surface px-5 py-6 text-sm text-ink-muted">
          No headlines yet — use “Fetch latest news” above.
        </div>
      ) : (
        <div className="space-y-5">
          {groups.map((g) => (
            <div key={g.label}>
              <h3 className="text-[12px] font-semibold text-ink-secondary mb-1.5">{g.label}</h3>
              <ol className="border border-hairline rounded-lg bg-surface overflow-hidden">
                {g.items.map((h) => <Headline key={h.id} h={h} />)}
              </ol>
            </div>
          ))}
          {filtered.length > shown && (
            <button
              onClick={() => setShown((n) => n + PAGE)}
              className="rounded-md border border-hairline px-3.5 py-2 text-[12px] font-medium text-ink-secondary hover:text-ink hover:bg-panel cursor-pointer"
            >
              Show {Math.min(PAGE, filtered.length - shown)} more
            </button>
          )}
        </div>
      )}
    </section>
  )
}
