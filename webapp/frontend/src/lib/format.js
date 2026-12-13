// Small date/number helpers shared by the watchlist and brief pages.

export function timeAgo(iso) {
  if (!iso) return null
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return null
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  return `${days}d ago`
}

// "Today" / "Yesterday" / "Mar 4" -- used to group the headline feed by day.
export function dayLabel(iso) {
  if (!iso) return 'Undated'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'Undated'
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diffDays = Math.round((startOf(new Date()) - startOf(d)) / 86400000)
  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: diffDays > 300 ? 'numeric' : undefined })
}

export function signedRank(rank) {
  if (rank == null) return '—'
  return `${rank > 0 ? '+' : ''}${rank.toFixed(1)}`
}

// Display-only: stored labels stay "Somewhat-Bullish"/"Somewhat-Bearish"; the UI says "Mild-…".
export function shortLabel(label) {
  return label ? label.replace(/^Somewhat[- ]/i, 'Mild-') : label
}

export const SOURCE_LABEL = {
  google_news_rss: 'Google News',
  newsapi: 'NewsAPI',
  alpha_vantage: 'Alpha Vantage',
  yahoo_ticker_news: 'Yahoo Finance',
  yahoo_search: 'Yahoo Finance',
  benzinga: 'Benzinga',
}

export function daysSince(iso) {
  const t = new Date(iso).getTime()
  return Number.isNaN(t) ? Infinity : (Date.now() - t) / 86400000
}

export function formatPrice(v) {
  if (v == null) return '—'
  const a = Math.abs(v)
  return a >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 })
    : a >= 1 || a === 0 ? v.toFixed(2) : v.toFixed(4)
}

export function formatPct(v, digits = 2) {
  if (v == null) return '—'
  return `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`
}

// 1_250_000 -> "1.3M", 118919 -> "119K", 42 -> "42"
export function compact(v) {
  if (v == null) return '—'
  const a = Math.abs(v)
  if (a >= 1e9) return `${(v / 1e9).toFixed(1)}B`
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`
  if (a >= 1e3) return `${Math.round(v / 1e3)}K`
  return `${Math.round(v)}`
}

export function shortDate(iso) {
  if (!iso) return '—'
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
