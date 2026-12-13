import { useState } from 'react'
import { getStockPitch } from '../../lib/api'
import { TONE_BORDER, TONE_DOT, VERDICT_TONE, VerdictChange, VerdictChip } from './Verdict'

const STANCES = [
  { key: 'Bullish', label: 'Bull' },
  { key: 'Neutral', label: 'Neutral' },
  { key: 'Bearish', label: 'Bear' },
]

const PHASE_TEXT = {
  queued: 'Starting…',
  scoring: 'Reading and scoring the latest articles…',
  writing: 'Writing the thesis from the scored evidence…',
}

function BulletList({ items, tone }) {
  return (
    <ul className="space-y-2">
      {(items ?? []).map((item, i) => (
        <li key={i} className="flex items-start gap-2 text-[13px] text-ink-secondary leading-relaxed">
          <span className={`mt-2 w-1.5 h-1.5 rounded-full shrink-0 ${TONE_DOT[tone]}`} aria-hidden="true" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  )
}

function Generating({ brief, onRetry }) {
  if (brief.status === 'error') {
    return (
      <div role="alert" className="border border-critical/40 rounded-lg bg-surface px-5 py-4">
        <p className="text-sm text-critical">The thesis couldn't be generated: {brief.error}</p>
        <button
          onClick={onRetry}
          className="mt-3 rounded-md border border-hairline px-3 py-1.5 text-[12px] font-medium text-ink-secondary hover:text-ink hover:bg-panel cursor-pointer"
        >
          Try again
        </button>
      </div>
    )
  }
  if (brief.status === 'none') {
    return (
      <div className="border border-hairline rounded-lg bg-surface px-5 py-4">
        <p className="text-sm text-ink-secondary">
          No thesis yet — fetch news for this company and one is written automatically.
        </p>
      </div>
    )
  }
  return (
    <div className="border border-hairline rounded-lg bg-surface px-5 py-5 flex items-center gap-3">
      <span className="inline-block w-4 h-4 rounded-full border-2 border-ink-muted/30 border-t-series-1 animate-spin shrink-0" aria-hidden="true" />
      <div>
        <p className="text-sm text-ink" role="status" aria-live="polite">
          {PHASE_TEXT[brief.phase] ?? 'Generating the thesis…'}
        </p>
        <p className="text-[12px] text-ink-muted mt-0.5">
          First brief takes about a minute. The headlines below are already live.
        </p>
      </div>
    </div>
  )
}

export default function ThesisBlock({ brief, onRetry }) {
  // A user-chosen stance replaces the stored auto pitch until reset. The
  // stored brief is never overwritten by this -- it's a view, not a regenerate.
  const [override, setOverride] = useState(null) // {stance, pitch}
  const [loadingStance, setLoadingStance] = useState(null)
  const [stanceError, setStanceError] = useState(null)

  if (brief.status !== 'ready') {
    return (
      <section aria-labelledby="thesis-heading" data-testid="thesis-section">
        <h2 id="thesis-heading" className="text-[11px] uppercase tracking-wide text-ink-muted mb-3">Investment thesis</h2>
        <Generating brief={brief} onRetry={onRetry} />
      </section>
    )
  }

  function pick(stance) {
    setStanceError(null)
    setLoadingStance(stance)
    getStockPitch(brief.ticker, stance)
      .then((pitch) => setOverride({ stance, pitch }))
      .catch((err) => setStanceError(err.message))
      .finally(() => setLoadingStance(null))
  }

  const v = override ? override.pitch : brief.verdict
  const tone = VERDICT_TONE[v.recommendation] ?? 'accent'

  return (
    <section aria-labelledby="thesis-heading" data-testid="thesis-section">
      <h2 id="thesis-heading" className="text-[11px] uppercase tracking-wide text-ink-muted mb-3">Investment thesis</h2>

      <div className={`border rounded-lg bg-surface px-5 py-5 ${TONE_BORDER[tone]}`}>
        <div className="flex items-center gap-3 mb-3">
          <VerdictChip recommendation={v.recommendation} size="lg" />
          {!override && <VerdictChange change={v.change} />}
          <span className="text-[11px] text-ink-muted">
            {override ? `Arguing the ${override.stance} case specifically` : 'Where the evidence points'}
          </span>
        </div>
        <p className="text-[17px] leading-relaxed text-ink" data-testid="thesis-statement">{v.thesis_statement}</p>

        {v.pillars?.length > 0 && (
          <ol className="mt-5 space-y-3">
            {v.pillars.map((p, i) => (
              <li key={i} className="flex gap-3">
                <span className="text-[11px] font-mono text-ink-muted mt-0.5 shrink-0">{String(i + 1).padStart(2, '0')}</span>
                <p className="text-[13px] text-ink-secondary leading-relaxed">
                  <span className="font-semibold text-ink">{p.title}.</span> {p.detail}
                </p>
              </li>
            ))}
          </ol>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-6 pt-5 border-t border-hairline">
          <div>
            <h3 className="text-[11px] uppercase tracking-wide text-critical mb-2">Risks to this view</h3>
            <BulletList items={v.key_risks} tone="critical" />
          </div>
          <div>
            <h3 className="text-[11px] uppercase tracking-wide text-series-1 mb-2">Catalysts to watch</h3>
            <BulletList items={v.catalysts_to_watch} tone="accent" />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 mt-6 pt-4 border-t border-hairline">
          <span className="text-[11px] text-ink-muted">Argue the case for:</span>
          <div role="group" aria-label="Argue a specific stance" className="flex gap-1 border border-hairline rounded-md p-0.5">
            {STANCES.map((s) => (
              <button
                key={s.key}
                onClick={() => pick(s.key)}
                disabled={loadingStance !== null}
                aria-pressed={override?.stance === s.key}
                className={`px-3 py-1 rounded text-[12px] font-medium cursor-pointer disabled:opacity-50 ${
                  override?.stance === s.key ? 'bg-panel text-ink' : 'text-ink-muted hover:text-ink-secondary'
                }`}
              >
                {loadingStance === s.key ? 'Writing…' : s.label}
              </button>
            ))}
          </div>
          {override && (
            <button onClick={() => setOverride(null)} className="text-[12px] text-series-1 hover:underline cursor-pointer">
              Back to the evidence-based view
            </button>
          )}
          {stanceError && <span role="alert" className="text-[12px] text-critical">Couldn't write that case: {stanceError}</span>}
        </div>
      </div>
      <p className="text-[11px] text-ink-muted mt-2">
        Written only from the scored news and valuation data on this page. Not investment advice.
      </p>
    </section>
  )
}
