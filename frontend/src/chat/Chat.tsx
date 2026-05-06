import {
  KeyboardEvent,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  deleteSession as apiDeleteSession,
  getSession,
  listSessions,
  type ChatKind,
  type ChatMessage,
  type ChatSessionFull,
  type ChatSessionSummary,
} from '../lib/chat'
import {
  streamCreateSession,
  streamSendMessage,
  type StreamEvent,
} from '../lib/chatStream'
import ComponentDetailModal, {
  type PartDetail,
} from '../components/parts/ComponentDetailModal'
import './chat.css'


/* ------------------------------------------------------------------------ */
/* Helpers                                                                   */
/* ------------------------------------------------------------------------ */
function formatRelative(iso: string): string {
  const ts = new Date(iso).getTime()
  const diff = Date.now() - ts
  const min = 60_000, hour = 60 * min, day = 24 * hour
  if (diff < min) return 'just now'
  if (diff < hour) return `${Math.floor(diff / min)}m`
  if (diff < day) return `${Math.floor(diff / hour)}h`
  if (diff < 7 * day) return `${Math.floor(diff / day)}d`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

const TrashSVG = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 7h16" />
    <path d="M10 11v6M14 11v6" />
    <path d="M6 7v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7" />
  </svg>
)

const PlusSVG = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
)

/* ------------------------------------------------------------------------ */
/* Tool result rendering                                                     */
/* ------------------------------------------------------------------------ */
function ToolResultCards({
  name,
  result,
  onSelectPart,
}: {
  name: string
  result: unknown
  onSelectPart: (part: PartDetail) => void
}) {
  if (name === 'search_components' && result && typeof result === 'object') {
    const r = result as { results?: Array<Record<string, unknown>>; count?: number }
    const results = Array.isArray(r.results) ? r.results : []
    return (
      <div className="chat-tool-results">
        <div className="chat-tool-results-summary">{results.length} part{results.length === 1 ? '' : 's'} found</div>
        {results.slice(0, 6).map((row, i) => {
          const best = (row.best as Record<string, unknown> | null) ?? null
          const price = best?.price as number | null | undefined
          return (
            <button
              key={`${row.id ?? i}`}
              type="button"
              className="chat-tool-card"
              onClick={() => onSelectPart(row as PartDetail)}
            >
              <div>
                <div className="chat-tool-card-title">{(row.mpn as string) || (row.id as string) || '—'}</div>
                <div className="chat-tool-card-meta">
                  {(row.manufacturer as string) || ''}
                  {best?.supplier ? ` · ${best.supplier}` : ''}
                  {row.category ? ` · ${row.category}` : ''}
                </div>
              </div>
              <div className="chat-tool-card-price">{price != null ? `$${price.toFixed(2)}` : '—'}</div>
            </button>
          )
        })}
      </div>
    )
  }

  if (name === 'build_bom' && result && typeof result === 'object') {
    const r = result as { components?: Array<Record<string, unknown>>; count?: number }
    const comps = Array.isArray(r.components) ? r.components : []
    return (
      <div className="chat-tool-results">
        <div className="chat-tool-results-summary">{comps.length} component{comps.length === 1 ? '' : 's'} in BOM</div>
        <div className="chat-bom-list">
          {comps.map((c, i) => (
            <div key={i} className="chat-bom-item">
              <div className="chat-bom-item-type">{(c.type as string) || '—'}</div>
              <div className="chat-bom-item-qty">qty {c.quantity as number || 1}</div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  return null
}

/* ------------------------------------------------------------------------ */
/* Main Chat component                                                       */
/* ------------------------------------------------------------------------ */
export interface ChatProps {
  kind: ChatKind
  /** When set, load this session on mount. */
  activeSessionId: number | null
  /** Notified when a new session is created (route should update URL). */
  onSessionCreated: (id: number) => void
  /** Notified when the active session is deleted. */
  onSessionDeleted: () => void
  /** Render the kickoff form when there's no active session. Receives a
   *  `onSend` callback that creates a session with the given message. */
  renderKickoff: (api: {
    onSend: (message: string) => Promise<void>
    sending: boolean
  }) => ReactNode
  /** Optional collapsed-mode summary text to show above an active session. */
  kickoffSummary?: (session: ChatSessionFull) => ReactNode
  composerPlaceholder?: string
}

export default function Chat({
  kind,
  activeSessionId,
  onSessionCreated,
  onSessionDeleted,
  renderKickoff,
  kickoffSummary,
  composerPlaceholder,
}: ChatProps) {
  // Sidebar state
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loadingSessions, setLoadingSessions] = useState(true)

  // Active thread
  const [activeSession, setActiveSession] = useState<ChatSessionFull | null>(null)
  const [loadingThread, setLoadingThread] = useState(false)

  // Streaming state
  const [streamingText, setStreamingText] = useState('')
  const [streamingTools, setStreamingTools] = useState<
    Array<{ kind: 'call' | 'result'; name: string; arguments?: Record<string, unknown>; result?: unknown }>
  >([])
  const [composerValue, setComposerValue] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const threadRef = useRef<HTMLDivElement | null>(null)
  const composerRef = useRef<HTMLTextAreaElement | null>(null)

  // Component-detail modal
  const [selectedPart, setSelectedPart] = useState<PartDetail | null>(null)

  // Auto-dismiss transient errors after 6s. The user can also close manually.
  useEffect(() => {
    if (!error) return
    const t = window.setTimeout(() => setError(null), 6000)
    return () => window.clearTimeout(t)
  }, [error])

  /* -------- Sidebar load -------- */
  const loadSidebar = useCallback(async (cursor?: string) => {
    if (!cursor) setLoadingSessions(true)
    try {
      const res = await listSessions({ kind, cursor, limit: 30 })
      setSessions((prev) => (cursor ? [...prev, ...res.sessions] : res.sessions))
      setNextCursor(res.next_cursor)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load sessions.')
    } finally {
      setLoadingSessions(false)
    }
  }, [kind])

  useEffect(() => { void loadSidebar() }, [loadSidebar])

  /* -------- Active session load -------- */
  useEffect(() => {
    if (activeSessionId == null) {
      setActiveSession(null)
      setStreamingText('')
      setStreamingTools([])
      return
    }
    if (activeSession?.id === activeSessionId) return
    setLoadingThread(true)
    getSession(activeSessionId)
      .then((s) => setActiveSession(s))
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load conversation.'))
      .finally(() => setLoadingThread(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSessionId])

  /* -------- Auto-scroll thread to bottom on new content -------- */
  useEffect(() => {
    const el = threadRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [activeSession?.messages.length, streamingText, streamingTools.length])

  /* -------- Sending: shared event handler -------- */
  const handleStreamEvent = useCallback((evt: StreamEvent, optimisticUserMsg: string) => {
    switch (evt.type) {
      case 'session_created':
        // Immediately switch to the new session with one optimistic user message.
        setActiveSession({
          id: evt.session.id,
          kind: evt.session.kind,
          title: evt.session.title,
          created_at: evt.session.created_at,
          updated_at: evt.session.updated_at,
          messages: [{
            id: -1,
            role: 'user',
            content: optimisticUserMsg,
            created_at: new Date().toISOString(),
          }],
        })
        // Insert the new session into the sidebar.
        setSessions((prev) => [
          {
            id: evt.session.id,
            kind: evt.session.kind,
            title: evt.session.title,
            created_at: evt.session.created_at,
            updated_at: evt.session.updated_at,
            message_count: 1,
            preview: optimisticUserMsg.slice(0, 160),
          },
          ...prev,
        ])
        onSessionCreated(evt.session.id)
        break

      case 'text':
        setStreamingText((prev) => prev + evt.delta)
        break

      case 'tool_call_start':
        setStreamingTools((prev) => [
          ...prev,
          { kind: 'call', name: evt.name, arguments: evt.arguments },
        ])
        break

      case 'tool_result':
        setStreamingTools((prev) => [
          ...prev,
          { kind: 'result', name: evt.name, result: evt.result },
        ])
        break

      case 'assistant_done':
        // Wait for `persisted` to swap in the canonical messages.
        break

      case 'persisted':
        // Replace the streaming buffer with the real persisted messages.
        setActiveSession((prev) => prev ? {
          ...prev,
          title: evt.session_title,
          updated_at: evt.session_updated_at,
          // Keep prior persisted messages, append the new ones.
          messages: [...prev.messages.filter((m) => m.id !== -1), ...evt.messages],
        } : prev)
        // Refresh sidebar timestamp/title for this session.
        setSessions((prev) => prev.map((s) =>
          s.id === activeSession?.id || s.id === (activeSession?.id ?? -999)
            ? { ...s, title: evt.session_title, updated_at: evt.session_updated_at, message_count: s.message_count + evt.messages.length }
            : s,
        ))
        setStreamingText('')
        setStreamingTools([])
        break

      case 'error':
        setError(evt.message)
        break
    }
  }, [activeSession?.id, onSessionCreated])

  const sendMessage = useCallback(async (msg: string) => {
    const trimmed = msg.trim()
    if (!trimmed || sending) return

    setError(null)
    setSending(true)
    setStreamingText('')
    setStreamingTools([])
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl

    try {
      if (activeSession) {
        // Optimistic user bubble
        setActiveSession((prev) => prev ? {
          ...prev,
          messages: [...prev.messages, {
            id: -1,
            role: 'user',
            content: trimmed,
            created_at: new Date().toISOString(),
          }],
        } : prev)
        await streamSendMessage({
          sessionId: activeSession.id,
          message: trimmed,
          signal: ctrl.signal,
          onEvent: (e) => handleStreamEvent(e, trimmed),
        })
      } else {
        await streamCreateSession({
          kind,
          message: trimmed,
          signal: ctrl.signal,
          onEvent: (e) => handleStreamEvent(e, trimmed),
        })
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      setError(err instanceof Error ? err.message : 'Stream failed.')
    } finally {
      setSending(false)
    }
  }, [activeSession, handleStreamEvent, kind, sending])

  const handleComposerSubmit = useCallback(async () => {
    const v = composerValue
    setComposerValue('')
    await sendMessage(v)
  }, [composerValue, sendMessage])

  const handleComposerKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void handleComposerSubmit()
    }
  }

  const handleSelectSession = (s: ChatSessionSummary) => {
    if (s.id === activeSession?.id) return
    onSessionCreated(s.id) // reuses the URL-update callback
  }

  const handleDeleteSession = async (id: number) => {
    setSessions((prev) => prev.filter((s) => s.id !== id))
    if (activeSession?.id === id) {
      setActiveSession(null)
      onSessionDeleted()
    }
    try {
      await apiDeleteSession(id)
    } catch {
      void loadSidebar()
    }
  }

  const handleNewSession = () => {
    setActiveSession(null)
    setStreamingText('')
    setStreamingTools([])
    onSessionDeleted() // drops ?session= from URL
  }

  /* -------- Derived: messages to render -------- */
  const renderedMessages = useMemo(() => {
    if (!activeSession) return []
    // Hide bare "tool" rows from the user-facing thread; their data is
    // instead rendered as cards under the assistant message that triggered
    // them. We also hide the assistant tool_calls scaffolding row.
    return activeSession.messages.filter((m) => m.role === 'user' || (m.role === 'assistant' && m.content))
  }, [activeSession])

  /* -------- Tool result cards from PERSISTED tool messages -------- */
  const persistedToolByCallId = useMemo(() => {
    const map = new Map<string, { name: string; result: unknown }>()
    if (!activeSession) return map
    for (const m of activeSession.messages) {
      if (m.role === 'tool' && m.payload && typeof m.payload === 'object') {
        const p = m.payload as Record<string, unknown>
        if (typeof p.tool_call_id === 'string') {
          map.set(p.tool_call_id, { name: (p.name as string) || '', result: p.result })
        }
      }
    }
    return map
  }, [activeSession])

  /* ---------------------------- Render ---------------------------- */
  return (
    <div className="chat-shell">
      {/* Sidebar */}
      <aside className="chat-sidebar">
        <div className="chat-sidebar-head">
          <h2 className="chat-sidebar-title">
            {kind === 'search' ? 'Component Searches' : 'Project Builds'}
          </h2>
          <button type="button" className="chat-new-btn" onClick={handleNewSession}>
            <PlusSVG /><span style={{ marginLeft: 4 }}>New</span>
          </button>
        </div>
        {loadingSessions && sessions.length === 0 ? (
          <div className="chat-sidebar-empty">Loading…</div>
        ) : sessions.length === 0 ? (
          <div className="chat-sidebar-empty">No conversations yet.</div>
        ) : (
          <ul className="chat-sidebar-list">
            {sessions.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  className={`chat-session-row${activeSession?.id === s.id ? ' is-active' : ''}`}
                  onClick={() => handleSelectSession(s)}
                >
                  <div className="chat-session-row-title">{s.title}</div>
                  <div className="chat-session-row-meta">
                    <span>{s.message_count} msg</span>
                    <span>{formatRelative(s.updated_at)}</span>
                  </div>
                  <button
                    type="button"
                    className="chat-session-row-delete"
                    onClick={(e) => { e.stopPropagation(); void handleDeleteSession(s.id) }}
                    aria-label="Delete conversation"
                  >
                    <TrashSVG />
                  </button>
                </button>
              </li>
            ))}
            {nextCursor ? (
              <button type="button" className="chat-load-more" onClick={() => loadSidebar(nextCursor)}>
                Load older
              </button>
            ) : null}
          </ul>
        )}
      </aside>

      {/* Main column */}
      <main className="chat-main">
        {error ? (
          <div className="chat-error-banner" role="alert">
            <span style={{ flex: 1 }}>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss"
              style={{
                background: 'transparent',
                border: 'none',
                color: 'inherit',
                cursor: 'pointer',
                fontSize: '1.1rem',
                lineHeight: 1,
                padding: '0 4px',
              }}
            >
              ×
            </button>
          </div>
        ) : null}

        {activeSession == null ? (
          <div className="chat-kickoff">
            {renderKickoff({
              onSend: sendMessage,
              sending,
            })}
          </div>
        ) : kickoffSummary ? (
          <div className="chat-kickoff-collapsed">
            <span className="chat-kickoff-collapsed-title">{kickoffSummary(activeSession)}</span>
            <button type="button" className="chat-kickoff-collapsed-btn" onClick={handleNewSession}>
              + New
            </button>
          </div>
        ) : null}

        {activeSession ? (
          <>
            <div className="chat-thread" ref={threadRef}>
              {loadingThread ? (
                <div style={{ color: 'var(--color-muted)', textAlign: 'center', padding: 24 }}>Loading…</div>
              ) : (
                renderedMessages.map((m) => (
                  <MessageRow
                    key={m.id}
                    msg={m}
                    toolByCallId={persistedToolByCallId}
                    onSelectPart={setSelectedPart}
                  />
                ))
              )}

              {/* Streaming-in-progress bubble */}
              {(streamingText || streamingTools.length > 0 || sending) ? (
                <div className="chat-msg chat-msg-assistant">
                  <div className="chat-bubble">
                    {streamingTools.map((t, i) => {
                      if (t.kind === 'call') {
                        return (
                          <div key={`call-${i}`} className="chat-tool-indicator" style={{ marginBottom: 8 }}>
                            {t.name === 'build_bom' ? 'Generating BOM…' : 'Searching components…'}
                          </div>
                        )
                      }
                      return (
                        <div key={`res-${i}`} style={{ marginBottom: 12 }}>
                          <ToolResultCards
                            name={t.name}
                            result={t.result}
                            onSelectPart={setSelectedPart}
                          />
                        </div>
                      )
                    })}
                    <span className={streamingText ? 'chat-bubble-streaming' : ''}>
                      {streamingText || (streamingTools.length === 0 ? '…' : '')}
                    </span>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="chat-composer">
              <div className="chat-composer-row">
                <textarea
                  ref={composerRef}
                  className="chat-composer-input"
                  rows={1}
                  value={composerValue}
                  onChange={(e) => setComposerValue(e.target.value)}
                  onKeyDown={handleComposerKey}
                  placeholder={composerPlaceholder ?? 'Ask a follow-up…'}
                  disabled={sending}
                />
                <button
                  type="button"
                  className="chat-composer-send"
                  onClick={handleComposerSubmit}
                  disabled={sending || !composerValue.trim()}
                >
                  {sending ? 'Sending…' : 'Send'}
                </button>
              </div>
              <p className="chat-composer-hint">⏎ to send · Shift+⏎ for newline</p>
            </div>
          </>
        ) : null}
      </main>

      <ComponentDetailModal part={selectedPart} onClose={() => setSelectedPart(null)} />
    </div>
  )
}

/* ------------------------------------------------------------------------ */
/* Single message row                                                        */
/* ------------------------------------------------------------------------ */
function MessageRow({
  msg,
  toolByCallId,
  onSelectPart,
}: {
  msg: ChatMessage
  toolByCallId: Map<string, { name: string; result: unknown }>
  onSelectPart: (part: PartDetail) => void
}) {
  // Render any tool results that this assistant message triggered, inline.
  const triggeredCalls: Array<{ name: string; result: unknown }> = []
  if (msg.role === 'assistant' && msg.payload && typeof msg.payload === 'object') {
    const p = msg.payload as Record<string, unknown>
    const calls = Array.isArray(p.tool_calls) ? p.tool_calls : []
    for (const tc of calls) {
      const tcAny = tc as Record<string, unknown>
      const id = tcAny.id as string | undefined
      if (id && toolByCallId.has(id)) {
        triggeredCalls.push(toolByCallId.get(id)!)
      }
    }
  }

  return (
    <div className={`chat-msg chat-msg-${msg.role === 'user' ? 'user' : 'assistant'}`}>
      <div className="chat-bubble">
        {triggeredCalls.map((tc, i) => (
          <div key={i} style={{ marginBottom: 12 }}>
            <ToolResultCards name={tc.name} result={tc.result} onSelectPart={onSelectPart} />
          </div>
        ))}
        {msg.content || (triggeredCalls.length === 0 ? '…' : '')}
      </div>
    </div>
  )
}
