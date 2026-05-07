import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react'

export type User = {
  id: number
  email: string
  name?: string | null
  role?: string | null
  member_since?: string
}

type AuthContextValue = {
  user: User | null
  /** True until the initial /auth/me check completes. */
  loading: boolean
  signIn: (email: string, password: string) => Promise<User>
  signUp: (input: { name: string; email: string; password: string; marketing_opt_in?: boolean }) => Promise<User>
  signOut: () => Promise<void>
  refresh: () => Promise<void>
  updateProfile: (patch: { name?: string; role?: string }) => Promise<User>
  /** Redirect helper for OAuth providers — never returns. */
  startOAuth: (provider: 'google' | 'github') => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

async function jsonRequest<T>(input: RequestInfo, init?: RequestInit): Promise<T> {
  const res = await fetch(input, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  if (!res.ok) {
    let detail = `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (typeof body?.detail === 'string') detail = body.detail
    } catch {
      /* ignore */
    }
    throw new Error(detail)
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T)
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    try {
      const next = await jsonRequest<User>('/api/auth/me', { method: 'GET' })
      setUser(next)
    } catch {
      setUser(null)
    } finally {
      setLoading(false)
    }
  }, [])

  // On mount, ask the backend who's signed in.
  useEffect(() => { void refresh() }, [refresh])

  const signIn = useCallback(async (email: string, password: string) => {
    const next = await jsonRequest<User>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })
    setUser(next)
    return next
  }, [])

  const signUp = useCallback(async (input: { name: string; email: string; password: string; marketing_opt_in?: boolean }) => {
    const next = await jsonRequest<User>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        ...input,
        marketing_opt_in: !!input.marketing_opt_in,
      }),
    })
    setUser(next)
    return next
  }, [])

  const signOut = useCallback(async () => {
    try {
      await jsonRequest('/api/auth/logout', { method: 'POST' })
    } catch {
      /* even if the call fails, drop local state */
    }
    setUser(null)
  }, [])

  const updateProfile = useCallback(async (patch: { name?: string; role?: string }) => {
    const next = await jsonRequest<User>('/api/auth/profile', {
      method: 'POST',
      body: JSON.stringify(patch),
    })
    setUser(next)
    return next
  }, [])

  const startOAuth = useCallback((provider: 'google' | 'github') => {
    window.location.href = `/api/auth/oauth/${provider}`
  }, [])

  return (
    <AuthContext.Provider value={{ user, loading, signIn, signUp, signOut, refresh, updateProfile, startOAuth }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
