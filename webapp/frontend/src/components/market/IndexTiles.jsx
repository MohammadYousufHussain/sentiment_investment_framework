import { formatPct, formatPrice } from '../../lib/format'

function Sparkline({ values, up }) {
  if (!values || values.length < 2) return <div className="h-8" />
  const w = 120, h = 32, pad = 2
  const min = Math.min(...values), max = Math.max(...values)
  const span = max - min || 1
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${pad + (1 - (v - min) / span) * (h - pad * 2)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-8" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={pts} fill="none" strokeWidth="1.6" vectorEffect="non-scaling-stroke"
        className={up ? 'stroke-good' : 'stroke-critical'} />
    </svg>
  )
}

export default function IndexTiles({ indices }) {
  return (
    <ul className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="index-tiles">
      {indices.map((i) => {
        const up = i.change >= 0
        // VIX rising is "bad" for markets; colour by direction anyway, label stays neutral.
        return (
          <li key={i.symbol} className="border border-hairline rounded-lg bg-surface px-4 py-3">
            <p className="text-[12px] text-ink-secondary">{i.name}{i.proxy && <span className="text-ink-muted"> · via {i.proxy}</span>}</p>
            <p className="text-[22px] font-semibold tracking-tight tabular mt-0.5">{formatPrice(i.price)}</p>
            <p className={`text-[12px] font-medium tabular ${up ? 'text-good' : 'text-critical'}`}>
              <span aria-hidden="true">{up ? '▲' : '▼'} </span>
              {i.change > 0 ? '+' : ''}{i.change.toFixed(2)} ({formatPct(i.change_pct)})
            </p>
            <div className="mt-2"><Sparkline values={i.spark} up={up} /></div>
          </li>
        )
      })}
    </ul>
  )
}
