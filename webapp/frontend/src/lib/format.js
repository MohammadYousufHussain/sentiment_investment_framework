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
