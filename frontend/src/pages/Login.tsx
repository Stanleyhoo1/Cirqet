import { FormEvent, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import AuthLayout from '../auth/AuthLayout'
import SocialButtons, { type SocialProvider } from '../auth/SocialButtons'
import AuthDivider from '../auth/AuthDivider'
import { useAuth } from '../auth/AuthContext'
import { useDocumentMeta } from '../lib/useDocumentMeta'

/** Cheap structural type-guard for the ApiError shape. We don't rely on
 *  `instanceof ApiError` here because Vite HMR can split the class across
 *  two module instances (component bundle vs. context bundle), making the
 *  instanceof check return false even when the thrown error truly came
 *  from `jsonRequest`. The shape check holds across that boundary. */
function isApiErrorLike(e: unknown): e is { status: number; detail: unknown; message: string } {
  return (
    e != null &&
    typeof e === 'object' &&
    'status' in e &&
    typeof (e as { status?: unknown }).status === 'number' &&
    'detail' in e
  )
}

/** Format a temp-ban expiry timestamp ("until X") in the user's locale.
 *  Returns null if the input is missing or unparseable so callers can
 *  fall back to a generic "your account has been suspended". */
function formatBanExpiry(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

const EMAIL_RE = /^\S+@\S+\.\S+$/

export default function Login() {
  const { signIn, startOAuth, user, loading: authLoading } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const returnPath = params.get('return')

  useDocumentMeta(
    'Sign in',
    'Sign in to CirqetAI to search components, save parts, and generate BOMs for your hardware projects.',
  )

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  // Separate state for ban refusals so the styling/affordance can differ
  // from a wrong-password error (different colour, no "forgot password"
  // hint — those don't help a banned user).
  const [banMessage, setBanMessage] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const safeReturn = returnPath && returnPath.startsWith('/') ? returnPath : '/explore'

  // Already signed in? Skip the form and bounce to the dashboard. Guarded
  // on `authLoading` so we don't redirect on the initial render before
  // /auth/me resolves, and on the `?banned=1` flag so an OAuth-banned
  // user (whose cookie was cleared by the backend) doesn't get sent
  // straight back to a logged-in route. We also DON'T auto-redirect when
  // a ban flash is visible — they came here BECAUSE the backend refused
  // them; bouncing away would hide the explanation.
  useEffect(() => {
    if (authLoading) return
    if (!user) return
    if (params.get('banned') === '1') return
    navigate(safeReturn, { replace: true })
  }, [authLoading, user, params, navigate, safeReturn])

  // OAuth-banned users land here via /login?banned=1[&until=ISO]. Surface
  // the same flash the password-login path shows so the UX is identical
  // regardless of which sign-in flow tripped the ban.
  useEffect(() => {
    if (params.get('banned') === '1') {
      const until = formatBanExpiry(params.get('until'))
      setBanMessage(
        until ? `Your account is suspended until ${until}.` : 'Your account has been suspended.',
      )
    }
    // OAuth round-trip failures land here via /login?oauth_error=...
    // Surface a clear flash so the user knows what happened and can
    // either retry or use email/password.
    const oauthErr = params.get('oauth_error')
    if (oauthErr) {
      setError(
        oauthErr === 'network'
          ? 'We couldn’t reach the sign-in provider. Try again, or sign in with email below.'
          : oauthErr === 'provider'
            ? 'The sign-in provider rejected the request. Try again, or use email below.'
            : oauthErr === 'noid'
              ? 'The sign-in provider didn’t return enough info to create an account. Use email below.'
              : 'Sign-in failed. Try again, or use email below.',
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!EMAIL_RE.test(email)) {
      setError('Enter a valid email address.')
      return
    }
    if (!password) {
      setError('Enter your password.')
      return
    }
    setError('')
    setBanMessage(null)
    setSubmitting(true)
    try {
      await signIn(email, password)
      navigate(safeReturn, { replace: true })
    } catch (err) {
      // Banned-account refusal: the backend returns 403 with a structured
      // detail `{ code: 'account_banned', message, banned_until }`. Pull
      // the expiry off the error and render a flash distinct from a
      // password-wrong error. We use a structural check (not `instanceof
      // ApiError`) because Vite HMR can split the class identity across
      // module reloads — the shape is the source of truth.
      if (isApiErrorLike(err) && err.status === 403) {
        const detail = err.detail as { code?: string; banned_until?: string | null } | null
        if (detail && detail.code === 'account_banned') {
          const until = formatBanExpiry(detail.banned_until)
          setBanMessage(
            until
              ? `Your account is suspended until ${until}.`
              : 'Your account has been suspended.',
          )
          return
        }
      }
      setError(err instanceof Error ? err.message : 'Sign in failed.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleSocial = (provider: SocialProvider) => {
    startOAuth(provider)
  }

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to continue to CirqetAI."
      footer={
        <>
          Don't have an account? <Link to="/signup">Sign up</Link>
        </>
      }
    >
      <SocialButtons onSelect={handleSocial} />
      <AuthDivider />

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <div className="auth-field">
          <label className="auth-label" htmlFor="login-email">
            Email
          </label>
          <input
            id="login-email"
            className="auth-input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            placeholder="you@company.com"
            required
          />
        </div>

        <div className="auth-field">
          <div className="auth-field-row">
            <label className="auth-label" htmlFor="login-password">
              Password
            </label>
            <Link to="/forgot" className="auth-link">
              Forgot password?
            </Link>
          </div>
          <input
            id="login-password"
            className="auth-input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            placeholder="••••••••"
            required
          />
        </div>

        {banMessage ? (
          <div className="auth-banned" role="alert">
            <strong>Account suspended.</strong>
            <span>{banMessage}</span>
            <span className="auth-banned-sub">
              Reach out to support if you think this is a mistake.
            </span>
          </div>
        ) : error ? (
          <div className="auth-error" role="alert">
            {error}
          </div>
        ) : null}

        <button type="submit" className="auth-submit" disabled={submitting}>
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </AuthLayout>
  )
}
