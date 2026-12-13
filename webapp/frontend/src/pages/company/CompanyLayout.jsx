import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CompanyContext } from './CompanyContext'
import BriefPage from './BriefPage'
import { getBrief, getCompanyDetail, getStageBStatus, refreshBrief, triggerStageB } from '../../lib/api'
import { timeAgo } from '../../lib/format'
import Logo from '../../components/Logo'
import { VerdictChip } from '../../components/brief/Verdict'

const POLL_MS = 3000

export default function CompanyLayout() {
  const { ticker } = useParams()
  const [brief, setBrief] = useState(null)
  const [detail, setDetail] = useState(null)
  const [job, setJob] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [actionError, setActionError] = useState(null)
  const timerRef = useRef(null)
  const prevJobStatus = useRef(null)

  const load = useCallback(() => {
    return Promise.all([getBrief(ticker), getStageBStatus()])
      .then(([b, jobs]) => {
        setBrief(b)
        setJob(jobs[ticker] ?? null)
        setError(null)
        return { b, j: jobs[ticker] ?? null }
      })
      .catch((err) => { setError(err.message); return null })
      .finally(() => setLoading(false))
  }, [ticker])

  // The raw article list is big (it carries scraped text); only the deep
  // sections need it, so it loads in the background and after each fetch.
  const loadDetail = useCallback(() => {
    getCompanyDetail(ticker).then(setDetail).catch(() => {})
  }, [ticker])

  // Poll only while something is actually in flight.
  useEffect(() => {
    setBrief(null); setDetail(null); setJob(null); setLoading(true); setError(null)
    prevJobStatus.current = null
    let cancelled = false

    const tick = async () => {
      const res = await load()
      if (cancelled) return
      const busy = res && (res.b.status === 'generating' || res.b.refreshing || res.j?.status === 'running')
      if (prevJobStatus.current === 'running' && res?.j?.status !== 'running') loadDetail()
      prevJobStatus.current = res?.j?.status ?? null
      timerRef.current = setTimeout(tick, busy ? POLL_MS : 20000)
    }
    tick()
    loadDetail()
    return () => { cancelled = true; clearTimeout(timerRef.current) }
  }, [ticker, load, loadDetail])

  const running = job?.status === 'running'
  const working = running || brief?.status === 'generating' || brief?.refreshing

  function fetchNews() {
    setActionError(null)
    triggerStageB([{ ticker, company_name: brief?.company_name ?? ticker }])
      .then(load)
      .catch((err) => setActionError(err.message))
  }

  function regenerate() {
    setActionError(null)
    refreshBrief(ticker).then(load).catch((err) => setActionError(err.message))
  }

  if (loading && !brief) {
    return <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 text-sm text-ink-muted" role="status">Loading…</div>
  }
  if (error && !brief) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
        <p role="alert" className="text-sm text-critical">Couldn't load {ticker}: {error}</p>
        <Link to="/companies" className="text-[12px] text-series-1 hover:underline mt-2 inline-block">← Watchlist</Link>
      </div>
    )
  }

  const asOf = timeAgo(brief?.as_of)

  return (
    <div className="max-w-4xl xl:max-w-[1500px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10">
      <header className="mb-8">
        <Link to="/companies" className="text-[12px] text-ink-muted hover:text-ink inline-block mb-3">← Watchlist</Link>
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Logo ticker={ticker} size={34} />
              <h1 className="text-2xl font-semibold tracking-tight font-mono" data-testid="company-ticker">{ticker}</h1>
              <span className="text-lg text-ink-secondary" data-testid="company-name">{brief?.company_name}</span>
              <VerdictChip recommendation={brief?.verdict?.recommendation} />
            </div>
            <p className="text-[12px] text-ink-muted mt-1.5" data-testid="brief-as-of">
              {asOf ? `Brief updated ${asOf}` : 'No brief yet'}
              {brief?.stale && ' · may be out of date'}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <button
              onClick={fetchNews}
              disabled={working}
              data-testid="fetch-news"
              className="rounded-md border border-hairline px-3.5 py-2 text-[12px] font-medium text-ink-secondary hover:text-ink hover:bg-panel disabled:opacity-60 disabled:cursor-default transition-colors cursor-pointer"
            >
              {running
                ? `Fetching news… (${Object.keys(job.sources ?? {}).length} sources done)`
                : brief?.status === 'generating' || brief?.refreshing
                  ? 'Writing the brief…'
                  : '↻ Fetch latest news'}
            </button>
            {brief?.status === 'ready' && !working && (
              <button onClick={regenerate} data-testid="regenerate-brief" className="text-[11px] text-ink-muted hover:text-ink-secondary cursor-pointer">
                Rewrite the thesis from current news
              </button>
            )}
            {actionError && <p role="alert" className="text-[11px] text-critical">{actionError}</p>}
          </div>
        </div>
      </header>

      <CompanyContext.Provider value={{ ticker, brief, detail, job, refresh: load, retry: regenerate }}>
        <BriefPage />
      </CompanyContext.Provider>
    </div>
  )
}
