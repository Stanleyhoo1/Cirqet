import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'
import './pcb.css'

const NAV_LINKS = [
  { to: '/#top', label: 'Product' },
  { to: '/#how-it-works', label: 'How it works' },
  { to: '/suppliers', label: 'Suppliers' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/about', label: 'About' },
]

/** Sticky top nav for the PCB-theme landing page. Transparent at scroll-top,
 *  gains a backdrop-blur + darkened background past 40px of scroll. */
export default function PcbNav() {
  const { user, loading: authLoading } = useAuth()
  const [scrolled, setScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const closeMenu = () => setMenuOpen(false)

  /* Render nothing on the right while /auth/me is in flight so logged-in
   * users don't see a "Log in" flash before the cookie check resolves. */
  const actions = authLoading ? null : user ? (
    <Link to="/explore" className="pcb-btn pcb-btn--primary" onClick={closeMenu}>
      Open app →
    </Link>
  ) : (
    <>
      <Link to="/redeem" className="pcb-nav-login" onClick={closeMenu}>
        Have a code?
      </Link>
      <Link to="/login" className="pcb-nav-login" onClick={closeMenu}>
        Log in
      </Link>
      <Link to="/signup" className="pcb-btn pcb-btn--primary" onClick={closeMenu}>
        Start building →
      </Link>
    </>
  )

  return (
    <header className={`pcb-nav${scrolled || menuOpen ? ' pcb-nav--scrolled' : ''}`}>
      <div className="pcb-shell pcb-nav-inner">
        <Link to="/" className="pcb-nav-brand" aria-label="CirqetAI home" onClick={closeMenu}>
          <img src="/Circut_Logo.png" alt="" aria-hidden="true" />
          <span>
            cirqet<span className="pcb-brand-ai">AI</span>
          </span>
        </Link>

        <nav className="pcb-nav-links" aria-label="Primary">
          {NAV_LINKS.map((l) => (
            <Link key={l.to} to={l.to} className="pcb-nav-link">
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="pcb-nav-actions">{actions}</div>

        <button
          type="button"
          className="pcb-nav-burger"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          aria-controls="pcb-mobile-menu"
          onClick={() => setMenuOpen((o) => !o)}
        >
          {menuOpen ? (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          ) : (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          )}
        </button>
      </div>

      {menuOpen ? (
        <nav id="pcb-mobile-menu" className="pcb-nav-menu" aria-label="Primary">
          {NAV_LINKS.map((l) => (
            <Link key={l.to} to={l.to} className="pcb-nav-link" onClick={closeMenu}>
              {l.label}
            </Link>
          ))}
          <div className="pcb-nav-menu-actions">{actions}</div>
        </nav>
      ) : null}
    </header>
  )
}
