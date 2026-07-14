/**
 * Client for the password-reset flow. Both endpoints are anonymous (the user
 * forgot their password) so no credentials are needed. forgot-password always
 * resolves the same way — the returned message never reveals whether the email
 * has an account.
 */

export async function forgotPassword(email: string): Promise<string> {
  const res = await fetch('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  const body = await res.json().catch(() => ({}))
  return (
    (typeof body?.message === 'string' && body.message) ||
    'If that email has an account, a reset link is on its way.'
  )
}

export async function resetPassword(token: string, password: string): Promise<string> {
  const res = await fetch('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const detail = typeof body?.detail === 'string' ? body.detail : `Reset failed (${res.status})`
    throw new Error(detail)
  }
  return (typeof body?.message === 'string' && body.message) || 'Your password has been reset.'
}
