import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import ValuationTab from '../../pages/company/ValuationTab'
import ScoringTab from '../../pages/company/ScoringTab'
import ComparablesTab from '../../pages/company/ComparablesTab'
import SentimentTab from '../../pages/company/SentimentTab'

// Secondary analysis, collapsed by default and mounted only when opened (the
// heavy ones fetch on mount, so nothing here costs anything until you ask).
// The open section lives in the URL (/c/MU/valuation) so it's linkable.
const SECTIONS = [
  { id: 'valuation', title: 'Quantitative valuation', blurb: 'Fundamentals vs. its own history', Component: ValuationTab },
  { id: 'scoring', title: 'Integrated scoring', blurb: 'Value · quality · growth · momentum + sentiment, weighted', Component: ScoringTab },
  { id: 'comparables', title: 'Comparables', blurb: 'Side-by-side with its closest peers', Component: ComparablesTab },
  { id: 'methodology', title: 'Sources & methodology', blurb: 'Where the news came from, coverage, how sentiment was scored', Component: SentimentTab },
]

export default function DeepDive({ ticker, openId }) {
  const navigate = useNavigate()
  const refs = useRef({})

  useEffect(() => {
    if (openId && refs.current[openId]) {
      refs.current[openId].scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [openId])

  return (
    <section aria-labelledby="deeper-heading" data-testid="deep-dive">
      <h2 id="deeper-heading" className="text-[11px] uppercase tracking-wide text-ink-muted mb-3">Go deeper</h2>
      <div className="border border-hairline rounded-lg bg-surface divide-y divide-hairline">
        {SECTIONS.map(({ id, title, blurb, Component }) => {
          const open = openId === id
          return (
            <div key={id} ref={(el) => { refs.current[id] = el }} data-testid={`deep-${id}`} className="scroll-mt-20">
              <h3>
                <button
                  onClick={() => navigate(open ? `/c/${ticker}` : `/c/${ticker}/${id}`, { replace: true })}
                  aria-expanded={open}
                  aria-controls={`deep-panel-${id}`}
                  className="w-full flex items-center justify-between gap-4 px-5 py-4 text-left hover:bg-panel/50 transition-colors cursor-pointer"
                >
                  <span>
                    <span className="block text-[14px] font-medium text-ink">{title}</span>
                    <span className="block text-[12px] text-ink-muted mt-0.5">{blurb}</span>
                  </span>
                  <span aria-hidden="true" className="text-ink-muted text-[12px]">{open ? 'Hide ▴' : 'Open ▾'}</span>
                </button>
              </h3>
              {open && (
                <div id={`deep-panel-${id}`} className="px-5 pb-6 pt-2 border-t border-hairline">
                  <Component />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
