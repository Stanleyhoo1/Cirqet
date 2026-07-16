import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react'

export type User = {
  id: number
  email: string
  name?: string | null
  role?: string | null
  marketing_opt_in?: boolean
  member_since?: string
}

type AuthContextValue = {
  user: User | null
  /** True until the initial /auth/me check completes. */
  loading: boolean
  signIn: (email: string, password: string) => Promise<User>
  signUp: (input: {
    name: string
    email: string
    password: string
    marketing_opt_in?: boolean
  }) => Promise<User>
  signOut: () => Promise<void>
  refresh: () => Promise<void>
  updateProfile: (patch: {
    name?: string
    role?: string
    marketing_opt_in?: boolean
  }) => Promise<User>
  /** Redirect helper for OAuth providers — never returns. */
  startOAuth: (provider: 'google' | 'github') => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

/** Error subclass that carries the HTTP status + the raw `detail` payload
 *  so callers (e.g. Login) can branch on a structured response — used for
 *  the banned-account refusal which returns `{code, message, banned_until}`
 *  rather than a plain string. */
export class ApiError extends Error {
  status: number
  detail: unknown
  constructor(message: string, status: number, detail: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

async function jsonRequest<T>(input: RequestInfo, init?: RequestInit): Promise<T> {
  const res = await fetch(input, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  if (!res.ok) {
    let message = `Request failed (${res.status})`
    let detail: unknown = undefined
    try {
      const body = await res.json()
      detail = body?.detail
      if (typeof detail === 'string') {
        message = detail
      } else if (
        detail &&
        typeof detail === 'object' &&
        typeof (detail as { message?: unknown }).message === 'string'
      ) {
        // Structured detail (e.g. banned-account 403). Surface the
        // human-readable message but keep the full object on the error
        // so the caller can pull out fields like `banned_until`.
        message = (detail as { message: string }).message
      }
    } catch {
      /* non-JSON body — keep the generic message */
    }
    throw new ApiError(message, res.status, detail)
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
  useEffect(() => {
    void refresh()
  }, [refresh])

  // The OAuth callback used to append `?new=1` to the success redirect so
  // we'd know to wipe a previous account's cart. Per-user cart storage
  // makes that handshake unnecessary, but if a stale `?new=1` lingers in
  // the URL after a deploy, strip it so it doesn't sit there forever.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    if (params.get('new') == null) return
    params.delete('new')
    const qs = params.toString()
    const cleanUrl = window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash
    window.history.replaceState({}, '', cleanUrl)
  }, [])

  const signIn = useCallback(async (email: string, password: string) => {
    const next = await jsonRequest<User>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })
    setUser(next)
    return next
  }, [])

  const signUp = useCallback(
    async (input: {
      name: string
      email: string
      password: string
      marketing_opt_in?: boolean
    }) => {
      const next = await jsonRequest<User>('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({
          ...input,
          marketing_opt_in: !!input.marketing_opt_in,
        }),
      })
      setUser(next)
      return next
    },
    [],
  )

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
    <AuthContext.Provider
      value={{ user, loading, signIn, signUp, signOut, refresh, updateProfile, startOAuth }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
