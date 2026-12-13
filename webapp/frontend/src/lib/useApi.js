import { useCallback, useEffect, useRef, useState } from 'react'

// Load-with-resilience for the home panels: keeps the last good data on screen
// when a refresh fails, exposes the error + reload, and can poll while the
// server says it is still filling in (shouldPoll(data) -> true).
export function useApi(fetcher, deps = [], { shouldPoll, pollMs = 4000, maxPolls = 30 } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: true })
  const polls = useRef(0)
  const timer = useRef(null)
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true }))
    return fetcherRef.current()
      .then((data) => { setState({ data, error: null, loading: false }); return data })
      .catch((err) => { setState((s) => ({ data: s.data, error: err.message, loading: false })); return null })
  }, [])

  useEffect(() => {
    let cancelled = false
    polls.current = 0
    const tick = async () => {
      const data = await load()
      if (cancelled) return
      if (data && shouldPoll?.(data) && polls.current++ < maxPolls) timer.current = setTimeout(tick, pollMs)
    }
    tick()
    return () => { cancelled = true; clearTimeout(timer.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return { ...state, reload: load }
}
