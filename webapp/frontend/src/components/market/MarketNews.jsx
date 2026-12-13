import { useState } from 'react'
import { Link } from 'react-router-dom'
import { getMarketNews } from '../../lib/api'
import { useApi } from '../../lib/useApi'
import { shortLabel, timeAgo } from '../../lib/format'
import { SentimentBadge } from '../Badge'
import Panel from './Panel'

const TOPICS = [
  [null, 'All'], ['technology', 'Technology'], ['earnings', 'Earnings'], ['financial_markets', 'Markets'],
  ['economy_macro', 'Economy'], ['economy_monetary', 'Fed & rates'], ['ipo', 'IPOs'], ['mergers_and_acquisitions', 'M&A'],
]
const ORDER = ['Bullish', 'Somewhat-Bullish', 'Neutral', 'Somewhat-Bearish', 'Bearish']
const COLOR = {
  Bullish: 'bg-good', 'Somewhat-Bullish': 'bg-good/55', Neutral: 'bg-ink-muted/50',
  'Somewhat-Bearish': 'bg-critical/55', Bearish: 'bg-critical',
}

function moodLabel(score) {
  if (score == null) return null
  if (score >= 0.35) return 'Bullish'
  if (score >= 0.15) return 'Somewhat-Bullish'
  if (score > -0.15) return 'Neutral'
  if (score > -0.35) return 'Somewhat-Bearish'
  return 'Bearish'
}

function Mood({ mood }) {
  if (!mood || !mood.n) return null
  const label = moodLabel(mood.avg_score)
  return (
    <div className="px-4 py-3 border-b border-hairline" data-testid="news-mood">
      <p className="text-[12px] text-ink-secondary">
        Market mood across the latest {mood.n} stories:{' '}
        <span className="font-semibold text-ink">{shortLabel(label)}</span>
        {mood.avg_score != null && <span className="text-ink-muted"> ({mood.avg_score > 0 ? '+' : ''}{mood.avg_score.toFixed(2)})</span>}
      </p>
      <div className="flex h-2 rounded overflow-hidden mt-2 gap-px" role="img"
        aria-label={ORDER.map((l) => `${mood.counts[l] ?? 0} ${shortLabel(l)}`).join(', ')}>
        {ORDER.map((l) => mood.counts[l] ? <div key={l} className={COLOR[l]} style={{ flex: mood.counts[l] }} title={`${shortLabel(l)}: ${mood.counts[l]}`} /> : null)}
      </div>
    </div>
  )
}

function Item({ a, tracked }) {
  const [imgOk, setImgOk] = useState(Boolean(a.image))
  return (
    <li className="flex gap-3 px-4 py-3 border-t border-hairline first:border-t-0 hover:bg-panel/40 transition-colors" data-testid="news-item">
      {imgOk && (
        <img src={a.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImgOk(false)}
          className="hidden sm:block w-20 h-14 rounded object-cover shrink-0 bg-panel" />
      )}
      <div className="min-w-0 flex-1">
        <a href={a.url} target="_blank" rel="noopener noreferrer" className="block text-[14px] leading-snug text-ink hover:underline">{a.title}</a>
        <p className="text-[11px] text-ink-muted mt-1">{a.source}{a.published_at && <> · <time dateTime={a.published_at}>{timeAgo(a.published_at)}</time></>}</p>
        {a.tickers.length > 0 && (
          <p className="mt-1.5 flex flex-wrap gap-1">
            {a.tickers.map((t) => (
              <Link key={t.ticker} to={`/c/${t.ticker}`}
                title={`${t.ticker}: ${shortLabel(t.label) ?? 'no label'}`}
                className={`font-mono text-[10px] font-semibold rounded px-1.5 py-0.5 ${tracked.has(t.ticker) ? 'bg-series-1/20 text-series-1' : 'bg-panel text-ink-secondary'} hover:underline`}>
                {t.ticker}
              </Link>
            ))}
          </p>
        )}
      </div>
      <span className="shrink-0 pt-0.5"><SentimentBadge label={a.label} /></span>
    </li>
  )
}

export default function MarketNews({ tracked }) {
  const [topic, setTopic] = useState(null)
  const [shown, setShown] = useState(10)
  const { data, error, loading, reload } = useApi(() => getMarketNews(topic), [topic])
  return (
    <Panel id="news" title="News & sentiment" subtitle="Alpha Intelligence — each story scored for market sentiment"
      loading={loading} error={error} hasData={!!data} onRetry={reload} stale={data?.stale}>
      <div className="px-4 pt-3 flex flex-wrap gap-1.5" role="group" aria-label="News topic">
        {TOPICS.map(([k, label]) => (
          <button key={label} onClick={() => { setTopic(k); setShown(10) }} aria-pressed={topic === k}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer transition-colors ${topic === k ? 'border-series-1/60 bg-series-1/15 text-series-1' : 'border-hairline text-ink-secondary hover:text-ink hover:bg-panel'}`}>
            {label}
          </button>
        ))}
      </div>
      {data && <>
        <div className="mt-3"><Mood mood={data.mood} /></div>
        {/* On wide screens the list scrolls inside the card so the gainers rail beside it isn't dwarfed. */}
        <div className="xl:max-h-[560px] xl:overflow-y-auto">
          {data.items.length === 0 ? <p className="px-4 py-6 text-sm text-ink-muted">No stories for this topic right now.</p> : (
            <ol>{data.items.slice(0, shown).map((a) => <Item key={a.url} a={a} tracked={tracked} />)}</ol>
          )}
          {data.items.length > shown && (
            <div className="p-3 border-t border-hairline">
              <button onClick={() => setShown((n) => n + 10)} className="rounded-md border border-hairline px-3.5 py-2 text-[12px] font-medium text-ink-secondary hover:text-ink hover:bg-panel cursor-pointer">Show more</button>
            </div>
          )}
        </div>
      </>}
    </Panel>
  )
}
