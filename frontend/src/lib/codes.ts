/**
 * User-facing API client for the promo-code system.
 *
 * Admin code endpoints live in `lib/adminApi.ts` — they need the admin
 * cookie. The two endpoints here piggyback on the regular auth cookie.
 */

export type TierName = 'free' | 'pro' | 'teams'

export interface RedeemCodeResponse {
  tier: TierName
  expires_at: string
  message: string
}

export interface MyAccessResponse {
  tier: TierName
  expires_at: string | null
  days_remaining: number | null
}

async function jsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (typeof body?.detail === 'string') msg = body.detail
    } catch {
      /* non-JSON — keep generic message */
    }
    throw new Error(msg)
  }
  return (await res.json()) as T
}

export async function redeemCode(code: string): Promise<RedeemCodeResponse> {
  const res = await fetch('/api/codes/redeem', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  })
  return jsonOrThrow<RedeemCodeResponse>(res)
}

export async function fetchMyAccess(): Promise<MyAccessResponse> {
  const res = await fetch('/api/codes/my-access', { credentials: 'include' })
  return jsonOrThrow<MyAccessResponse>(res)
}
