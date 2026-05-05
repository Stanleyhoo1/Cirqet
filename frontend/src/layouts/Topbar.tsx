import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useCart } from '../cart/CartContext'
import { titleForPath } from './navigation'
import { CartIcon } from './icons'

function initialsFor(user: { name?: string | null; email: string }): string {
  if (user.name) {
    const parts = user.name.trim().split(/\s+/).slice(0, 2)
    return parts.map((p) => p[0]?.toUpperCase() ?? '').join('') || '?'
  }
  return user.email.slice(0, 2).toUpperCase()
}

export interface TopbarProps {
  onOpenPalette?: () => void
}

export default function Topbar({ onOpenPalette }: TopbarProps) {
  const { user } = useAuth()
  const { count } = useCart()
  const location = useLocation()
  const title = titleForPath(location.pathname)

  return (
    <header className="app-topbar">
      <h1 className="app-topbar-title">{title}</h1>

      <div className="app-topbar-actions">
        {onOpenPalette ? (
          <button
            type="button"
            className="app-topbar-cmdk"
            onClick={onOpenPalette}
            aria-label="Open command palette"
            title="Search (⌘K)"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <span className="app-topbar-cmdk-label">Search</span>
            <kbd className="app-topbar-cmdk-kbd">⌘K</kbd>
          </button>
        ) : null}

        <Link to="/app/cart" className="app-topbar-icon-btn" aria-label={`Cart (${count} items)`}>
          <CartIcon />
          {count > 0 ? <span className="app-topbar-cart-badge">{count}</span> : null}
        </Link>

        {user ? (
          <Link to="/app/profile" className="app-topbar-avatar-link" aria-label="Profile">
            <span className="app-avatar app-avatar-sm">{initialsFor(user)}</span>
          </Link>
        ) : null}
      </div>
    </header>
  )
}
