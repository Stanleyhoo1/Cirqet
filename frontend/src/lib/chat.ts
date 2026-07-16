/**
 * Typed client for the /api/chat/* endpoints (Phase 1, non-streaming).
 */
import type { SchematicResult } from './schematic'

export type ChatKind = 'search' | 'build'
export type MessageRole = 'user' | 'assistant' | 'tool' | 'system'

export interface ChatMessage {
  id: number
  role: MessageRole
  content: string
  payload?: Record<string, unknown> | null
  created_at: string
}

export interface ChatSessionSummary {
  id: number
  /** Opaque URL-safe identifier — what ?session= links carry. */
  public_id: string
  kind: ChatKind
  title: string
  created_at: string
  updated_at: string
  message_count: number
  preview: string | null
}

export interface ChatSessionFull {
  id: number
  /** Opaque URL-safe identifier — what ?session= links carry. */
  public_id: string
  kind: ChatKind
  title: string
  created_at: string
  updated_at: string
  messages: ChatMessage[]
  /** Cached schematic netlist, present once generated for this build. */
  schematic?: SchematicResult | null
}

export interface ChatSessionListResponse {
  sessions: ChatSessionSummary[]
  next_cursor: string | null
}

interface SendMessageResponse {
  new_messages: ChatMessage[]
}

export interface HistoryImportResult {
  imported: number
  skipped: number
}

export class ChatApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ChatApiError'
    this.status = status
  }
}

async function jsonRequest<T>(input: RequestInfo, init?: RequestInit): Promise<T> {
  const res = await fetch(input, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  if (!res.ok) {
    let detail = `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (typeof body?.detail === 'string') detail = body.detail
    } catch { /* ignore */ }
    throw new ChatApiError(detail, res.status)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export async function listSessions(opts: {
  kind?: ChatKind
  cursor?: string
  limit?: number
}): Promise<ChatSessionListResponse> {
  const params = new URLSearchParams()
  if (opts.kind) params.set('kind', opts.kind)
  if (opts.cursor) params.set('cursor', opts.cursor)
  if (opts.limit) params.set('limit', String(opts.limit))
  const qs = params.toString()
  return jsonRequest<ChatSessionListResponse>(`/api/chat/sessions${qs ? `?${qs}` : ''}`)
}

export async function getSession(ref: number | string): Promise<ChatSessionFull> {
  // The backend resolves either the opaque public_id (from a URL) or the
  // numeric id (internal state / legacy links).
  return jsonRequest<ChatSessionFull>(`/api/chat/sessions/${encodeURIComponent(ref)}`)
}

/** The token to put in a ?session= URL for a session we only know by
 *  numeric id. Falls back to the raw id (still accepted by every reader)
 *  if the lookup fails — a link is better than no link. */
export async function sessionUrlToken(id: number): Promise<string> {
  try {
    const s = await getSession(id)
    return s.public_id || String(id)
  } catch {
    return String(id)
  }
}

export async function createSession(args: {
  kind: ChatKind
  message: string
  build_payload?: Record<string, unknown>
}): Promise<ChatSessionFull> {
  return jsonRequest<ChatSessionFull>('/api/chat/sessions', {
    method: 'POST',
    body: JSON.stringify(args),
  })
}

export async function sendMessage(sessionId: number, message: string): Promise<SendMessageResponse> {
  return jsonRequest<SendMessageResponse>(`/api/chat/sessions/${sessionId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ message }),
  })
}

export async function deleteSession(id: number): Promise<void> {
  await jsonRequest<void>(`/api/chat/sessions/${id}`, { method: 'DELETE' })
}

export async function renameSession(id: number, title: string): Promise<ChatSessionSummary> {
  return jsonRequest<ChatSessionSummary>(`/api/chat/sessions/${id}/rename`, {
    method: 'POST',
    body: JSON.stringify({ title }),
  })
}

export interface LegacyHistoryEntry {
  query: string
  timestamp: number
  result_count?: number
  kind?: ChatKind
}

export interface FindPartsSwapResult {
  build: Array<Record<string, unknown>>
  errors: string[]
  compatibility: {
    summary?: string
    issues?: Array<{ severity: string; components: number[]; message: string }>
    stale?: boolean
  } | null
  tool_call_id: string
}

export async function swapFindPartsSelection(
  sessionId: number,
  componentIndex: number,
  alternativeIndex: number,
): Promise<FindPartsSwapResult> {
  return jsonRequest<FindPartsSwapResult>(
    `/api/chat/sessions/${sessionId}/find-parts/swap`,
    {
      method: 'POST',
      body: JSON.stringify({
        component_index: componentIndex,
        alternative_index: alternativeIndex,
      }),
    },
  )
}

export async function importLegacyHistory(entries: LegacyHistoryEntry[]): Promise<HistoryImportResult> {
  return jsonRequest<HistoryImportResult>('/api/chat/import', {
    method: 'POST',
    body: JSON.stringify({
      entries: entries.map((e) => ({
        query: e.query,
        timestamp: e.timestamp,
        result_count: e.result_count ?? 0,
        kind: e.kind ?? 'search',
      })),
    }),
  })
}
