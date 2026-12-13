import { daysSince, shortLabel, timeAgo } from '../../lib/format'
// Shared verdict styling for the thesis block, company header and watchlist.
export const VERDICT_TONE = { Bullish: 'good', Neutral: 'accent', Bearish: 'critical' }
export const TONE_TEXT = { good: 'text-good', accent: 'text-series-1', critical: 'text-critical' }
export const TONE_BG = { good: 'bg-good/15', accent: 'bg-series-1/15', critical: 'bg-critical/15' }
export const TONE_BORDER = { good: 'border-good/40', accent: 'border-series-1/40', critical: 'border-critical/40' }
export const TONE_DOT = { good: 'bg-good', accent: 'bg-series-1', critical: 'bg-critical' }

export function VerdictChip({ recommendation, size = 'md' }) {
  if (!recommendation) return null
  const tone = VERDICT_TONE[recommendation] ?? 'accent'
  const sizing = size === 'lg' ? 'px-3 py-1 text-sm' : 'px-2 py-0.5 text-[11px]'
  return (
    <span
      data-testid="verdict-chip"
      className={`inline-flex items-center rounded-md font-semibold ${sizing} ${TONE_BG[tone]} ${TONE_TEXT[tone]}`}
    >
      {recommendation}
    </span>
  )
}

const DIRECTION = {
  up: { glyph: '▲', text: 'improving', cls: 'text-good' },
  down: { glyph: '▼', text: 'weakening', cls: 'text-critical' },
  flat: { glyph: '●', text: 'steady', cls: 'text-ink-muted' },
}

// "▲ improving · Somewhat-Bullish" -- text first, glyph second, so the meaning
// never depends on colour or an icon alone.
export function SentimentDirection({ label, direction }) {
  if (!label && !direction) return <span className="text-[12px] text-ink-muted">Not enough scored news yet</span>
  const d = DIRECTION[direction]
  return (
    <span className="text-[12px] text-ink-secondary">
      {d && (
        <span className={d.cls}>
          <span aria-hidden="true">{d.glyph} </span>
          {d.text}
        </span>
      )}
      {d && label ? ' · ' : ''}
      {shortLabel(label)}
    </span>
  )
}

// "Was Bullish · now Neutral · 2d ago" -- shown only for a recent flip, so it
// stays a signal rather than permanent clutter.
export function VerdictChange({ change, className = '' }) {
  if (!change || daysSince(change.at) > 14) return null
  const down = ['Bullish', 'Neutral', 'Bearish'].indexOf(change.to) > ['Bullish', 'Neutral', 'Bearish'].indexOf(change.from)
  return (
    <span
      data-testid="verdict-change"
      className={`inline-flex items-center gap-1 text-[11px] ${down ? 'text-critical' : 'text-good'} ${className}`}
      title={`Verdict changed from ${change.from} to ${change.to}`}
    >
      <span aria-hidden="true">{down ? '▼' : '▲'}</span>
      was {change.from} · {timeAgo(change.at)}
    </span>
  )
}
