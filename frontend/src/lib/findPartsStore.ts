/**
 * Module-level store for the in-flight Project-Builder "find parts" call.
 *
 * The Builder used to hold this state locally — when the user navigated to a
 * different tab mid-request, the Builder unmounted and the result was thrown
 * away. Storing it here outside React keeps the fetch alive across mounts and
 * the result is waiting when the user comes back.
 *
 * Lifecycle:
 *   startFindParts({...})    → status='pending' (subscribers notified)
 *   fetch resolves           → status='done', build + errors populated
 *   fetch fails              → status='error', error populated
 *   clearFindParts()         → reset (and abort if still pending)
 */

export type Urgency = 'urgent' | 'standard' | 'flexible'

export interface ComponentItem {
  type: string
  specs: Record<string, unknown>
  required: boolean
  quantity: number
  role?: string | null
}

export interface PartOption {
  provider: string
  title: string
  manufacturer?: string | null
  manufacturer_part_number?: string | null
  supplier_part_number?: string | null
  unit_price?: number | null
  min_order_qty?: number | null
  price_currency?: string | null
  in_stock_quantity?: number | null
  product_url?: string | null
  image_url?: string | null
  datasheet_url?: string | null
}

export interface ComponentBuild {
  component_type: string
  specs: Record<string, unknown>
  required: boolean
  role?: string | null
  quantity: number
  selected: PartOption | null
  alternatives: PartOption[]
  selection_reason?: string | null
}

export interface CompatibilityIssue {
  severity: 'error' | 'warn' | 'info'
  components: number[]
  message: string
}

export interface CompatibilityReport {
  summary: string
  issues: CompatibilityIssue[]
  /** Set after a manual swap to flag that the report describes the
   *  pre-swap selections and may no longer be accurate. */
  stale?: boolean
}

export interface FindPartsRun {
  /** Monotonic id; lets callers tell whether the in-flight run was replaced. */
  key: number
  status: 'pending' | 'done' | 'error'
  build: ComponentBuild[] | null
  errors: string[]
  compatibility: CompatibilityReport | null
  error: string | null
  startedAt: number
}

let current: FindPartsRun | null = null
let abortController: AbortController | null = null
let nextKey = 1
const subscribers = new Set<() => void>()

function notify(): void {
  for (const fn of subscribers) fn()
}

export function subscribe(fn: () => void): () => void {
  subscribers.add(fn)
  return () => {
    subscribers.delete(fn)
  }
}

/** Returns the same reference until the run mutates so `useSyncExternalStore`
 *  can short-circuit re-renders correctly. */
export function getFindPartsRun(): FindPartsRun | null {
  return current
}

export interface StartFindPartsArgs {
  components: ComponentItem[]
  urgency: Urgency
  bulkPurchase: boolean
  /** When set, the backend will append the find-parts result to this chat
   *  session as a synthetic `find_parts` tool turn. Lets the chat view
   *  re-render the same PartCards on reload without an extra round-trip. */
  sessionId?: number | null
  /** Optional hook so callers can persist the final state (e.g. into
   *  sessionStorage) the moment the run resolves, without having to subscribe. */
  onComplete?: (run: FindPartsRun) => void
}

export function startFindParts(args: StartFindPartsArgs): number {
  // Cancel any previous in-flight run before starting a new one.
  if (abortController) abortController.abort()
  abortController = new AbortController()

  const key = nextKey++
  current = {
    key,
    status: 'pending',
    build: null,
    errors: [],
    compatibility: null,
    error: null,
    startedAt: Date.now(),
  }
  notify()

  const ctrl = abortController
  void (async () => {
    try {
      const res = await fetch('/api/find-parts', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          components: args.components,
          urgency: args.urgency,
          bulk_purchase: args.bulkPurchase,
          ...(args.sessionId != null ? { session_id: args.sessionId } : {}),
        }),
        signal: ctrl.signal,
      })
      if (!res.ok) {
        let detail = `Find parts failed (${res.status})`
        try {
          const body = await res.json()
          if (typeof body?.detail === 'string') detail = body.detail
        } catch {
          /* ignore */
        }
        throw new Error(detail)
      }
      const data = (await res.json()) as {
        build: ComponentBuild[]
        errors: string[]
        compatibility?: CompatibilityReport | null
      }

      // Only commit if this run is still the active one (not replaced/aborted).
      if (current && current.key === key) {
        current = {
          ...current,
          status: 'done',
          build: Array.isArray(data.build) ? data.build : [],
          errors: Array.isArray(data.errors) ? data.errors : [],
          compatibility: data.compatibility ?? null,
        }
        notify()
        args.onComplete?.(current)
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      if (current && current.key === key) {
        current = {
          ...current,
          status: 'error',
          error: err instanceof Error ? err.message : 'Could not find parts.',
        }
        notify()
        args.onComplete?.(current)
      }
    }
  })()

  return key
}

/** Manually populate the store from a previous run (e.g. sessionStorage hydrate
 *  on first mount). Status will be 'done'. No-op if a pending run is active. */
export function hydrateFindParts(
  build: ComponentBuild[],
  errors: string[] = [],
  compatibility: CompatibilityReport | null = null,
): void {
  if (current && current.status === 'pending') return
  current = {
    key: nextKey++,
    status: 'done',
    build,
    errors,
    compatibility,
    error: null,
    startedAt: Date.now(),
  }
  notify()
}

/** Apply a server-side swap result locally so the Builder re-renders without
 *  refetching. Marks the cached compatibility report stale (swap invalidates
 *  it). */
export function patchFindPartsAfterSwap(
  build: ComponentBuild[],
  compatibility: CompatibilityReport | null,
): void {
  if (!current) return
  current = {
    ...current,
    build,
    compatibility: compatibility
      ? { ...compatibility, stale: true }
      : current.compatibility
        ? { ...current.compatibility, stale: true }
        : null,
  }
  notify()
}

/** Reset the store (e.g. user clicked "Build another"). Aborts any in-flight
 *  request to avoid an unwanted late mutation. */
export function clearFindParts(): void {
  if (abortController) {
    abortController.abort()
    abortController = null
  }
  current = null
  notify()
}
