import { useCallback, useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { resetAccessDenied, subscribeAccessDenied, getAccessDenied } from '../../lib/adminApi'
import AdminLogin from './AdminLogin'
import './admin.css'

const ADMIN_PATH: string = (import.meta.env.VITE_ADMIN_PATH as string | undefined) ?? ''

type AuthState = 'checking' | 'authenticated' | 'unauthenticated'

/**
 * Wraps every admin route with a sidebar layout, an auth check, and a
 * logout button.
 *
 * Auth flow:
 *   1. On mount we GET /admin/auth/me. A 200 means the cookie is valid;
 *      anything else (401, network error) drops us to the login form.
 *   2. After a successful login, the child component calls back into us
 *      so we re-check `/me` and flip into the panel view.
 *   3. Any admin endpoint that returns 401 from inside the panel (e.g.
 *      cookie just expired) trips the shared accessDenied flag and we
 *      bounce back to the login form. The flag is cleared on the next
 *      successful login.
 *   4. The logout button POSTS /admin/auth/logout, then we drop straight
 *      back to the login form without a network round-trip.
 */
export default function AdminKeyGate() {
  const [auth, setAuth] = useState<AuthState>('checking')

  const checkAuth = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/auth/me', {
        method: 'GET',
        credentials: 'include',
      })
      if (res.ok) {
        resetAccessDenied()
        setAuth('authenticated')
      } else {
        setAuth('unauthenticated')
      }
    } catch {
      setAuth('unauthenticated')
    }
  }, [])

  useEffect(() => {
    void checkAuth()
  }, [checkAuth])

  // If a child page hits a 401 mid-session (cookie expired), the shared
  // adminApi flag flips. Watching the flag lets us drop back to the login
  // form without leaving stale data on screen.
  useEffect(() => {
    return subscribeAccessDenied(() => {
      if (getAccessDenied()) setAuth('unauthenticated')
    })
  }, [])

  const handleLogout = useCallback(async () => {
    try {
      await fetch('/api/admin/auth/logout', {
        method: 'POST',
        credentials: 'include',
      })
    } catch {
      /* network errors don't block local sign-out */
    }
    setAuth('unauthenticated')
  }, [])

  if (auth === 'checking') {
    return (
      <div className="admin-denied">
        <p>Loading…</p>
      </div>
    )
  }

  if (auth === 'unauthenticated') {
    return (
      <AdminLogin
        onSuccess={() => {
          void checkAuth()
        }}
      />
    )
  }

  const today = new Date().toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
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
          <NavLink to={`${linkBase}/codes`} className="admin-sidebar-link">
            Codes
          </NavLink>
          <NavLink to={`${linkBase}/audit`} className="admin-sidebar-link">
            Audit Log
          </NavLink>
        </nav>
        <div className="admin-sidebar-footer">
          <span className="admin-sidebar-footer-line">CirqetAI Admin</span>
          <span className="admin-sidebar-footer-date">{today}</span>
          <button
            type="button"
            className="admin-btn admin-btn-sm admin-sidebar-logout"
            onClick={handleLogout}
          >
            Sign out
          </button>
        </div>
      </aside>

      <main className="admin-main">
        <Outlet />
      </main>
    </div>
  )
}
