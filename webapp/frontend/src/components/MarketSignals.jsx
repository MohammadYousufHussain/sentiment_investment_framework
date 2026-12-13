import { Link } from 'react-router-dom'
import { daysSince, shortLabel, signedRank, timeAgo } from '../lib/format'
import { VerdictChip } from './brief/Verdict'

// Tickers whose news tone moved most: last 3 days vs the prior 2 weeks.
export function moversOf(companies, max = 10) {
  return companies
    .filter((c) => c.sentiment_delta != null && Math.abs(c.sentiment_delta) >= 0.3)
    .sort((a, b) => Math.abs(b.sentiment_delta) - Math.abs(a.sentiment_delta))
    .slice(0, max)
}

function moveText(c) {
  return c.sentiment_prior_label === c.sentiment_recent_label
    ? `${shortLabel(c.sentiment_recent_label)} (${signedRank(c.sentiment_delta)})`
    : `${shortLabel(c.sentiment_prior_label)} → ${shortLabel(c.sentiment_recent_label)}`
}

function Move({ c }) {
  const up = c.sentiment_delta > 0
  return (
    <span className={up ? 'text-good' : 'text-critical'}>
      <span aria-hidden="true">{up ? '▲' : '▼'} </span>
      {up ? 'improving' : 'weakening'}
    </span>
  )
}

// layout "row": pill chips (watchlist). layout "stack": a vertical rail list.
export function SentimentMovers({ companies, layout = 'row' }) {
  const movers = moversOf(companies)
  if (movers.length === 0) return layout === 'stack'
    ? <p className="text-[12px] text-ink-muted">No big shifts in the last few days.</p>
    : null
  if (layout === 'stack') {
    return (
      <ul className="divide-y divide-hairline" data-testid="movers">
        {movers.map((c) => (
          <li key={c.ticker}>
            <Link to={`/c/${c.ticker}`} className="flex items-center justify-between gap-3 py-2 text-[12px] hover:bg-panel/40 -mx-2 px-2 rounded">
              <span className="font-mono font-semibold text-ink">{c.ticker}</span>
              <span className="text-right">
                <Move c={c} />
                <span className="block text-ink-muted">{moveText(c)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    )
  }
  return (
    <ul className="flex flex-wrap gap-2" data-testid="movers">
      {movers.map((c) => (
        <li key={c.ticker}>
          <Link
            to={`/c/${c.ticker}`}
            className="inline-flex items-center gap-2 rounded-full border border-hairline bg-surface hover:bg-panel px-3 py-1.5 text-[12px] transition-colors"
          >
            <span className="font-mono font-semibold text-ink">{c.ticker}</span>
            <Move c={c} />
            <span className="text-ink-muted">{moveText(c)}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

// Recent verdict flips (last 14 days), newest first.
export function VerdictChanges({ companies }) {
  const changed = companies
    .filter((c) => c.verdict_change && daysSince(c.verdict_change.at) <= 14)
    .sort((a, b) => new Date(b.verdict_change.at) - new Date(a.verdict_change.at))
  if (changed.length === 0) return <p className="text-[12px] text-ink-muted">No verdict changes in the last two weeks.</p>
  return (
    <ul className="divide-y divide-hairline" data-testid="verdict-changes">
      {changed.map((c) => (
        <li key={c.ticker}>
          <Link to={`/c/${c.ticker}`} className="flex items-center justify-between gap-3 py-2 text-[12px] hover:bg-panel/40 -mx-2 px-2 rounded">
            <span className="font-mono font-semibold text-ink">{c.ticker}</span>
            <span className="text-right">
              <span className="text-ink-muted">{c.verdict_change.from} → </span>
              <VerdictChip recommendation={c.verdict_change.to} />
              <span className="block text-ink-muted">{timeAgo(c.verdict_change.at)}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
