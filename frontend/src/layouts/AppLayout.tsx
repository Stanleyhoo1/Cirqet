import { useEffect, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import Sidebar from './Sidebar'
import CommandPalette from '../components/CommandPalette'
import TierExpiryBanner from '../components/TierExpiryBanner'
import { titleForPath } from './navigation'
import { useDocumentMeta } from '../lib/useDocumentMeta'

/** Slot the unauth'd `/redeem` page parks a typed code in before bouncing
 *  through /signup or OAuth. Mirrors the constant in Redeem.tsx. */
const PENDING_REDEEM_CODE_KEY = 'pending_redeem_code'

const COLLAPSE_KEY = 'cirqet_sidebar_collapsed'

function readInitialCollapsed(): boolean {
  const stored = localStorage.getItem(COLLAPSE_KEY)
  if (stored === 'true') return true
  if (stored === 'false') return false
  // Matches the app.css narrow-viewport breakpoint (720px canonical set).
  return typeof window !== 'undefined' && window.innerWidth < 720
}

export default function AppLayout() {
  const [collapsed, setCollapsed] = useState<boolean>(readInitialCollapsed)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()

  // Pending-redeem hand-off. The /redeem page stashes a typed code in
  // sessionStorage before bouncing an unauth'd user through /signup OR
  // OAuth. The signup path lands the user back at /redeem directly via
  // its `redirect=` URL param, but OAuth is a full-page redirect with
  // no param plumbing — it lands the user at OAUTH_SUCCESS_REDIRECT
  // (historically /app/search, now redirected to /explore), bypassing
  // /redeem entirely.
  // Catching the stash here in AppLayout fixes both flows at once: if
  // we land in the authenticated app while a code is parked, route
  // straight to /redeem so its autorun fires and applies it.
  useEffect(() => {
    let pending: string | null = null
    try {
      pending = sessionStorage.getItem(PENDING_REDEEM_CODE_KEY)
    } catch {
      /* ignore */
    }
    if (!pending) return
    // Don't re-route if we're already on /redeem — Redeem handles its
    // own stash drain. (AppLayout doesn't actually wrap /redeem since
    // /redeem is a public route, but guard anyway against future changes.)
    if (location.pathname === '/redeem') return
    navigate('/redeem', { replace: true })
    // We intentionally only run this on mount (and on path change) — a
    // stash that gets re-set later in the session is the user's manual
    // re-attempt, which the form handler already routes correctly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useDocumentMeta(titleForPath(location.pathname))

  useEffect(() => {
    localStorage.setItem(COLLAPSE_KEY, String(collapsed))
  }, [collapsed])

  // Cmd+K / Ctrl+K opens the palette globally inside the authenticated app
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen(true)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  return (
    <div className="app-shell">
      <Sidebar collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} />

      <div className="app-main-region">
        <TierExpiryBanner />
        <main className="app-content">
          <div key={location.pathname} className="route-fade">
            <Outlet />
          </div>
        </main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  )
}
