import { FormEvent, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import AuthLayout from '../auth/AuthLayout'
import SocialButtons, { type SocialProvider } from '../auth/SocialButtons'
import AuthDivider from '../auth/AuthDivider'
import { useAuth } from '../auth/AuthContext'
import { useDocumentMeta } from '../lib/useDocumentMeta'

const EMAIL_RE = /^\S+@\S+\.\S+$/
const PASSWORD_RE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,}$/

export default function Signup() {
  const { signUp, startOAuth, user, loading: authLoading } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()

  useDocumentMeta(
    'Create your account',
    'Create a free CirqetAI account to generate AI-powered BOMs, save parts, and source components across every supplier.',
  )

  // Where to send the user after a successful signup. Honors `?redirect=`
  // (must be path-relative — no off-site redirects), with optional
  // `?code=` carried through and `?autorun=1` appended so /redeem fires
  // the redemption automatically. Used by the "Have a code?" flow on /
  // and the redeem page when an unauth'd user submits a code.
  const redirectParam = params.get('redirect')
  const codeParam = params.get('code')
  const safeRedirect = (() => {
    if (!redirectParam || !redirectParam.startsWith('/')) return '/explore'
    if (redirectParam === '/redeem' && codeParam) {
      const qs = new URLSearchParams({ code: codeParam, autorun: '1' })
      return `/redeem?${qs.toString()}`
    }
    return redirectParam
  })()

  // Already signed in? Skip the form and head to the app — same logic as
  // /login. Wait for the auth check to settle so we don't bounce on the
  // initial render before /auth/me resolves.
  useEffect(() => {
    if (authLoading) return
    if (!user) return
    navigate(safeRedirect, { replace: true })
  }, [authLoading, user, navigate, safeRedirect])

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  // Default OFF — opt-in for marketing emails has to be affirmative,
  // not a pre-checked box (matches GDPR / CASL / CAN-SPAM expectations).
  const [marketingOptIn, setMarketingOptIn] = useState(false)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!name.trim()) {
      setError('Enter your name.')
      return
    }
    if (!EMAIL_RE.test(email)) {
      setError('Enter a valid email address.')
      return
    }
    if (!PASSWORD_RE.test(password)) {
      setError(
        'Password must be at least 12 characters and include a lowercase letter, uppercase letter, number, and symbol.',
      )
      return
    }
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    setError('')
    setSubmitting(true)
    try {
      await signUp({ name: name.trim(), email, password, marketing_opt_in: marketingOptIn })
      navigate(safeRedirect, { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Signup failed.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleSocial = (provider: SocialProvider) => {
    startOAuth(provider)
  }

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Sign up to start sourcing parts with CirqetAI."
      footer={
        <>
          Already have an account? <Link to="/login">Sign in</Link>
        </>
      }
    >
      <SocialButtons onSelect={handleSocial} />
      <AuthDivider />

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <div className="auth-field">
          <label className="auth-label" htmlFor="signup-name">
            Full name
          </label>
          <input
            id="signup-name"
            className="auth-input"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            placeholder="John Doe"
            required
          />
        </div>

        <div className="auth-field">
          <label className="auth-label" htmlFor="signup-email">
            Email
          </label>
          <input
            id="signup-email"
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
          <label className="auth-label" htmlFor="signup-password">
            Password
          </label>
          <input
            id="signup-password"
            className="auth-input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            placeholder="12+ chars · upper, lower, number, symbol"
            required
          />
        </div>

        <div className="auth-field">
          <label className="auth-label" htmlFor="signup-confirm">
            Confirm password
          </label>
          <input
            id="signup-confirm"
            className="auth-input"
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
            placeholder="Re-enter password"
            required
          />
        </div>

        <label className="auth-consent">
          <input
            type="checkbox"
            checked={marketingOptIn}
            onChange={(e) => setMarketingOptIn(e.target.checked)}
          />
          <span className="auth-consent-text">
            <strong>Send me product updates and tips by email.</strong> Occasional only: new
            features, sourcing tricks, and the rare announcement. You can unsubscribe any time.
          </span>
        </label>

        {error ? (
          <div className="auth-error" role="alert">
            {error}
          </div>
        ) : null}

        <button type="submit" className="auth-submit" disabled={submitting}>
          {submitting ? 'Creating account…' : 'Create account'}
        </button>
      </form>
    </AuthLayout>
  )
}
