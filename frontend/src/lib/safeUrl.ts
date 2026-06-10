/** Guard against `javascript:` / `data:` / other non-web schemes sneaking
 * into href/src attributes. Supplier APIs and LLM tool results feed URLs
 * straight into the UI, and that data isn't trustworthy — a poisoned
 * catalog row must not become a script-executing link.
 *
 * Returns the URL when it parses as http(s), otherwise undefined. */
export function safeUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined
  try {
    const parsed = new URL(url, window.location.origin)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return url
  } catch {
    // fall through — unparseable URLs are dropped
  }
  return undefined
}
