import { useState } from 'react'
import { Link } from 'react-router-dom'
import { getMarketCongress, getMarketInsiders } from '../../lib/api'
import { useApi } from '../../lib/useApi'
import { compact, shortDate, timeAgo } from '../../lib/format'
import Logo from '../Logo'
import Panel from './Panel'

const isBuy = (t) => t === 'BUY' || t === 'PURCHASE'

function TypeChip({ type }) {
  const buy = isBuy(type)
  const sell = type === 'SELL' || type === 'SALE' || type.startsWith('SALE')
  return (
    <span className={`inline-block w-11 text-center text-[10px] font-semibold rounded px-1.5 py-0.5 ${buy ? 'bg-good/15 text-good' : sell ? 'bg-critical/15 text-critical' : 'bg-panel text-ink-secondary'}`}>
      {buy ? 'BUY' : sell ? 'SELL' : type.slice(0, 5)}
    </span>
  )
}

function Pending({ data }) {
  if (!data || !data.pending) return null
  return <p role="status" className="px-4 py-2 text-[11px] text-ink-muted border-b border-hairline">Gathering data for {data.pending} more compan{data.pending === 1 ? 'y' : 'ies'}…</p>
}

function TradeList({ items, filter, render, empty }) {
  const rows = items.filter(filter)
  if (rows.length === 0) return <p className="px-4 py-6 text-sm text-ink-muted">{empty}</p>
  return <ol>{rows.slice(0, 12).map(render)}</ol>
}

function Filter({ value, onChange }) {
  return (
    <div role="group" aria-label="Filter trades" className="flex gap-1 border border-hairline rounded-md p-0.5">
      {[['all', 'All'], ['buy', 'Buys'], ['sell', 'Sells']].map(([k, label]) => (
        <button key={k} onClick={() => onChange(k)} aria-pressed={value === k}
          className={`px-2.5 py-1 rounded text-[12px] font-medium cursor-pointer ${value === k ? 'bg-panel text-ink' : 'text-ink-muted hover:text-ink-secondary'}`}>{label}</button>
      ))}
    </div>
  )
}

const byFilter = (f) => (r) => f === 'all' || (f === 'buy') === isBuy(r.type)

export function InsiderTrades() {
  const [f, setF] = useState('all')
  const { data, error, loading, reload } = useApi(getMarketInsiders, [], { shouldPoll: (d) => d.pending > 0 })
  return (
    <Panel id="insiders" title="Insider transactions" subtitle="Open-market buys & sells by executives and directors at your watchlist companies · last 90 days"
      right={<Filter value={f} onChange={setF} />} loading={loading} error={error} hasData={!!data} onRetry={reload}>
      {data && <>
        <Pending data={data} />
        <TradeList items={data.items} filter={byFilter(f)} empty={data.pending ? 'Collecting insider filings…' : 'No open-market insider trades in the last 90 days.'}
          render={(r, i) => (
            <li key={`${r.ticker}-${r.date}-${r.insider}-${i}`} className="flex items-center gap-3 px-4 py-2.5 border-t border-hairline first:border-t-0">
              <Logo ticker={r.ticker} size={26} />
              <TypeChip type={r.type} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-ink"><Link to={`/c/${r.ticker}`} className="font-mono font-semibold hover:underline">{r.ticker}</Link> · {r.insider}</span>
                <span className="block text-[11px] text-ink-muted truncate">{r.title} · {shortDate(r.date)}</span>
              </span>
              <span className="text-right shrink-0">
                <span className="block text-[13px] font-medium tabular text-ink">${compact(r.value)}</span>
                <span className="block text-[11px] text-ink-muted tabular">{compact(r.shares)} @ ${r.price.toFixed(2)}</span>
              </span>
            </li>
          )} />
      </>}
    </Panel>
  )
}

function amountRange(min, max) {
  if (min == null && max == null) return '—'
  return max != null && max !== min ? `$${compact(min ?? 0)}–$${compact(max)}` : `$${compact(min ?? max)}`
}

const PARTY = { D: 'text-series-1', R: 'text-critical' }

export function CongressTrades() {
  const [f, setF] = useState('all')
  const { data, error, loading, reload } = useApi(getMarketCongress, [], { shouldPoll: (d) => d.pending > 0 })
  return (
    <Panel id="congress" title="Congress trades" subtitle="Stock trades disclosed by US representatives & senators in your watchlist companies · last 4 months"
      right={<Filter value={f} onChange={setF} />} loading={loading} error={error} hasData={!!data} onRetry={reload}>
      {data && <>
        <Pending data={data} />
        <TradeList items={data.items} filter={byFilter(f)} empty={data.pending ? 'Collecting disclosures…' : 'No Congress trades disclosed for these companies recently.'}
          render={(r, i) => (
            <li key={`${r.ticker}-${r.date}-${r.politician}-${i}`} className="flex items-center gap-3 px-4 py-2.5 border-t border-hairline first:border-t-0">
              <Logo ticker={r.ticker} size={26} />
              <TypeChip type={r.type} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-ink"><Link to={`/c/${r.ticker}`} className="font-mono font-semibold hover:underline">{r.ticker}</Link> · {r.politician}</span>
                <span className="block text-[11px] text-ink-muted truncate">
                  <span className={PARTY[r.party] ?? ''}>{r.party}</span>{r.state ? `-${r.state}` : ''} · {r.chamber === 'SENATE' ? 'Senate' : 'House'} · traded {shortDate(r.date)}{r.filed ? ` · filed ${timeAgo(r.filed)}` : ''}
                </span>
              </span>
              <span className="text-[13px] font-medium tabular text-ink shrink-0">{amountRange(r.min, r.max)}</span>
            </li>
          )} />
      </>}
    </Panel>
  )
}
