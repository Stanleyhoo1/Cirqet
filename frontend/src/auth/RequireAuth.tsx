import { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from './AuthContext'

export default function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()

  // Wait for the initial /auth/me round-trip before deciding.
  if (loading) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--color-muted)',
          fontFamily: 'var(--font-body)',
        }}
      >
        Loading…
      </div>
    )
  }

  if (!user) {
    const returnPath = location.pathname + location.search
    return <Navigate to={`/login?return=${encodeURIComponent(returnPath)}`} replace />
  }

  return <>{children}</>
}
