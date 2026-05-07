/**
 * Admin API client — every fetch goes through this wrapper so the
 * `X-Admin-Key` header is attached automatically.
 *
 * The key is read from `import.meta.env.VITE_ADMIN_SECRET_KEY` and is
 * therefore visible to anyone who pulls the JS bundle. That's intentional
 * for a single-tenant private beta — pair it with `VITE_ADMIN_PATH` so a
 * leaked URL on its own doesn't grant access. Treat the value as you would
 * a deploy secret and rotate it on any frontend rotation.
 *
 * Any 403 response sets a module-level "access denied" flag and notifies
 * subscribers via `useSyncExternalStore` so the gate can render its
 * minimal "Access denied" screen without page-by-page state plumbing.
 */

const ADMIN_KEY: string = (import.meta.env.VITE_ADMIN_SECRET_KEY as string | undefined) ?? ''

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

/**
 * Fetch wrapper: prepends `/api`, attaches credentials and the admin
 * header, and trips the access-denied flag on 403. Caller still gets the
 * Response — they're free to read the body, parse JSON, or check `ok`.
 */
export async function adminFetch(
  url: string,
  options: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(options.headers ?? {})
  headers.set('X-Admin-Key', ADMIN_KEY)
  // Don't clobber an explicit JSON content-type already supplied by the
  // caller; only set it when we're sending a body without one.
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

  if (res.status === 403 && !accessDenied) {
    accessDenied = true
    notify()
  }
  return res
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
 * (CSV exports). Reuses `adminFetch` so the auth header is attached, then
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
