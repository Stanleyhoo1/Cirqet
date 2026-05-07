import { useSyncExternalStore } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { getAccessDenied, subscribeAccessDenied } from '../../lib/adminApi'
import './admin.css'

const ADMIN_PATH: string = (import.meta.env.VITE_ADMIN_PATH as string | undefined) ?? ''

/**
 * Wraps every admin route with a sidebar layout and a global 403 gate.
 *
 * The gate logic is deliberately minimal: there's no key validation up
 * front — that would just round-trip the key on every page load. Instead
 * each child page hits its own data endpoint via `adminFetch`; the first
 * 403 anywhere in the panel flips a module-level flag and we render a
 * blank "Access denied" screen on the next render.
 *
 * No retry, no detail, no "wrong key" hint. The whole point of the URL +
 * key combo is that an unauthorized visitor shouldn't be able to tell
 * the panel exists at all.
 */
export default function AdminKeyGate() {
  const denied = useSyncExternalStore(subscribeAccessDenied, getAccessDenied, getAccessDenied)

  if (denied) {
    return (
      <div className="admin-denied">
        <p>Access denied</p>
      </div>
    )
  }

  const today = new Date().toLocaleDateString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric',
  })

  // We build NavLink targets relative to the dynamic mount path so the
  // sidebar still works if `VITE_ADMIN_PATH` is changed without code
  // edits. `end` on Dashboard so it doesn't stay highlighted on /users.
  const linkBase = `/${ADMIN_PATH}`

  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <div className="admin-sidebar-brand">
          <span className="admin-sidebar-brand-dot" aria-hidden="true" />
          Admin Panel
        </div>
        <nav className="admin-sidebar-nav" aria-label="Admin">
          <NavLink end to={`${linkBase}/dashboard`} className="admin-sidebar-link">
            Dashboard
          </NavLink>
          <NavLink to={`${linkBase}/users`} className="admin-sidebar-link">
            Users
          </NavLink>
          <NavLink to={`${linkBase}/components`} className="admin-sidebar-link">
            Components
          </NavLink>
        </nav>
        <div className="admin-sidebar-footer">
          <span className="admin-sidebar-footer-line">CirqetAI Admin</span>
          <span className="admin-sidebar-footer-date">{today}</span>
        </div>
      </aside>

      <main className="admin-main">
        <Outlet />
      </main>
    </div>
  )
}
