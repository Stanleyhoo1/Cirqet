import { FormEvent, KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Chat from '../chat/Chat'
import { ChatApiError, getSession } from '../lib/chat'
import { startStream } from '../lib/chatStreamStore'
import './exploreChatPanel.css'

/**
 * Slide-in chat drawer for the Explore page. Reuses the existing
 * <Chat kind="search"> component (with its sessions sidebar + thread +
 * composer) inside a right-side drawer; CSS overrides drop the chat
 * sidebar so the drawer reads as a single conversation column.
 *
 * The component is fully controlled — `open` lives on the parent so the
 * "Ask AI" toggle, the close button, and the sessionStorage flow all
 * agree on one source of truth.
 *
 * Pending-message flow (used by the hero on /, the auto-open from
 * sessionStorage, and the Ask-AI toggle in /explore):
 *   1. Parent sets `pendingMessage="..."` and `open=true` together.
 *   2. If we have NO active session, the kickoff form auto-submits the
 *      pending message on first render — Chat then creates a session
 *      via startStream() with no sessionId, fires session_created, and
 *      onSessionCreated lands the new id back here.
 *   3. If we DO have an active session, we call startStream() directly
 *      against that sessionId so the message lands on the existing
 *      thread without remounting the kickoff form.
 *   4. We call onPendingConsumed() in both branches so the parent
 *      doesn't re-fire on subsequent renders.
 */

const SESSION_KEY = 'explore_chat_session_id'

function readPersistedSessionId(): number | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const n = Number(raw)
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

function writePersistedSessionId(id: number | null): void {
  try {
    if (id == null) window.localStorage.removeItem(SESSION_KEY)
    else window.localStorage.setItem(SESSION_KEY, String(id))
  } catch {
    /* ignore */
  }
}

export interface ExploreChatPanelProps {
  open: boolean
  onClose: () => void
  /** When set + open is true: dispatched as the next message. Cleared via
   *  `onPendingConsumed` once the dispatch is on its way. */
  pendingMessage: string | null
  onPendingConsumed: () => void
  /** Pre-fills the kickoff textarea but does NOT auto-send — used when the
   *  user types in the search bar then clicks "Ask AI": we carry their
   *  text over so they don't retype, and they still control when to send. */
  initialDraft?: string | null
  onInitialDraftConsumed?: () => void
}

const CloseSVG = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M6 6 18 18M18 6 6 18" />
  </svg>
)

export default function ExploreChatPanel({
  open,
  onClose,
  pendingMessage,
  onPendingConsumed,
  initialDraft = null,
  onInitialDraftConsumed,
}: ExploreChatPanelProps) {
  const [activeSessionId, setActiveSessionId] = useState<number | null>(readPersistedSessionId)

  const handleSessionCreated = useCallback((id: number) => {
    setActiveSessionId(id)
    writePersistedSessionId(id)
  }, [])

  const handleSessionDeleted = useCallback(() => {
    setActiveSessionId(null)
    writePersistedSessionId(null)
  }, [])

  // Close on Escape — matches the design-system convention for portals/modals.
  useEffect(() => {
    if (!open) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  // Active-session message dispatch: when there's already a thread open,
  // the kickoff form isn't rendered — so any pending payload (auto-send
  // pendingMessage from the hero, OR a draft carried over from the
  // search bar) has to land as the next streamed message directly.
  // For the no-active-session case, the kickoff form below handles both.
  //
  // The persisted id can be stale (session deleted elsewhere, DB reset),
  // so confirm the session still exists before streaming at it. On a 404
  // we drop the id instead — activeSessionId goes null, the kickoff form
  // mounts, and the still-unconsumed payload lands there rather than
  // being fired at a dead session and lost.
  const dispatchToSession = useCallback(
    (sessionId: number, message: string, onConsumed: () => void) => {
      let cancelled = false
      getSession(sessionId)
        .then(() => {
          if (cancelled) return
          startStream({ kind: 'search', message, sessionId })
          onConsumed()
        })
        .catch((err) => {
          if (cancelled) return
          if (err instanceof ChatApiError && err.status === 404) {
            setActiveSessionId(null)
            writePersistedSessionId(null)
            return
          }
          // Other failures (network, 5xx): send anyway and let the
          // stream store surface the error on the thread.
          startStream({ kind: 'search', message, sessionId })
          onConsumed()
        })
      return () => {
        cancelled = true
      }
    },
    [],
  )

  useEffect(() => {
    if (!open) return
    if (!pendingMessage) return
    if (activeSessionId == null) return
    return dispatchToSession(activeSessionId, pendingMessage, onPendingConsumed)
  }, [open, pendingMessage, activeSessionId, onPendingConsumed, dispatchToSession])

  useEffect(() => {
    if (!open) return
    if (!initialDraft) return
    if (activeSessionId == null) return
    // With a thread already open, a draft has nowhere to land except as
    // the next message; auto-send and clear the slot.
    return dispatchToSession(activeSessionId, initialDraft, () => onInitialDraftConsumed?.())
  }, [open, initialDraft, activeSessionId, onInitialDraftConsumed, dispatchToSession])

  const renderKickoff = useCallback(
    ({ onSend, sending }: { onSend: (m: string) => Promise<void>; sending: boolean }) => (
      <ExploreKickoff
        pending={pendingMessage}
        initialDraft={initialDraft}
        onSend={onSend}
        sending={sending}
        onPendingConsumed={onPendingConsumed}
        onInitialDraftConsumed={onInitialDraftConsumed}
      />
    ),
    [pendingMessage, initialDraft, onPendingConsumed, onInitialDraftConsumed],
  )

  // Portal the drawer into <body> so it escapes the route-fade wrapper's
  // `transform`. A transform on any ancestor creates a containing block
  // for `position: fixed` descendants, which would scope the drawer to
  // that ancestor — and make the drawer scroll with the page. Same trick
  // ComponentDetailModal uses.
  const tree = (
    <>
      <div
        className={`explore-chat-backdrop${open ? ' is-open' : ''}`}
        onClick={onClose}
        aria-hidden={!open}
      />
      <aside
        className={`explore-chat-panel${open ? ' is-open' : ''}`}
        role="complementary"
        aria-label="AI chat"
        aria-hidden={!open}
      >
        <header className="explore-chat-panel-head">
          <h2 className="explore-chat-panel-title">Ask CirqetAI</h2>
          <button
            type="button"
            className="explore-chat-panel-close"
            onClick={onClose}
            aria-label="Close chat"
          >
            <CloseSVG />
          </button>
        </header>

        <div className="explore-chat-panel-body">
          {/* Mounting Chat unconditionally would keep its SSE subscriptions
              alive even while hidden. Mount it only when the drawer has
              been opened so first-render cost is paid lazily and we don't
              hit /api/chat/sessions before the user wants to. */}
          {open ? (
            <Chat
              kind="search"
              activeSessionId={activeSessionId}
              onSessionCreated={handleSessionCreated}
              onSessionDeleted={handleSessionDeleted}
              renderKickoff={renderKickoff}
              // The chat-sidebar is hidden in the drawer, so without a
              // kickoff-collapsed bar there'd be no UI affordance to
              // start a fresh conversation. The summary just needs to
              // be non-null for Chat to render the "+ New" button.
              kickoffSummary={(session) => session.title || 'Conversation'}
              composerPlaceholder="Ask a follow-up…"
            />
          ) : null}
        </div>
      </aside>
    </>
  )

  if (typeof document === 'undefined') return null
  return createPortal(tree, document.body)
}

/* ------------------------------------------------------------------------ */
/* Kickoff form rendered inside Chat's `chat-kickoff` slot when there's no
 * active session yet. Auto-submits when a `pending` prop is provided so
 * the hero-search / Ask-AI flows feel like a one-click action.            */
/* ------------------------------------------------------------------------ */
interface ExploreKickoffProps {
  /** Auto-send target — the kickoff fires `onSend(pending)` once on mount. */
  pending: string | null
  /** Pre-fill target — the kickoff drops the text into the textarea but
   *  does NOT auto-send. The user can refine and click Send themselves. */
  initialDraft: string | null
  onSend: (message: string) => Promise<void>
  sending: boolean
  onPendingConsumed: () => void
  onInitialDraftConsumed?: () => void
}

function ExploreKickoff({
  pending,
  initialDraft,
  onSend,
  sending,
  onPendingConsumed,
  onInitialDraftConsumed,
}: ExploreKickoffProps) {
  const [value, setValue] = useState(pending ?? initialDraft ?? '')
  const pendingConsumedRef = useRef(false)
  const draftConsumedRef = useRef(false)

  // Auto-submit the pending message exactly once. Guarded by a ref so a
  // re-render (e.g. parent state churn) can't re-fire it. `pending` wins
  // over `initialDraft` if both are set on first mount — pending implies
  // the user already explicitly submitted (hero / sessionStorage flow).
  useEffect(() => {
    if (!pending || pendingConsumedRef.current) return
    pendingConsumedRef.current = true
    void onSend(pending)
    onPendingConsumed()
    setValue('')
  }, [pending, onSend, onPendingConsumed])

  // Pre-fill on mount with the search-bar text the user carried over.
  // Doesn't auto-send — they hit Send themselves once they're ready.
  // Same one-shot guard so a parent re-render can't double-apply.
  useEffect(() => {
    if (!initialDraft || draftConsumedRef.current) return
    draftConsumedRef.current = true
    setValue((prev) => (prev ? prev : initialDraft))
    onInitialDraftConsumed?.()
  }, [initialDraft, onInitialDraftConsumed])

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const v = value.trim()
    if (!v || sending) return
    void onSend(v)
    setValue('')
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      const v = value.trim()
      if (!v || sending) return
      void onSend(v)
      setValue('')
    }
  }

  return (
    <form className="explore-chat-kickoff" onSubmit={submit}>
      <h3 className="explore-chat-kickoff-title">Start a new conversation</h3>
      <p className="explore-chat-kickoff-sub">
        Describe what you’re building or the part you’re looking for. Plain English works.
      </p>
      <textarea
        className="explore-chat-kickoff-input"
        rows={4}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={onKey}
        placeholder="e.g. low-power BLE module that fits a CR2032 footprint"
        autoFocus
      />
      <button
        type="submit"
        className="explore-chat-kickoff-submit"
        disabled={sending || !value.trim()}
      >
        {sending ? 'Sending…' : 'Send'}
      </button>
    </form>
  )
}
