import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchMyAccess, type MyAccessResponse } from '../lib/codes'
import './tierExpiryBanner.css'

/**
 * Slim banner shown beneath the navbar inside the authenticated app.
 *
 * Two states it actually renders for:
 *   - "expiring soon": tier != free AND days_remaining ≤ 7 → dismissible
 *     for the current browser session only (sessionStorage flag), so the
 *     user sees it again on a fresh tab.
 *   - "expired": tier was non-free, days_remaining ≤ 0 (or the backend
 *     already downgraded them and they came in via /redeem). NOT
 *     dismissible — the message is informational and the only action is
 *     "Upgrade".
 *
 * Free users with no expiry get nothing rendered. The banner is
 * non-blocking — it doesn't gate any other UI. If the /codes/my-access
 * fetch fails (e.g. user not authenticated) we render nothing, since the
 * banner is on every authenticated page.
 */

const DISMISS_KEY = 'cirqet_tier_expiry_banner_dismissed'
/** Granularity matters less than what's shown in the message — a user
 *  can dismiss within a single session, but a fresh tab brings the
 *  banner back so they don't lose track of their trial. */
function isDismissedThisSession(): boolean {
  try {
    return sessionStorage.getItem(DISMISS_KEY) === '1'
  } catch {
    return false
  }
}
function markDismissed(): void {
  try {
    sessionStorage.setItem(DISMISS_KEY, '1')
  } catch {
    /* private mode — fine */
  }
}

export default function TierExpiryBanner() {
  const [data, setData] = useState<MyAccessResponse | null>(null)
  const [dismissed, setDismissed] = useState<boolean>(isDismissedThisSession)
  const [error, setError] = useState<boolean>(false)

  useEffect(() => {
    let cancelled = false
    fetchMyAccess()
      .then((r) => {
        if (!cancelled) setData(r)
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (error || !data) return null
  if (data.tier === 'free') {
    // No active trial → nothing to show. (We don't surface "your access
    // ended on Jan 5" once the backend downgrades them — only the
    // expired-mid-session case below.)
    return null
  }

  const days = data.days_remaining ?? null
  const isExpired = days != null && days <= 0
  const isExpiringSoon = days != null && days > 0 && days <= 7

  if (!isExpired && !isExpiringSoon) return null
  if (isExpiringSoon && dismissed) return null
  // Expired bypasses dismissal — the "trial has ended" message is the
  // primary signal that the UI's affordances changed; user can't dismiss.

  return (
    <div
      className={`tier-banner${isExpired ? ' is-expired' : ''}`}
      role={isExpired ? 'alert' : 'status'}
    >
      <span className="tier-banner-icon" aria-hidden="true">
        ⏳
      </span>
      <span className="tier-banner-text">
        {isExpired ? (
          <>
            <strong>Your {data.tier === 'pro' ? 'Pro' : 'Teams'} trial has ended.</strong> You're
            now on the free plan.
          </>
        ) : (
          <>
            Your {data.tier === 'pro' ? 'Pro' : 'Teams'} access expires in{' '}
            <strong>
              {days} day{days === 1 ? '' : 's'}
            </strong>
            .
          </>
        )}
      </span>
      <Link to="/pricing" className="tier-banner-cta">
        {isExpired ? 'Upgrade to Pro →' : 'Upgrade to keep access →'}
      </Link>
      {!isExpired ? (
        <button
          type="button"
          className="tier-banner-dismiss"
          onClick={() => {
            markDismissed()
            setDismissed(true)
          }}
          aria-label="Dismiss"
        >
          ×
        </button>
      ) : null}
    </div>
  )
}
