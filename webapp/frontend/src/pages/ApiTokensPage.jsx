import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { createToken, listTokens, revokeToken } from '../lib/api'
import { timeAgo } from '../lib/format'

export default function ApiTokensPage() {
  const [tokens, setTokens] = useState([])
  const [name, setName] = useState('')
  const [fresh, setFresh] = useState(null) // {token, name} -- shown once
  const [error, setError] = useState(null)
  const [copied, setCopied] = useState(false)

  const load = () => listTokens().then((d) => setTokens(d.tokens)).catch((e) => setError(e.message))
  useEffect(() => { load() }, [])

  function create(e) {
    e.preventDefault()
    setError(null); setCopied(false)
    createToken(name.trim())
      .then((d) => { setFresh(d); setName(''); load() })
      .catch((err) => setError(err.message))
  }

  function revoke(id) {
    revokeToken(id).then(load).catch((e) => setError(e.message))
  }

  function copy() {
    navigator.clipboard?.writeText(fresh.token).then(() => setCopied(true))
  }

  const origin = window.location.origin
  const active = tokens.filter((t) => !t.revoked_at)

  return (
    <main id="main" className="max-w-3xl mx-auto px-4 sm:px-6 py-6 lg:py-10">
      <Link to="/companies" className="text-[12px] text-ink-muted hover:text-ink inline-block mb-3">← Watchlist</Link>
      <h1 className="text-2xl font-semibold tracking-tight">API tokens</h1>
      <p className="text-sm text-ink-secondary mt-1 mb-8">
        Read-only tokens let an agent or script fetch your watchlist and each company's brief. They can't change
        anything, refresh data, or manage tokens.
      </p>

      {fresh && (
        <div role="status" className="border border-good/40 rounded-lg bg-surface px-5 py-4 mb-8" data-testid="new-token">
          <p className="text-[13px] font-medium text-ink">Token “{fresh.name}” created — copy it now, it won't be shown again.</p>
          <div className="flex items-center gap-2 mt-3">
            <code className="flex-1 min-w-0 truncate rounded bg-panel px-3 py-2 text-[12px] font-mono text-ink">{fresh.token}</code>
            <button onClick={copy} className="rounded-md border border-hairline px-3 py-2 text-[12px] font-medium text-ink-secondary hover:text-ink hover:bg-panel cursor-pointer">
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}

      <form onSubmit={create} className="flex gap-2 mb-8">
        <label htmlFor="token-name" className="sr-only">Token name</label>
        <input
          id="token-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60}
          placeholder="Name this token (e.g. research agent)"
          className="flex-1 px-4 py-2.5 rounded-lg border border-hairline bg-surface text-ink placeholder:text-ink-muted text-sm focus:outline-none focus:ring-2 focus:ring-series-1/50"
        />
        <button type="submit" disabled={!name.trim()} className="rounded-md bg-series-1 text-white text-[13px] font-medium px-4 py-2.5 hover:brightness-110 disabled:opacity-50 cursor-pointer">
          Create token
        </button>
      </form>
      {error && <p role="alert" className="text-sm text-critical mb-4">{error}</p>}

      <h2 className="text-[11px] uppercase tracking-wide text-ink-muted mb-3">Your tokens</h2>
      {active.length === 0 ? (
        <p className="text-sm text-ink-muted mb-8">No active tokens.</p>
      ) : (
        <ul className="border border-hairline rounded-lg bg-surface divide-y divide-hairline mb-8">
          {active.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="min-w-0">
                <p className="text-[13px] text-ink truncate">{t.name}</p>
                <p className="text-[11px] text-ink-muted font-mono">
                  {t.prefix}… · created {timeAgo(t.created_at)} · {t.last_used_at ? `last used ${timeAgo(t.last_used_at)}` : 'never used'}
                </p>
              </div>
              <button onClick={() => revoke(t.id)} aria-label={`Revoke token ${t.name}`} className="text-[12px] text-critical hover:underline cursor-pointer shrink-0">
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}

      <h2 className="text-[11px] uppercase tracking-wide text-ink-muted mb-3">Using a token</h2>
      <pre className="rounded-lg bg-panel px-4 py-3 text-[12px] font-mono text-ink-secondary overflow-x-auto leading-relaxed">{`# your watchlist
curl -H "Authorization: Bearer <token>" ${origin}/api/companies

# one company: thesis, scenarios, headlines, sentiment — in a single call
curl -H "Authorization: Bearer <token>" ${origin}/api/companies/MU/brief`}</pre>
      <p className="text-[12px] text-ink-muted mt-2">
        The brief's <code className="font-mono">status</code> is <code className="font-mono">ready</code>,{' '}
        <code className="font-mono">generating</code> (poll again in a few seconds), <code className="font-mono">error</code> or{' '}
        <code className="font-mono">none</code>; <code className="font-mono">as_of</code> says when the thesis was written.
      </p>
    </main>
  )
}
