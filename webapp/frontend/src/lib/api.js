// Shared fetch wrapper. On a 401 from any data endpoint it broadcasts
// 'auth:unauthorized' so AuthProvider (lib/auth.jsx) can drop the session and
// the router can bounce to /login -- individual pages don't handle auth.
async function request(name, path, options = undefined) {
  const res = await fetch(path, options)
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    window.dispatchEvent(new Event('auth:unauthorized'))
  }
  if (!res.ok) {
    // Surface the server's own reason ("Alpha Vantage daily limit reached…")
    // instead of a bare status code.
    let reason = null
    try { reason = (await res.json())?.error } catch { /* not JSON */ }
    throw new Error(typeof reason === 'string' && reason ? reason : `${name} failed: ${res.status}`)
  }
  return res.json()
}

function post(name, path, body) {
  return request(name, path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// -- Auth -------------------------------------------------------------------

export async function getCurrentUser() {
  const res = await fetch('/api/auth/me')
  if (res.status === 401) return null
  if (!res.ok) throw new Error(`getCurrentUser failed: ${res.status}`)
  return (await res.json()).user
}

export async function authSignup({ name, email, password }) {
  const res = await fetch('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Signup failed: ${res.status}`)
  return data.user
}

export async function authLogin({ email, password }) {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Login failed: ${res.status}`)
  return data.user
}

export async function authLogout() {
  await fetch('/api/auth/logout', { method: 'POST' })
}

// -- Data endpoints ---------------------------------------------------------

export function searchCompanies(query) {
  const qs = new URLSearchParams({ q: query })
  return request('searchCompanies', `/api/company-search?${qs.toString()}`)
}

export function triggerStageB(tickers) {
  return post('triggerStageB', '/api/stage-b/trigger', { tickers })
}

export function getStageBStatus() {
  return request('getStageBStatus', '/api/stage-b/status')
}

export function hideTicker(ticker) {
  return post('hideTicker', `/api/watchlist/${encodeURIComponent(ticker)}/hide`, {})
}

export function getMarketIndices() { return request('getMarketIndices', '/api/market/indices') }
export function getMarketNews(topic) {
  return request('getMarketNews', `/api/market/news${topic ? `?topic=${encodeURIComponent(topic)}` : ''}`)
}
export function getMarketMovers() { return request('getMarketMovers', '/api/market/movers') }
export function getMarketInsiders() { return request('getMarketInsiders', '/api/market/insiders') }
export function getMarketCongress() { return request('getMarketCongress', '/api/market/congress') }

export function getFeed(limit = 100) {
  return request('getFeed', `/api/feed?limit=${limit}`)
}

export function getNewsTicker() {
  return request('getNewsTicker', '/api/news-ticker')
}

export function getCompanies() {
  return request('getCompanies', '/api/companies')
}

export function getCompanyDetail(ticker) {
  return request('getCompanyDetail', `/api/companies/${encodeURIComponent(ticker)}`)
}

export function getCompanySentiment(ticker) {
  return request('getCompanySentiment', `/api/companies/${encodeURIComponent(ticker)}/sentiment`)
}

/**
 * Opens the per-ticker sentiment-scoring SSE stream. onEvent receives either
 * {type: 'progress', phase, processed, total} or {type: 'complete', ...same
 * shape as getCompanySentiment}. Returns the EventSource so the caller can
 * close it.
 */
export function streamCompanySentiment(ticker, { onEvent, onError } = {}) {
  const source = new EventSource(`/api/companies/${encodeURIComponent(ticker)}/sentiment-stream`)
  source.onmessage = (event) => {
    try {
      onEvent?.(JSON.parse(event.data))
    } catch (err) {
      onError?.(err)
    }
  }
  source.onerror = (err) => onError?.(err)
  return source
}

export function getCompanyValuation(ticker, period = 'annual') {
  const qs = new URLSearchParams({ period })
  return request('getCompanyValuation', `/api/companies/${encodeURIComponent(ticker)}/valuation?${qs.toString()}`)
}

export function getCompanyQisFactors(ticker) {
  return request('getCompanyQisFactors', `/api/companies/${encodeURIComponent(ticker)}/qis-factors`)
}

export function getCompanyHistoricalFactors(ticker) {
  return request('getCompanyHistoricalFactors', `/api/companies/${encodeURIComponent(ticker)}/historical-factors`)
}

export function getCompanySignals(ticker) {
  return request('getCompanySignals', `/api/companies/${encodeURIComponent(ticker)}/signals`)
}

export function getCompanyPeers(ticker, { refresh = false } = {}) {
  const qs = refresh ? '?refresh=true' : ''
  return request('getCompanyPeers', `/api/companies/${encodeURIComponent(ticker)}/peers${qs}`)
}

export function getComparablesRationale(ticker, peers) {
  return post('getComparablesRationale', `/api/companies/${encodeURIComponent(ticker)}/comparables-rationale`, { peers })
}

export function getInvestmentThesis(ticker, { refresh = false } = {}) {
  const qs = refresh ? '?refresh=true' : ''
  return request('getInvestmentThesis', `/api/companies/${encodeURIComponent(ticker)}/investment-thesis${qs}`)
}

export function getStockPitch(ticker, stance, { refresh = false } = {}) {
  const params = new URLSearchParams()
  if (stance) params.set('stance', stance)
  if (refresh) params.set('refresh', 'true')
  const qs = params.toString() ? `?${params.toString()}` : ''
  return request('getStockPitch', `/api/companies/${encodeURIComponent(ticker)}/stock-pitch${qs}`)
}

// -- Company brief (persisted thesis + live headlines, one call) -------------

export function getBrief(ticker) {
  return request('getBrief', `/api/companies/${encodeURIComponent(ticker)}/brief`)
}

export function refreshBrief(ticker) {
  return post('refreshBrief', `/api/companies/${encodeURIComponent(ticker)}/brief/refresh`, {})
}

// -- API tokens (read-only, for agents/scripts) -------------------------------

export function listTokens() {
  return request('listTokens', '/api/tokens')
}

export function createToken(name) {
  return post('createToken', '/api/tokens', { name })
}

export function revokeToken(id) {
  return request('revokeToken', `/api/tokens/${id}`, { method: 'DELETE' })
}
