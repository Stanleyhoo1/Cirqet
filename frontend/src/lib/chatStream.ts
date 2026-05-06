/**
 * SSE client for /api/chat/sessions and /api/chat/sessions/{id}/messages.
 *
 * Both endpoints stream the same event types after an initial `session_created`
 * event for new sessions:
 *
 *   { type: 'session_created', session: {...} }   // new sessions only
 *   { type: 'text', delta: '...' }                 // assistant text chunk
 *   { type: 'tool_call_start', name, arguments }  // model invoked a tool
 *   { type: 'tool_result', name, result }         // tool returned
 *   { type: 'assistant_done' }                    // model finished this turn
 *   { type: 'persisted', messages, session_updated_at, session_title }
 *   { type: 'error', message }
 */
import type { ChatKind, ChatMessage, ChatSessionSummary } from './chat'

export type StreamEvent =
  | { type: 'session_created'; session: ChatSessionSummary }
  | { type: 'text'; delta: string }
  | { type: 'tool_call_start'; name: string; arguments: Record<string, unknown> }
  | { type: 'tool_result'; name: string; result: unknown }
  | { type: 'assistant_done' }
  | { type: 'persisted'; messages: ChatMessage[]; session_updated_at: string; session_title: string }
  | { type: 'error'; message: string }

interface StreamArgs {
  body: unknown
  url: string
  signal?: AbortSignal
  onEvent: (event: StreamEvent) => void
}

async function streamSSE({ body, url, signal, onEvent }: StreamArgs): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(body),
    signal,
  })

  if (!res.ok || !res.body) {
    let detail = `Stream failed (${res.status})`
    try {
      const data = await res.json()
      if (typeof data?.detail === 'string') detail = data.detail
    } catch { /* ignore */ }
    throw new Error(detail)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })

    // Each SSE event is separated by a blank line.
    let sep: number
    while ((sep = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, sep)
      buffer = buffer.slice(sep + 2)
      const dataLines = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
      const dataStr = dataLines.join('\n')
      if (!dataStr) continue
      try {
        const parsed = JSON.parse(dataStr) as StreamEvent
        onEvent(parsed)
      } catch (e) {
        console.warn('SSE parse error', e, dataStr)
      }
    }
  }
}

export function streamCreateSession(args: {
  kind: ChatKind
  message: string
  /** Structured kickoff payload for /app/build forms. When present and
   *  kind="build", the backend skips the LLM for the first turn and runs
   *  build_bom directly with these args. */
  build_payload?: Record<string, unknown>
  signal?: AbortSignal
  onEvent: (event: StreamEvent) => void
}): Promise<void> {
  return streamSSE({
    url: '/api/chat/sessions',
    body: {
      kind: args.kind,
      message: args.message,
      ...(args.build_payload ? { build_payload: args.build_payload } : {}),
    },
    signal: args.signal,
    onEvent: args.onEvent,
  })
}

export function streamSendMessage(args: {
  sessionId: number
  message: string
  signal?: AbortSignal
  onEvent: (event: StreamEvent) => void
}): Promise<void> {
  return streamSSE({
    url: `/api/chat/sessions/${args.sessionId}/messages`,
    body: { message: args.message },
    signal: args.signal,
    onEvent: args.onEvent,
  })
}
