import { useEffect, useRef, useState } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { getNewsTicker } from '../lib/api'
import { timeAgo } from '../lib/format'
import { useAuth } from '../lib/auth'

function Wordmark() {
  return (
    <Link to="/home" className="flex items-center gap-2" aria-label="Sentix — market overview">
      <div className="w-2 h-2 rounded-full bg-series-1 shadow-[0_0_8px_var(--color-series-1)]" />
      <span className="font-semibold tracking-tight text-[15px]">Sentix</span>
    </Link>
  )
}

function MainNav() {
  const cls = ({ isActive }) =>
    `px-2 sm:px-2.5 py-1.5 rounded-md text-[13px] font-medium transition-colors ${isActive ? 'text-ink bg-panel' : 'text-ink-secondary hover:text-ink hover:bg-panel/60'}`
  return (
    <nav aria-label="Main" className="flex items-center gap-1 ml-3 sm:ml-5">
      <NavLink to="/home" className={cls}>Overview</NavLink>
      <NavLink to="/companies" className={cls}>Watchlist</NavLink>
      <NavLink to="/feed" className={cls}>Today</NavLink>
    </nav>
  )
}

function UserMenu() {
  const { user, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const menuRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const onClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [open])

  if (!user) return null

  return (
    <div className="relative ml-auto" ref={menuRef}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-panel transition-colors"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span className="w-6 h-6 rounded-full bg-series-1/20 border border-series-1/40 text-series-1 text-[11px] font-semibold flex items-center justify-center uppercase">
          {user.name?.[0] ?? user.email[0]}
        </span>
        <span className="hidden sm:block text-[13px] font-medium text-ink-secondary max-w-[140px] truncate">
          {user.name}
        </span>
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1.5 w-56 rounded-lg border border-hairline bg-surface shadow-xl z-50 py-1.5">
          <div className="px-3.5 py-2 border-b border-hairline">
            <p className="text-[13px] font-medium text-ink truncate">{user.name}</p>
            <p className="text-[11px] text-ink-muted truncate">{user.email}</p>
          </div>
          <Link
            to="/settings/api"
            onClick={() => setOpen(false)}
            className="block px-3.5 py-2 text-[13px] text-ink-secondary hover:text-ink hover:bg-panel transition-colors"
          >
            API tokens
          </Link>
          <button
            onClick={logout}
            className="w-full text-left px-3.5 py-2 text-[13px] text-ink-secondary hover:text-ink hover:bg-panel transition-colors"
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  )
}

function NewsTape() {
  const [items, setItems] = useState([])

  useEffect(() => {
    let cancelled = false
    const load = () => getNewsTicker().then((d) => !cancelled && setItems(d.items ?? [])).catch(() => {})
    load()
    const id = setInterval(load, 5 * 60 * 1000)
    return () => { cancelled = true; clearInterval(id) }
  }, [])

  if (items.length === 0) return <div className="hidden sm:block flex-1" />

  const row = (hiddenCopy) => (
    <ul className="flex shrink-0 items-center" aria-hidden={hiddenCopy || undefined}>
      {items.map((it, i) => (
        <li key={i} className="shrink-0">
          <Link
            to={`/c/${it.ticker}`}
            tabIndex={hiddenCopy ? -1 : undefined}
            className="flex items-center gap-2 px-5 text-[12px] hover:text-ink transition-colors"
          >
            <span className="font-mono font-semibold text-series-1">{it.ticker}</span>
            <span className="text-ink-secondary whitespace-nowrap">{it.title}</span>
            <span className="text-ink-muted whitespace-nowrap">{timeAgo(it.published_at)}</span>
          </Link>
        </li>
      ))}
    </ul>
  )

  return (
    <nav aria-label="Latest headlines" data-testid="news-tape" className="news-tape order-last basis-full sm:order-none sm:basis-0 sm:flex-1 min-w-0 sm:mx-6 -mx-4 w-[calc(100%+2rem)] sm:w-auto border-t border-hairline sm:border-t-0 py-1.5 sm:py-0 overflow-hidden">
      <div className="news-tape-track flex w-max" style={{ '--tape-duration': `${Math.max(60, items.length * 6)}s` }}>
        {row(false)}
        {row(true)}
      </div>
    </nav>
  )
}

export default function Layout({ children }) {
  return (
    <div className="min-h-screen flex flex-col bg-page-glow text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded focus:bg-surface focus:px-3 focus:py-2 focus:text-sm"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 shrink-0 border-b border-hairline bg-page/90 backdrop-blur flex flex-wrap items-center px-4 pt-2 sm:pt-0 sm:px-6 min-h-14">
        <Wordmark />
        <MainNav />
        <NewsTape />
        <UserMenu />
      </header>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  )
}
