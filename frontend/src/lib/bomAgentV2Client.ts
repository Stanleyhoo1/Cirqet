/**
 * Client for POST /api/find-parts-v2 — the agentic BOM-generation SSE
 * endpoint. EventSource only supports GET, so we POST with `fetch`, read
 * the response body as a stream, and parse SSE frames manually.
 *
 * Frame format (matches the server's `_format_sse`):
 *
 *   event: <name>
 *   data: <json single line>
 *   <blank>
 *
 * Multi-line `data:` is *not* supported here — the server emits one line
 * per frame, so the parser stays trivial.
 */

import type { CompatibilityReport, PartOption } from './findPartsStore'

export interface BomAgentEvent {
  /** Event name from the server (`status`, `component_selected`, etc.). */
  event: string
  /** Decoded JSON payload — shape depends on the event. */
  data: Record<string, unknown>
}

export interface BomAgentSlot {
  component_type: string
  role: string | null
  required: boolean
  quantity: number
  selected: PartOption | null
  alternatives: PartOption[]
  selection_reason: string | null
  /** True when the agent inserted this slot itself (opportunistic
   *  addition or interface bridge). */
  auto_added: boolean
  auto_added_reason: string | null
  criticality_rank?: number
}

export interface BomAgentCompletePayload {
  build_id: string
  bom: BomAgentSlot[]
  compatible: boolean
  warnings: string[]
  compatibility: CompatibilityReport | null
  /** Backend bookkeeping — how many chat-completions requests this run
   *  used. Optional; only the v2 dev tools display it. */
  llm_calls?: number
  /** ID of the ChatSession the backend persisted this run into. Lets the
   *  Builder render a "Continue refining in chat →" button. Null when
   *  persistence failed or the run produced an empty BOM. */
  session_id?: number | null
}

export interface RunBomAgentArgs {
  description: string
  constraints?: Record<string, unknown>
  signal?: AbortSignal
  onEvent: (evt: BomAgentEvent) => void
}

/** Run the agent. Resolves with the `complete` payload (or rejects on
 *  network error / explicit `error` event). All intermediate events are
 *  delivered through `onEvent` — callers don't have to subscribe to the
 *  raw stream themselves. */
export async function runBomAgentV2(args: RunBomAgentArgs): Promise<BomAgentCompletePayload> {
  const res = await fetch('/api/find-parts-v2', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      project_description: args.description,
      constraints: args.constraints ?? null,
    }),
    signal: args.signal,
  })

  if (!res.ok || !res.body) {
    let detail = `BOM agent failed (${res.status})`
    try {
      const body = await res.json()
      if (typeof body?.detail === 'string') detail = body.detail
    } catch {
      /* fall through with status text */
    }
    throw new Error(detail)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finalPayload: BomAgentCompletePayload | null = null
  let agentError: string | null = null

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })

    // SSE frames are delimited by a blank line — split on \n\n and keep
    // the trailing partial frame in the buffer for the next read.
    let sep = buffer.indexOf('\n\n')
    while (sep !== -1) {
      const frame = buffer.slice(0, sep)
      buffer = buffer.slice(sep + 2)
      sep = buffer.indexOf('\n\n')

      const lines = frame.split('\n')
      let eventName = 'message'
      let dataLine = ''
      for (const line of lines) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLine = line.slice(5).trim()
      }
      if (!dataLine) continue

      let parsed: Record<string, unknown>
      try {
        parsed = JSON.parse(dataLine)
      } catch {
        // Skip malformed frames — better to keep streaming than blow up
        // the whole run on one bad event.
        continue
      }

      if (eventName === 'error') {
        agentError = String(parsed.message ?? 'agent error')
        // Drain the rest of the stream then throw — keeps the connection
        // tidy and avoids a "dangling reader" warning.
        continue
      }

      args.onEvent({ event: eventName, data: parsed })

      if (eventName === 'complete') {
        finalPayload = parsed as unknown as BomAgentCompletePayload
      }
    }
  }

  if (agentError) throw new Error(agentError)
  if (!finalPayload) throw new Error('BOM agent ended without a `complete` event')
  return finalPayload
}
