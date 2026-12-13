import { Navigate, Route, Routes, useParams } from 'react-router-dom'
import { AuthProvider, RequireAuth } from './lib/auth'
import Layout from './components/Layout'
import LandingPage from './pages/LandingPage'
import LoginPage from './pages/LoginPage'
import HomePage from './pages/HomePage'
import WatchlistPage from './pages/WatchlistPage'
import FeedPage from './pages/FeedPage'
import ApiTokensPage from './pages/ApiTokensPage'
import CompanyLayout from './pages/company/CompanyLayout'

// Wraps an app page in the auth gate + chrome (top bar). Landing and login
// render outside this, full-bleed.
function AppShell({ children }) {
  return (
    <RequireAuth>
      <Layout>{children}</Layout>
    </RequireAuth>
  )
}

// Old per-tab URLs (/companies/MU/valuation, /companies/MU/thesis, ...) map to
// the single company page; the three analysis tabs keep their own deep link.
const LEGACY_SECTION = { valuation: 'valuation', scoring: 'scoring', comparables: 'comparables' }
function LegacyCompanyRedirect() {
  const { ticker, '*': rest } = useParams()
  const section = LEGACY_SECTION[(rest || '').split('/')[0]]
  return <Navigate to={section ? `/c/${ticker}/${section}` : `/c/${ticker}`} replace />
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/home" element={<AppShell><HomePage /></AppShell>} />
        <Route path="/companies" element={<AppShell><WatchlistPage /></AppShell>} />
        <Route path="/feed" element={<AppShell><FeedPage /></AppShell>} />
        {/* splat: "" = brief only, "valuation" etc. = that deep-dive row open */}
        <Route path="/c/:ticker/*" element={<AppShell><CompanyLayout /></AppShell>} />
        <Route path="/settings/api" element={<AppShell><ApiTokensPage /></AppShell>} />
        <Route path="/companies/:ticker/*" element={<LegacyCompanyRedirect />} />
        <Route path="/search" element={<Navigate to="/companies" replace />} />
        <Route path="/browse" element={<Navigate to="/companies" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  )
}
