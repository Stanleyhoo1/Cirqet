import { FormEvent, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import AuthLayout from '../auth/AuthLayout'
import { useAuth } from '../auth/AuthContext'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import { redeemCode } from '../lib/codes'

/**
 * /redeem — promo-code redemption page.
 *
 * Two states gated by auth:
 *   - Logged out: show input + submit, but on submit redirect to
 *     /signup?redirect=/redeem&code=XXXX. After signup completion the
 *     user lands back here with the code prefilled and auto-submitted.
 *   - Logged in: show input + Activate. POST /codes/redeem; success
 *     surfaces a green banner + 2s redirect to /app/explore. The
 *     specific API error message is rendered inline (the backend
 *     returns "Invalid code" / "Code expired" / "Code fully redeemed" /
 *     "Already redeemed" — those are user-facing).
 *
 * URL-driven prefill: `?code=...` populates the input. `?autorun=1` (set
 * after a fresh signup) triggers an immediate redeem on mount once the
 * auth check resolves.
 */

const SUCCESS_REDIRECT_DELAY_MS = 2000

function formatExpiry(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
}

export default function Redeem() {
  useDocumentMeta('Redeem a code', 'Activate Pro or Teams access on CirqetAI by redeeming a promo code.')
  const { user, loading: authLoading } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()

  const initialCode = (params.get('code') || '').trim()
  const shouldAutorun = params.get('autorun') === '1'

  const [code, setCode] = useState(initialCode)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const autorunFiredRef = useRef(false)

  /**
   * Submit handler: branches on auth state, NOT on form-fired vs
   * effect-fired so the autorun path also routes the logged-out user
   * to /signup correctly.
   */
  const submitCode = async (raw: string) => {
    const trimmed = raw.trim()
    if (!trimmed) {
      setError('Enter a code')
      return
    }
    setError(null)

    // Logged-out: bounce to /signup with the code in tow. After signup
    // they get redirected back here with `?code=...&autorun=1`, which
    // the effect below picks up and auto-submits.
    if (!user) {
      const params = new URLSearchParams({
        redirect: '/redeem',
        code: trimmed,
      })
      navigate(`/signup?${params.toString()}`)
      return
    }

    setSubmitting(true)
    try {
      const data = await redeemCode(trimmed)
      const formatted = formatExpiry(data.expires_at)
      // Backend already prepares a "Pro access activated until …" string —
      // we render data.message verbatim so date format / capitalisation
      // are owned in one place. Fallback to a locally-built message if
      // the response shape ever drops `message`.
      setSuccess(
        data.message ||
        `${data.tier.charAt(0).toUpperCase() + data.tier.slice(1)} access activated until ${formatted}`,
      )
      window.setTimeout(() => {
        navigate('/app/explore', { replace: true })
      }, SUCCESS_REDIRECT_DELAY_MS)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not redeem code.')
    } finally {
      setSubmitting(false)
    }
  }

  // Auto-submit when arriving with `?code=X&autorun=1` (post-signup).
  // Guarded by:
  //   - authLoading: don't fire before we know who the user is.
  //   - autorunFiredRef: useEffect can re-run on dep changes; one-shot.
  useEffect(() => {
    if (authLoading) return
    if (!shouldAutorun) return
    if (!initialCode) return
    if (autorunFiredRef.current) return
    autorunFiredRef.current = true
    void submitCode(initialCode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, shouldAutorun, initialCode])

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    void submitCode(code)
  }

  // Render with the same AuthLayout shell as login/signup so unauthenticated
  // users see a familiar centred card. Authenticated users see the same UI
  // (the page is an action, not a route guard target).
  return (
    <AuthLayout
      title="Redeem a code"
      subtitle={
        user
          ? 'Enter your code to activate Pro or Teams access on this account.'
          : 'Enter your code. We’ll create a free account and apply it in one step.'
      }
      footer={
        user
          ? <Link to="/app/profile">Back to profile</Link>
          : <>Already have an account? <Link to="/login">Sign in</Link></>
      }
    >
      <form className="auth-form" onSubmit={onSubmit} noValidate>
        <div className="auth-field">
          <label className="auth-label" htmlFor="redeem-code">Code</label>
          <input
            id="redeem-code"
            className="auth-input redeem-code-input"
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="XXXX-XXXX-XXXX"
            autoComplete="off"
            spellCheck={false}
            // Uppercase visually + on blur the value is uppercase too,
            // so the redeem call matches the codes the admin generated
            // (case-insensitive on the server, but normalising client-
            // side avoids weirdness on success-banner copy).
            required
          />
        </div>

        {success ? (
          <div className="redeem-success" role="status">
            <strong>✓ {success}</strong>
            <span className="redeem-success-sub">Redirecting…</span>
          </div>
        ) : error ? (
          <div className="auth-error" role="alert">{error}</div>
        ) : null}

        <button
          type="submit"
          className="auth-submit"
          disabled={submitting || !!success}
        >
          {success ? 'Activated' : submitting ? 'Activating…' : user ? 'Activate' : 'Continue'}
        </button>
      </form>
    </AuthLayout>
  )
}
