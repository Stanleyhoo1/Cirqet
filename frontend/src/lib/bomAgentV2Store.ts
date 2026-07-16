/**
 * Module-level store for the in-flight Project-Builder BOM-agent v2 run.
 *
 * Why module-level (not React state):
 *   The Builder component unmounts whenever the user navigates to a
 *   different tab in the app. If the SSE fetch lives in `useState` /
 *   `useRef`, the AbortController gets blown away on unmount and the
 *   server-side run is cancelled — the user comes back to a blank slate.
 *   By holding the run + its log in a module here, the fetch keeps
 *   running across navigations and the result is waiting on return.
 *
 * Lifecycle:
 *   startV2Run(args)  → status='streaming', log starts populating
 *   complete event    → status='done', result populated
 *   error / fetch err → status='error', error populated
 *   clearV2()         → reset (and abort the SSE if still pending)
 *
 * The store snapshots its state into sessionStorage on every change so a
 * full page reload (not just a SPA nav) recovers the most recent finished
 * run. In-flight runs do NOT survive a hard reload — the network request
 * dies with the page, and reusing a "pending" snapshot would lie to the
 * user. Re-hydrate as 'done' if a result exists, otherwise as 'idle'.
 */

import { runBomAgentV2, type BomAgentCompletePayload, type BomAgentEvent } from './bomAgentV2Client'

export interface V2LogEntry {
  /** Maps to the SSE event name (`status`, `component_selected`, ...). */
  kind: BomAgentEvent['event']
  text: string
  severity?: 'info' | 'warn' | 'ok'
}

export interface V2Run {
  /** Monotonic key — lets callers tell whether a stored run was replaced. */
  key: number
  status: 'idle' | 'streaming' | 'done' | 'error'
  log: V2LogEntry[]
  result: BomAgentCompletePayload | null
  error: string | null
  startedAt: number
}

const SESSION_KEY = 'cirqet_bom_agent_v2_run'
const SESSION_TTL_MS = 60 * 60 * 1000 // 1 hour

let current: V2Run | null = null
let abortController: AbortController | null = null
let nextKey = 1
const subscribers = new Set<() => void>()

function notify(): void {
  for (const fn of subscribers) fn()
  // Persist a copy to sessionStorage. Skip while streaming — a half-written
  // run would mislead a hard-reloaded tab into thinking work is in progress
  // when the actual fetch is dead.
  if (!current || current.status === 'streaming') return
  try {
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        ...current,
        _savedAt: Date.now(),
      }),
    )
  } catch {
    /* quota / private mode */
  }
}

/** Hydrate the store from sessionStorage on first import. Only restores
 *  finished runs ('done' / 'error') — never resurrects a stale 'streaming'
 *  entry whose underlying fetch is gone. */
function hydrateFromStorage(): void {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as V2Run & { _savedAt: number }
    if (Date.now() - (parsed._savedAt ?? 0) > SESSION_TTL_MS) return
    if (parsed.status === 'streaming' || parsed.status === 'idle') return
    current = {
      key: parsed.key,
      status: parsed.status,
      log: parsed.log ?? [],
      result: parsed.result ?? null,
      error: parsed.error ?? null,
      startedAt: parsed.startedAt ?? Date.now(),
    }
    if (parsed.key >= nextKey) nextKey = parsed.key + 1
  } catch {
    /* malformed cache — ignore */
  }
}
hydrateFromStorage()

export function subscribe(fn: () => void): () => void {
  subscribers.add(fn)
  return () => {
    subscribers.delete(fn)
  }
}

export function getV2Run(): V2Run | null {
  return current
}

export interface StartV2Args {
  description: string
  constraints?: Record<string, unknown>
}

/** Format an SSE event into a single human-readable log line. Kept here
 *  rather than in the React layer so the formatter is consistent regardless
 *  of which component renders the log. */
function formatEvent(evt: BomAgentEvent): V2LogEntry {
  const d = evt.data
  let text: string
  let severity: V2LogEntry['severity']
  switch (evt.event) {
    case 'status':
      text = String(d.message ?? '')
      break
    case 'component_selected': {
      const role = String(d.role ?? 'component')
      const mpn = String(d.mpn ?? '?')
      const supplier = String(d.supplier ?? '?')
      const price = typeof d.price === 'number' ? `$${d.price.toFixed(2)}` : '-'
      text = `Found ${mpn} for ${role}: ${supplier}, ${price}`
      severity = 'ok'
      break
    }
    case 'component_added': {
      const role = String(d.role ?? 'component')
      const reason = String(d.reason ?? '')
      text = `Added ${role}: ${reason}`
      severity = 'info'
      break
    }
    case 'conflict_found':
      text = String(d.issue ?? 'Conflict found')
      severity = 'warn'
      break
    case 'conflict_resolved':
      text = String(d.action ?? 'Resolved')
      severity = 'ok'
      break
    case 'complete':
      text = `Done. ${(d.bom as unknown[] | undefined)?.length ?? 0} components sourced.`
      severity = 'ok'
      break
    default:
      text = `${evt.event}: ${JSON.stringify(d).slice(0, 120)}`
  }
  return { kind: evt.event, text, severity }
}

export function startV2Run(args: StartV2Args): number {
  // Cancel any previous run before starting fresh.
  if (abortController) abortController.abort()
  abortController = new AbortController()
  const ctrl = abortController

  const key = nextKey++
  current = {
    key,
    status: 'streaming',
    log: [],
    result: null,
    error: null,
    startedAt: Date.now(),
  }
  notify()

  void (async () => {
    try {
      const result = await runBomAgentV2({
        description: args.description,
        constraints: args.constraints,
        signal: ctrl.signal,
        onEvent: (evt) => {
          // Only mutate the run if it's still the active one — a fresh
          // start while this one was mid-stream means we're stale.
          if (!current || current.key !== key) return
          current = { ...current, log: [...current.log, formatEvent(evt)] }
          notify()
        },
      })
      if (current && current.key === key) {
        current = { ...current, status: 'done', result }
        notify()
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      if (current && current.key === key) {
        current = {
          ...current,
          status: 'error',
          error: err instanceof Error ? err.message : 'BOM agent failed.',
        }
        notify()
      }
    } finally {
      if (abortController === ctrl) abortController = null
    }
  })()

  return key
}

/** Replace a slot's `selected` with one of its `alternatives` locally. The
 *  agent already shipped the alternatives in the complete payload, so we
 *  don't need a server round-trip. The displaced selected becomes the
 *  first alternative so the user can swap back. Marks the compatibility
 *  report stale so the UI warns it might no longer reflect the new pick. */
export function swapV2Selection(slotIndex: number, alternativeIndex: number): void {
  if (!current || !current.result) return
  const bom = current.result.bom
  const slot = bom[slotIndex]
  if (!slot || !slot.alternatives) return
  const newSelected = slot.alternatives[alternativeIndex]
  if (!newSelected) return

  const newAlternatives = slot.alternatives.slice()
  newAlternatives.splice(alternativeIndex, 1)
  if (slot.selected) newAlternatives.unshift(slot.selected)

  const newBom = bom.slice()
  newBom[slotIndex] = { ...slot, selected: newSelected, alternatives: newAlternatives }

  // Mark compatibility report stale — its conclusions were drawn against
  // the previous picks and may no longer hold.
  const compat = current.result.compatibility
  const newCompat = compat ? { ...compat, stale: true } : null

  current = {
    ...current,
    result: { ...current.result, bom: newBom, compatibility: newCompat },
  }
  notify()
}

export function clearV2(): void {
  if (abortController) {
    abortController.abort()
    abortController = null
  }
  current = null
  try {
    sessionStorage.removeItem(SESSION_KEY)
  } catch {
    /* ignore */
  }
  notify()
}
