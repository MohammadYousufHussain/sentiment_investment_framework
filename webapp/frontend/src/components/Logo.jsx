import { useState } from 'react'

// Company logo from Alpha Vantage's logo CDN (predictable URL per symbol);
// falls back to a monogram when a ticker has no logo.
export default function Logo({ ticker, size = 28, className = '' }) {
  const [failed, setFailed] = useState(false)
  const dim = { width: size, height: size }
  if (!ticker || failed) {
    return (
      <span
        aria-hidden="true"
        style={{ ...dim, fontSize: Math.max(9, size * 0.38) }}
        className={`inline-flex shrink-0 items-center justify-center rounded-md bg-panel text-ink-secondary font-semibold ${className}`}
      >
        {(ticker || '?').slice(0, 2)}
      </span>
    )
  }
  return (
    <img
      src={`https://cdn.alphavantage.co/logos/${encodeURIComponent(ticker)}.png`}
      alt=""
      aria-hidden="true"
      loading="lazy"
      referrerPolicy="no-referrer"
      style={dim}
      onError={() => setFailed(true)}
      className={`shrink-0 rounded-md bg-white object-contain p-[3px] ${className}`}
    />
  )
}
