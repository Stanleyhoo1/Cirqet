/**
 * Admin API client. The admin panel authenticates by calling
 * `/api/admin/auth/login` with the shared password from `.env`; the backend
 * sets a 2-hour httpOnly cookie (`cirqet_admin`). Every request below just
 * needs `credentials: 'include'` so the cookie rides along — there's no
 * key in the JS bundle anymore.
 *
 * 401/403 responses still trip a module-level "access denied" flag and
 * notify subscribers via `useSyncExternalStore` so the layout can drop the
 * panel and re-render the login form. The flag is cleared on a fresh
 * successful login (`resetAccessDenied`).
 */

let accessDenied = false
const subscribers = new Set<() => void>()

function notify(): void {
  for (const fn of subscribers) fn()
}

export function subscribeAccessDenied(fn: () => void): () => void {
  subscribers.add(fn)
  return () => {
    subscribers.delete(fn)
  }
}

export function getAccessDenied(): boolean {
  return accessDenied
}

/** Called by the layout right after a successful login so previous
 *  401s don't keep us pinned on the "access denied" screen. */
export function resetAccessDenied(): void {
  if (!accessDenied) return
  accessDenied = false
  notify()
}

/**
 * Fetch wrapper: prepends `/api`, attaches credentials, and trips the
 * access-denied flag on 401/403. Caller still gets the Response — they're
 * free to read the body, parse JSON, or check `ok`.
 */
export async function adminFetch(
  url: string,
  options: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(options.headers ?? {})
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const fullUrl = url.startsWith('/api/') || /^https?:\/\//.test(url)
    ? url
    : `/api${url.startsWith('/') ? '' : '/'}${url}`

  const res = await fetch(fullUrl, {
    ...options,
    credentials: 'include',
    headers,
  })

  if ((res.status === 401 || res.status === 403) && !accessDenied) {
    accessDenied = true
    notify()
  }
  return res
}

export interface AdminAuditEntry {
  id: number
  created_at: string
  action: string
  target_type: string | null
  target_id: string | null
  detail: Record<string, unknown> | null
  ip: string | null
}

export interface AdminAuditResponse {
  entries: AdminAuditEntry[]
  total_count: number
  page: number
  page_size: number
  total_pages: number
}

/** Read-only fetch of the append-only admin audit log. */
export async function fetchAudit(page = 1, pageSize = 50): Promise<AdminAuditResponse> {
  return adminFetchJson<AdminAuditResponse>(
    `/admin/audit?page=${page}&page_size=${pageSize}`,
  )
}

/** Helper for the common "GET → JSON, throw on non-OK" pattern. */
export async function adminFetchJson<T = unknown>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const res = await adminFetch(url, options)
  if (!res.ok) {
    throw new Error(`Request failed (${res.status})`)
  }
  return (await res.json()) as T
}

/**
 * Trigger a file download for an admin endpoint that returns a stream
 * (CSV exports). Reuses `adminFetch` so the cookie is attached, then
 * blob-converts and clicks a hidden anchor. Filename comes from the
 * Content-Disposition header when present, falling back to `defaultName`.
 */
export async function adminDownload(
  url: string,
  defaultName: string,
): Promise<void> {
  const res = await adminFetch(url)
  if (!res.ok) throw new Error(`Download failed (${res.status})`)

  const cd = res.headers.get('Content-Disposition') || ''
  const match = /filename="?([^"]+)"?/.exec(cd)
  const filename = match?.[1] || defaultName

  const blob = await res.blob()
  const objectUrl = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = objectUrl
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(objectUrl)
}
