// Shared frame for the home page sections: title, optional subtitle/right
// slot, and a resilient body -- skeleton while loading, error + Retry (while
// still showing any previously loaded data).
export default function Panel({ id, title, subtitle, right, loading, error, hasData, onRetry, stale, children, className = '' }) {
  return (
    <section aria-labelledby={`${id}-h`} className={`min-w-0 border border-hairline rounded-lg bg-surface ${className}`} data-testid={`panel-${id}`}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 pt-4 pb-3 border-b border-hairline">
        <div className="min-w-0">
          <h2 id={`${id}-h`} className="text-[13px] font-semibold text-ink">{title}</h2>
          {subtitle && <p className="text-[11px] text-ink-muted mt-0.5">{subtitle}</p>}
        </div>
        {right}
      </header>
      {error && (
        <div role="alert" className="px-4 py-2.5 flex flex-wrap items-center gap-x-3 text-[12px] border-b border-hairline bg-critical/5">
          <span className="text-critical">{hasData ? 'Couldn\'t refresh — showing the last data.' : `Couldn't load this: ${error}`}</span>
          <button onClick={onRetry} className="font-medium text-series-1 hover:underline cursor-pointer">Retry</button>
        </div>
      )}
      {stale && !error && <p className="px-4 pt-2 text-[11px] text-warning">Showing saved data — the live source didn't respond.</p>}
      {loading && !hasData ? (
        <div className="p-4 space-y-3" role="status" aria-label={`Loading ${title}`}>
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-4 rounded bg-panel animate-pulse" style={{ width: `${90 - i * 12}%` }} />)}
        </div>
      ) : children}
    </section>
  )
}
