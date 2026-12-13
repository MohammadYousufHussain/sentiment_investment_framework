import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useCompany } from './CompanyContext'
import SentimentEvidenceBlocks from '../../components/SentimentEvidenceBlocks'
import ThesisBlock from '../../components/brief/ThesisBlock'
import CaseColumns from '../../components/brief/CaseColumns'
import HeadlinesBlock from '../../components/brief/HeadlinesBlock'
import DeepDive from '../../components/brief/DeepDive'

// Receipts for the thesis: the news-by-time-horizon evidence the LLM was given.
// Collapsed -- it's audit material, not the headline.
function EvidencePanel({ brief, ticker }) {
  const [open, setOpen] = useState(false)
  if (!brief.sentiment_evidence) return null
  return (
    <section aria-labelledby="evidence-heading" data-testid="evidence-section">
      <h2 id="evidence-heading">
        <button
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="evidence-panel"
          className="text-[11px] uppercase tracking-wide text-ink-muted hover:text-ink-secondary cursor-pointer"
        >
          {open ? '▾' : '▸'} What the thesis was based on
        </button>
      </h2>
      {open && (
        <div id="evidence-panel" className="mt-3">
          <SentimentEvidenceBlocks sentiment={brief.sentiment_evidence} ticker={ticker} heading="News by time horizon" />
        </div>
      )}
    </section>
  )
}

// The whole company in one scroll: verdict → scenarios → headlines → deeper
// analysis. `section` (from the URL splat) opens one deep-dive row, so
// /c/MU/valuation is a shareable link to that row, not a separate page.
export default function BriefPage() {
  const { ticker, brief, retry } = useCompany()
  const section = useParams()['*'] || null

  if (!brief) return null

  return (
    <main id="main" data-testid="brief-page">
      {/* The sticky headlines rail lives in its own grid so it can't slide down over the deep-dive rows. */}
      <div className="grid xl:grid-cols-[minmax(0,1fr)_minmax(380px,460px)] gap-x-10 gap-y-10 items-start">
        <div className="space-y-10 min-w-0">
          <ThesisBlock brief={brief} onRetry={retry} />
          {brief.status === 'ready' && <CaseColumns cases={brief.cases} />}
          {brief.status === 'ready' && <EvidencePanel brief={brief} ticker={ticker} />}
        </div>
        <aside
          aria-label="Headlines"
          className="min-w-0 xl:sticky xl:top-[4.5rem] xl:max-h-[calc(100vh-5.5rem)] xl:overflow-y-auto xl:pr-2"
        >
          <HeadlinesBlock headlines={brief.headlines ?? []} sentiment={brief.sentiment} />
        </aside>
      </div>
      <div className="mt-10 min-w-0">
        <DeepDive ticker={ticker} openId={section} />
      </div>
    </main>
  )
}
