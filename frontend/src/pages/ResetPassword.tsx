import { FormEvent, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import AuthLayout from '../auth/AuthLayout'
import { resetPassword } from '../lib/passwordReset'
import { useDocumentMeta } from '../lib/useDocumentMeta'

const PASSWORD_RE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,}$/

export default function ResetPassword() {
  useDocumentMeta('Set a new password', 'Choose a new password for your CirqetAI account.')

  const [params] = useSearchParams()
  const token = params.get('token') || ''

  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!token) {
      setError('This reset link is missing its token. Request a new one.')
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
      await resetPassword(token, password)
      setDone(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthLayout
      title="Set a new password"
      subtitle={done ? undefined : 'Choose a strong password you don’t use elsewhere.'}
      footer={
        <>
          Back to <Link to="/login">Sign in</Link>
        </>
      }
    >
      {done ? (
        <div className="auth-form">
          <div className="auth-note" role="status">
            Your password has been reset. You can now sign in with it.
          </div>
          <Link
            to="/login"
            className="auth-submit"
            style={{ textAlign: 'center', textDecoration: 'none' }}
          >
            Go to sign in
          </Link>
        </div>
      ) : !token ? (
        <div className="auth-form">
          <div className="auth-error" role="alert">
            This reset link is invalid or incomplete.
          </div>
          <Link
            to="/forgot"
            className="auth-submit"
            style={{ textAlign: 'center', textDecoration: 'none' }}
          >
            Request a new link
          </Link>
        </div>
      ) : (
        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <div className="auth-field">
            <label className="auth-label" htmlFor="reset-password">
              New password
            </label>
            <input
              id="reset-password"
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
            <label className="auth-label" htmlFor="reset-confirm">
              Confirm password
            </label>
            <input
              id="reset-confirm"
              className="auth-input"
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              placeholder="Re-enter password"
              required
            />
          </div>

          {error ? (
            <div className="auth-error" role="alert">
              {error}
            </div>
          ) : null}

          <button type="submit" className="auth-submit" disabled={submitting}>
            {submitting ? 'Saving…' : 'Reset password'}
          </button>
        </form>
      )}
    </AuthLayout>
  )
}
