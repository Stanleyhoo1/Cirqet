import { FormEvent, useState } from 'react'
import { Link } from 'react-router-dom'
import AuthLayout from '../auth/AuthLayout'
import { forgotPassword } from '../lib/passwordReset'
import { useDocumentMeta } from '../lib/useDocumentMeta'

const EMAIL_RE = /^\S+@\S+\.\S+$/

export default function ForgotPassword() {
  useDocumentMeta('Reset your password', 'Request a password reset link for your CirqetAI account.')

  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!EMAIL_RE.test(email)) {
      setError('Enter a valid email address.')
      return
    }
    setError('')
    setSubmitting(true)
    try {
      // The endpoint always succeeds (no account enumeration); we surface the
      // same confirmation regardless of whether the email had an account.
      const msg = await forgotPassword(email)
      setMessage(msg)
    } catch {
      setMessage('If that email has an account, a reset link is on its way.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="Enter your account email and we'll send a reset link."
      footer={
        <>
          Remembered it? <Link to="/login">Sign in</Link>
        </>
      }
    >
      {message ? (
        <div className="auth-form">
          <div className="auth-note" role="status">
            {message}
          </div>
          <p className="auth-subtitle">The link is valid for 30 minutes and can be used once.</p>
          <Link
            to="/login"
            className="auth-submit"
            style={{ textAlign: 'center', textDecoration: 'none' }}
          >
            Back to sign in
          </Link>
        </div>
      ) : (
        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <div className="auth-field">
            <label className="auth-label" htmlFor="forgot-email">
              Email
            </label>
            <input
              id="forgot-email"
              className="auth-input"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              placeholder="you@company.com"
              required
            />
          </div>

          {error ? (
            <div className="auth-error" role="alert">
              {error}
            </div>
          ) : null}

          <button type="submit" className="auth-submit" disabled={submitting}>
            {submitting ? 'Sending…' : 'Send reset link'}
          </button>
        </form>
      )}
    </AuthLayout>
  )
}
