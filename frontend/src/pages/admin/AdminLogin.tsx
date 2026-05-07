import { FormEvent, useState } from 'react'
import './admin.css'

type Props = {
  /** Called after a successful POST to /admin/auth/login so the parent
   *  layout can re-check `/admin/auth/me` and flip into the panel view. */
  onSuccess: () => void
}

/**
 * Password gate for the admin panel. Bare-bones on purpose: one input, no
 * "remember me", no email field — the only credential is the shared
 * `ADMIN_PASSWORD` from `.env`. We deliberately match the no-detail style
 * of the route itself (the URL is meant to look 404-ish to outsiders).
 */
export default function AdminLogin({ onSuccess }: Props) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (loading) return
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      if (!res.ok) {
        // Backend returns 401 with a generic detail. Mirror that here —
        // we don't want to hint whether the password was empty, too short,
        // or just wrong.
        if (res.status === 429) {
          setError('Too many attempts. Try again in a few minutes.')
        } else {
          setError('Invalid credentials.')
        }
        return
      }
      setPassword('')
      onSuccess()
    } catch {
      setError('Network error. Try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="admin-login">
      <form className="admin-login-card" onSubmit={handleSubmit}>
        <h1 className="admin-login-title">Admin sign-in</h1>
        <p className="admin-login-sub">
          Enter the admin password. Your session expires after 2 hours.
        </p>
        {error ? <p className="admin-login-error">{error}</p> : null}
        <input
          type="password"
          autoFocus
          autoComplete="current-password"
          className="admin-input"
          placeholder="Admin password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={loading}
        />
        <button
          type="submit"
          className="admin-btn admin-btn-primary"
          disabled={loading || password.length === 0}
        >
          {loading ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  )
}
