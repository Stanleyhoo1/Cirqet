import { FormEvent, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import PcbPage from '../components/pcb/PcbPage'
import { useAuth } from '../auth/AuthContext'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import { redeemCode } from '../lib/codes'
import './redeem.css'

/**
 * /redeem — promo-code redemption page.
 *
 * Two states gated by auth:
 *   - Logged out: show input + submit, but on submit park the code in
 *     sessionStorage and redirect to /signup. After signup completion
 *     Signup honors the same `redirect=/redeem` URL param to land here,
 *     and on mount we drain the stashed code, prefill it, and auto-redeem.
 *   - Logged in: show input + Activate. POST /codes/redeem; success
 *     surfaces a green banner + 2s redirect to /explore. The
 *     specific API error message is rendered inline (the backend
 *     returns "Invalid code" / "Code expired" / "Code fully redeemed" /
 *     "Already redeemed" — those are user-facing).
 *
 * Why sessionStorage instead of just URL params: the redirect chain from
 * /redeem → /signup → /redeem can drop or mangle query params (deep links,
 * OAuth detours, browser strip). sessionStorage survives any number of
 * navigations inside the tab and dies with the tab — exactly what we want
 * for a "remember the code I just typed" handoff.
 */

const SUCCESS_REDIRECT_DELAY_MS = 2000
/** sessionStorage slot for a code an unauth'd user typed before bouncing
 *  through /signup. Drained + cleared on the post-signup remount of /redeem. */
const PENDING_REDEEM_CODE_KEY = 'pending_redeem_code'

function readPendingRedeemCode(): string | null {
  try {
    return sessionStorage.getItem(PENDING_REDEEM_CODE_KEY)
  } catch {
    return null
  }
}
function clearPendingRedeemCode(): void {
  try {
    sessionStorage.removeItem(PENDING_REDEEM_CODE_KEY)
  } catch {
    /* ignore */
  }
}

function formatExpiry(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
}

export default function Redeem() {
  useDocumentMeta(
    'Redeem a code',
    'Activate Pro or Teams access on CirqetAI by redeeming a promo code.',
  )
  const { user, loading: authLoading } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()

  // Two paths can prefill the code:
  //   1. sessionStorage handoff (post-signup, primary path).
  //   2. URL params ?code=X&autorun=1 (legacy / shareable links).
  // sessionStorage wins because it's the path that survives /signup ↔
  // /redeem hops without depending on URL preservation.
  const stashedCode = readPendingRedeemCode()
  const urlCode = (params.get('code') || '').trim()
  const initialCode = (stashedCode || urlCode || '').trim()
  // Auto-run if EITHER path provided a code: a stashed code means the
  // user came back from signup, a URL `?autorun=1` is the explicit
  // direct-link path. Plain `/redeem?code=X` (no autorun, no stash)
  // just prefills without firing — preserves legacy shareable URLs
  // that intend to let the user click "Activate" themselves.
  const shouldAutorun = !!stashedCode || params.get('autorun') === '1'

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

    // Logged-out: bounce to /signup with the code stashed. We use BOTH
    // a sessionStorage handoff (primary — survives any URL mangling)
    // AND `?redirect=/redeem&code=...` URL params (so Signup can route
    // back here without the stash if storage is unavailable). The
    // post-signup remount of /redeem reads either source and auto-fires.
    if (!user) {
      try {
        sessionStorage.setItem(PENDING_REDEEM_CODE_KEY, trimmed)
      } catch {
        /* ignore */
      }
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
        navigate('/explore', { replace: true })
      }, SUCCESS_REDIRECT_DELAY_MS)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not redeem code.')
    } finally {
      setSubmitting(false)
    }
  }

  // Auto-submit on mount when we have a code waiting (sessionStorage
  // stash from a pre-signup attempt, or `?autorun=1` from a direct link).
  // Guards:
  //   - authLoading: don't fire before we know who the user is, or
  //     submitCode would see user=null and bounce right back to /signup.
  //   - user: the autorun must run as the logged-in user. If the user
  //     state hasn't propagated yet (e.g. signUp setUser hasn't been
  //     committed by React in this render), wait for the next render.
  //     The effect re-fires when `user` becomes truthy.
  //   - autorunFiredRef: one-shot per mount.
  // We drain the sessionStorage stash here so a refresh after success
  // doesn't re-attempt (would land on "Already redeemed").
  useEffect(() => {
    if (authLoading) return
    if (!user) return
    if (!shouldAutorun) return
    if (!initialCode) return
    if (autorunFiredRef.current) return
    autorunFiredRef.current = true
    clearPendingRedeemCode()
    void submitCode(initialCode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user, shouldAutorun, initialCode])

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    void submitCode(code)
  }

  // PCB-theme shell, same as the rest of the public site. The page is an
  // action, not a route-guard target, so logged-in users see the same UI.
  return (
    <PcbPage>
      <section className="pcb-section pcb-section--flush">
        <div className="pcb-shell pcb-redeem-inner">
          <p className="pcb-label">Redeem</p>
          <h1 className="pcb-section-title">Redeem a code</h1>
          <p className="pcb-section-body">
            {user
              ? 'Enter your code to activate Pro or Teams access on this account.'
              : 'Enter your code. We’ll create a free account and apply it in one step.'}
          </p>

          <form className="pcb-redeem-card" onSubmit={onSubmit} noValidate>
            <label className="pcb-redeem-label" htmlFor="redeem-code">
              Code
            </label>
            <input
              id="redeem-code"
              className="pcb-redeem-input"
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

            {success ? (
              <div className="pcb-redeem-success" role="status">
                <strong>✓ {success}</strong>
                <span className="pcb-redeem-success-sub">Redirecting…</span>
              </div>
            ) : error ? (
              <p className="pcb-redeem-error" role="alert">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              className="pcb-btn pcb-btn--primary pcb-redeem-submit"
              disabled={submitting || !!success}
            >
              {success ? 'Activated' : submitting ? 'Activating…' : user ? 'Activate' : 'Continue'}
            </button>

            <p className="pcb-redeem-foot">
              {user ? (
                <Link to="/profile">Back to profile</Link>
              ) : (
                <>
                  Already have an account? <Link to="/login">Sign in</Link>
                </>
              )}
            </p>
          </form>
        </div>
      </section>
    </PcbPage>
  )
}
