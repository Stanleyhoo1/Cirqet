/**
 * Module-level store for in-flight chat streams.
 *
 * Keeps streaming state alive across React mounts/unmounts so navigating away
 * from /app/my-projects mid-reply doesn't drop the user's request. The Chat
 * component subscribes via useSyncExternalStore and renders whatever is here
 * for the currently active session.
 *
 * Lifecycle for a single message send:
 *   startStream() → in-flight entry with optimistic user msg + 'pending' status
 *   onEvent (text/tool) → mutates streamingText / streamingTools, notifies subs
 *   onEvent (persisted) → stores finalMessages, flips status='done'
 *   Chat (when viewing this session) → merges finalMessages into session,
 *                                       calls dismissStream() to remove entry
 */

import type { ChatKind, ChatMessage } from './chat'
import {
  streamCreateSession,
  streamSendMessage,
  type StreamEvent,
} from './chatStream'

export interface StreamingTool {
  kind: 'call' | 'result'
  name: string
  arguments?: Record<string, unknown>
  result?: unknown
}

export interface ActiveStream {
  /** Stable internal key. Negative until session_created assigns a real id. */
  key: number
  /** Real session id, populated from session_created (or known up front for
   *  send-on-existing-session). */
  sessionId: number | null
  kind: ChatKind
  optimisticUserMessage: string
  streamingText: string
  streamingTools: StreamingTool[]
  status: 'pending' | 'done' | 'error'
  error: string | null
  /** Persisted messages from the `persisted` event. Set once status='done'. */
  finalMessages: ChatMessage[] | null
  finalSessionTitle: string | null
  finalSessionUpdatedAt: string | null
  abortController: AbortController
}

let nextTempKey = -1
const streams = new Map<number, ActiveStream>()
/** Reverse lookup: real sessionId → internal key. */
const sessionToKey = new Map<number, number>()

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

/** Snapshot of the stream for a given real sessionId, or null if none. */
export function getStreamBySession(sessionId: number): ActiveStream | null {
  const key = sessionToKey.get(sessionId)
  if (key == null) return null
  return streams.get(key) ?? null
}

/** Snapshot of the stream by its internal key. Useful for subscribing to a
 *  brand-new session before its sessionId has been assigned. */
export function getStreamByKey(key: number): ActiveStream | null {
  return streams.get(key) ?? null
}

/** Snapshot of all currently-pending streams (for badging the sidebar). */
export function getAllStreams(): ActiveStream[] {
  return Array.from(streams.values())
}

interface StartArgs {
  kind: ChatKind
  message: string
  build_payload?: Record<string, unknown>
  /** When set, send to this existing session. Otherwise creates a new one. */
  sessionId?: number
}

/** Start a new in-flight stream. Returns the internal key so callers can
 *  later dismiss the entry once they've consumed the final messages. */
export function startStream(args: StartArgs): number {
  const key = nextTempKey--
  const ctrl = new AbortController()
  const stream: ActiveStream = {
    key,
    sessionId: args.sessionId ?? null,
    kind: args.kind,
    optimisticUserMessage: args.message,
    streamingText: '',
    streamingTools: [],
    status: 'pending',
    error: null,
    finalMessages: null,
    finalSessionTitle: null,
    finalSessionUpdatedAt: null,
    abortController: ctrl,
  }
  streams.set(key, stream)
  if (args.sessionId != null) sessionToKey.set(args.sessionId, key)
  notify()

  // Replace-on-write: every mutation produces a new ActiveStream object so
  // useSyncExternalStore's reference check sees a change and React re-renders.
  const update = (patch: Partial<ActiveStream>) => {
    const prev = streams.get(key)
    if (!prev) return
    streams.set(key, { ...prev, ...patch })
    notify()
  }

  const onEvent = (evt: StreamEvent) => {
    const prev = streams.get(key)
    if (!prev) return
    switch (evt.type) {
      case 'session_created':
        sessionToKey.set(evt.session.id, key)
        update({ sessionId: evt.session.id })
        break
      case 'text':
        update({ streamingText: prev.streamingText + evt.delta })
        break
      case 'tool_call_start':
        update({
          streamingTools: [
            ...prev.streamingTools,
            { kind: 'call', name: evt.name, arguments: evt.arguments },
          ],
        })
        break
      case 'tool_result':
        update({
          streamingTools: [
            ...prev.streamingTools,
            { kind: 'result', name: evt.name, result: evt.result },
          ],
        })
        break
      case 'persisted':
        update({
          finalMessages: evt.messages,
          finalSessionTitle: evt.session_title,
          finalSessionUpdatedAt: evt.session_updated_at,
          status: 'done',
        })
        break
      case 'error':
        update({ error: evt.message, status: 'error' })
        break
    }
  }

  const promise =
    args.sessionId != null
      ? streamSendMessage({
          sessionId: args.sessionId,
          message: args.message,
          signal: ctrl.signal,
          onEvent,
        })
      : streamCreateSession({
          kind: args.kind,
          message: args.message,
          build_payload: args.build_payload,
          signal: ctrl.signal,
          onEvent,
        })

  promise
    .then(() => {
      const s = streams.get(key)
      if (s && s.status === 'pending') {
        // Stream closed without a `persisted` event — treat as done so the
        // UI doesn't hang on the thinking animation. finalMessages stays
        // null; the Chat will refetch the session on next view.
        streams.set(key, { ...s, status: 'done' })
        notify()
      }
    })
    .catch((err: Error) => {
      if (err.name === 'AbortError') return
      const s = streams.get(key)
      if (s) {
        streams.set(key, {
          ...s,
          error: err.message || 'Stream failed.',
          status: 'error',
        })
        notify()
      }
    })

  return key
}

/** Remove an entry once the consumer has merged finalMessages. */
export function dismissStream(key: number): void {
  const s = streams.get(key)
  if (!s) return
  if (s.sessionId != null) sessionToKey.delete(s.sessionId)
  streams.delete(key)
  notify()
}

/** Abort + remove. Called when the user explicitly cancels (not on unmount). */
export function abortStream(key: number): void {
  const s = streams.get(key)
  if (!s) return
  s.abortController.abort()
  dismissStream(key)
}
