import { NavLink, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useCart } from '../cart/CartContext'
import { navItems } from './navigation'
import { LogoutIcon, SidebarToggleIcon } from './icons'
import { useTheme, type ThemePref } from '../lib/settings'

const THEME_ORDER: ThemePref[] = ['auto', 'light', 'dark']
const THEME_LABEL: Record<ThemePref, string> = {
  auto: 'Auto',
  light: 'Light',
  dark: 'Dark',
}

interface SidebarProps {
  collapsed: boolean
  onToggle: () => void
}

function initialsFor(user: { name?: string | null; email: string }): string {
  if (user.name) {
    const parts = user.name.trim().split(/\s+/).slice(0, 2)
    return parts.map((p) => p[0]?.toUpperCase() ?? '').join('') || '?'
  }
  return user.email.slice(0, 2).toUpperCase()
}

export default function Sidebar({ collapsed, onToggle }: SidebarProps) {
  const { user, signOut } = useAuth()
  const { count } = useCart()
  const navigate = useNavigate()
  const [themePref, setThemePref] = useTheme()

  const handleLogout = async () => {
    await signOut()
    navigate('/')
  }

  const cycleTheme = () => {
    const next = THEME_ORDER[(THEME_ORDER.indexOf(themePref) + 1) % THEME_ORDER.length]
    setThemePref(next)
  }

  return (
    <aside
      className={`app-sidebar${collapsed ? ' is-collapsed' : ''}`}
      aria-label="Primary navigation"
    >
      <div className="app-sidebar-header">
        <NavLink to="/explore" className="app-sidebar-brand" aria-label="CirqetAI home">
          <img
            className="app-sidebar-brand-icon"
            src="/Circut_Logo.png"
            alt=""
            aria-hidden="true"
          />
          <span className="app-sidebar-brand-text">
            cirqet<span className="brand-ai">AI</span>
          </span>
        </NavLink>
        <button
          type="button"
          className="app-sidebar-toggle"
          onClick={onToggle}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <SidebarToggleIcon />
        </button>
      </div>

      <nav className="app-sidebar-nav">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) => `app-sidebar-link${isActive ? ' is-active' : ''}`}
            title={collapsed ? item.label : undefined}
          >
            <span className="app-sidebar-link-icon">{item.icon}</span>
            <span className="app-sidebar-link-label">{item.label}</span>
            {item.showCartBadge && count > 0 ? (
              <span className="app-sidebar-link-badge">{count}</span>
            ) : null}
          </NavLink>
        ))}
      </nav>

      <div className="app-sidebar-foot">
        {collapsed ? (
          <button
            type="button"
            className="app-sidebar-theme-cycle"
            onClick={cycleTheme}
            title={`Theme: ${THEME_LABEL[themePref]} (click to change)`}
            aria-label={`Theme: ${THEME_LABEL[themePref]} (click to change)`}
          >
            {THEME_LABEL[themePref][0]}
          </button>
        ) : (
          <div className="app-sidebar-theme" role="group" aria-label="Theme">
            {THEME_ORDER.map((t) => (
              <button
                key={t}
                type="button"
                className={`app-sidebar-theme-seg${themePref === t ? ' is-active' : ''}`}
                onClick={() => setThemePref(t)}
                aria-pressed={themePref === t}
              >
                {THEME_LABEL[t]}
              </button>
            ))}
          </div>
        )}

        {user ? (
          <NavLink
            to="/profile"
            className="app-sidebar-user"
            title={collapsed ? user.email : undefined}
          >
            <span className="app-avatar" aria-hidden="true">
              {initialsFor(user)}
            </span>
            <span className="app-sidebar-user-text">
              <span className="app-sidebar-user-name">{user.name || 'Account'}</span>
              <span className="app-sidebar-user-email">{user.email}</span>
            </span>
          </NavLink>
        ) : null}

        <button
          type="button"
          className="app-sidebar-logout"
          onClick={handleLogout}
          title={collapsed ? 'Sign out' : undefined}
        >
          <span className="app-sidebar-logout-icon">
            <LogoutIcon />
          </span>
          <span className="app-sidebar-logout-label">Sign Out</span>
        </button>
      </div>
    </aside>
  )
}
