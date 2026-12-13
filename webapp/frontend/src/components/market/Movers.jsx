import { useState } from 'react'
import { Link } from 'react-router-dom'
import { getMarketMovers } from '../../lib/api'
import { useApi } from '../../lib/useApi'
import { compact, formatPct, formatPrice } from '../../lib/format'
import Logo from '../Logo'
import Panel from './Panel'

const TABS = [['gainers', 'Top gainers'], ['losers', 'Top losers'], ['active', 'Most active']]

export default function Movers() {
  const [tab, setTab] = useState('gainers')
  const [hidePenny, setHidePenny] = useState(true)
  const { data, error, loading, reload } = useApi(getMarketMovers, [])
  const watch = new Set(data?.watchlist ?? [])
  // The raw lists are mostly sub-$1 stocks and warrants/units/rights (5-letter tickers ending W/U/R,
  // or containing + / ^) with +/-200% moves on no volume; hide those by default.
  const junk = (t) => (t.length >= 5 && /[WUR]$/.test(t)) || /[+^]/.test(t)
  const all = data?.[tab] ?? []
  const rows = all.filter((r) => !hidePenny || (r.price >= 1 && r.volume >= 100000 && !junk(r.ticker))).slice(0, 10)

  return (
    <Panel id="movers" title="Top gainers & losers" subtitle={data?.last_updated ? `US market · ${data.last_updated}` : 'US market'}
      loading={loading} error={error} hasData={!!data} onRetry={reload} stale={data?.stale}>
      <div className="px-4 pt-3 flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Movers view" className="flex gap-1 border border-hairline rounded-md p-0.5">
          {TABS.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`px-2.5 py-1 rounded text-[12px] font-medium cursor-pointer ${tab === k ? 'bg-panel text-ink' : 'text-ink-muted hover:text-ink-secondary'}`}>{label}</button>
          ))}
        </div>
        <label className="flex items-center gap-1.5 text-[11px] text-ink-secondary cursor-pointer">
          <input type="checkbox" checked={hidePenny} onChange={(e) => setHidePenny(e.target.checked)} className="accent-series-1" />
          Hide penny stocks &amp; warrants
        </label>
      </div>
      {data && (rows.length === 0 ? <p className="px-4 py-6 text-sm text-ink-muted">Nothing left after hiding penny stocks &amp; warrants — untick the filter to see everything.</p> : (
        <ol className="mt-2" data-testid="movers-list">
          {rows.map((r) => {
            const up = r.change_pct >= 0
            return (
              <li key={r.ticker} className="border-t border-hairline first:border-t-0">
                <Link to={`/c/${r.ticker}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-panel/40 transition-colors">
                  <Logo ticker={r.ticker} size={26} />
                  <span className="min-w-0 flex-1">
                    <span className="font-mono text-[13px] font-semibold text-ink">{r.ticker}</span>
                    {watch.has(r.ticker) && <span className="ml-2 text-[10px] rounded bg-series-1/20 text-series-1 px-1.5 py-0.5 font-medium">watchlist</span>}
                    <span className="block text-[11px] text-ink-muted tabular">${formatPrice(r.price)} · vol {compact(r.volume)}</span>
                  </span>
                  <span className={`text-[13px] font-semibold tabular ${up ? 'text-good' : 'text-critical'}`}>
                    <span aria-hidden="true">{up ? '▲' : '▼'} </span>{formatPct(r.change_pct, 1)}
                  </span>
                </Link>
              </li>
            )
          })}
        </ol>
      ))}
    </Panel>
  )
}
