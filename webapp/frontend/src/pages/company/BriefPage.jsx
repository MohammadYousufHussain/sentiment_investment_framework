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
    <main id="main" className="space-y-10" data-testid="brief-page">
      <ThesisBlock brief={brief} onRetry={retry} />
      {brief.status === 'ready' && <CaseColumns cases={brief.cases} />}
      {brief.status === 'ready' && <EvidencePanel brief={brief} ticker={ticker} />}
      <HeadlinesBlock headlines={brief.headlines ?? []} sentiment={brief.sentiment} />
      <DeepDive ticker={ticker} openId={section} />
    </main>
  )
}
