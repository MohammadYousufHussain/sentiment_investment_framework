import { useMemo } from 'react'
import { getCompanies, getMarketIndices } from '../lib/api'
import { useApi } from '../lib/useApi'
import { timeAgo } from '../lib/format'
import IndexTiles from '../components/market/IndexTiles'
import MarketNews from '../components/market/MarketNews'
import Movers from '../components/market/Movers'
import { CongressTrades, InsiderTrades } from '../components/market/Trades'
import Panel from '../components/market/Panel'

export default function HomePage() {
  const idx = useApi(getMarketIndices, [])
  const companies = useApi(getCompanies, [])
  const tracked = useMemo(() => new Set((companies.data?.companies ?? []).map((c) => c.ticker)), [companies.data])
  const asOf = idx.data?.as_of ? timeAgo(new Date(idx.data.as_of * 1000).toISOString()) : null

  return (
    <main id="main" className="max-w-6xl xl:max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10 space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Market overview</h1>
        <p className="text-sm text-ink-secondary mt-1">
          Where the market stands, what the news is saying, and who's trading your stocks.
          {asOf && <span className="text-ink-muted"> Index levels updated {asOf}.</span>}
        </p>
      </header>

      {idx.error && !idx.data ? (
        <Panel id="indices" title="Indices" error={idx.error} hasData={false} onRetry={idx.reload} loading={false} />
      ) : idx.loading && !idx.data ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" role="status" aria-label="Loading indices">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-[132px] rounded-lg border border-hairline bg-surface animate-pulse" />)}
        </div>
      ) : (
        <>
          {idx.error && <p role="alert" className="text-[12px] text-critical">Couldn't refresh index levels. <button onClick={idx.reload} className="text-series-1 hover:underline cursor-pointer">Retry</button></p>}
          {idx.data?.stale && <p className="text-[11px] text-warning">Showing saved index levels — the live source didn't respond.</p>}
          <IndexTiles indices={idx.data.indices} />
        </>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_400px] gap-6 items-start">
        <MarketNews tracked={tracked} />
        <Movers />
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-2 gap-6 items-start">
        <InsiderTrades />
        <CongressTrades />
      </div>

      <p className="text-[11px] text-ink-muted">
        News sentiment, gainers & losers, insider and Congress data: Alpha Vantage. Index levels: Yahoo Finance (may be delayed).
        Company logos: Alpha Vantage. Not investment advice.
      </p>
    </main>
  )
}
