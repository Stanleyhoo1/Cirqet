import { FormEvent, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import AuthLayout from '../auth/AuthLayout'
import SocialButtons, { type SocialProvider } from '../auth/SocialButtons'
import AuthDivider from '../auth/AuthDivider'
import { useAuth } from '../auth/AuthContext'
import { useDocumentMeta } from '../lib/useDocumentMeta'

const EMAIL_RE = /^\S+@\S+\.\S+$/

export default function Login() {
  const { signIn, startOAuth } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const returnPath = params.get('return')

  useDocumentMeta('Sign in', 'Sign in to CirqetAI to search components, save parts, and generate BOMs for your hardware projects.')

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const safeReturn = returnPath && returnPath.startsWith('/') ? returnPath : '/app/explore'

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
    setSubmitting(true)
    try {
      await signIn(email, password)
      navigate(safeReturn, { replace: true })
    } catch (err) {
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
      footer={<>Don't have an account? <Link to="/signup">Sign up</Link></>}
    >
      <SocialButtons onSelect={handleSocial} />
      <AuthDivider />

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <div className="auth-field">
          <label className="auth-label" htmlFor="login-email">Email</label>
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
            <label className="auth-label" htmlFor="login-password">Password</label>
            <Link to="/forgot" className="auth-link">Forgot password?</Link>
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

        {error ? <div className="auth-error" role="alert">{error}</div> : null}

        <button type="submit" className="auth-submit" disabled={submitting}>
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </AuthLayout>
  )
}
