import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import Chat from '../chat/Chat'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import { getSession, sessionUrlToken } from '../lib/chat'

const LAST_BUILD_SESSION_KEY = 'cirqet_last_build_session'

/**
 * /my-projects — chats-only view of saved build conversations.
 * Sessions are created in the Builder tab; this page is purely for resuming.
 */
export default function MyProjects() {
  useDocumentMeta('My Projects')

  const navigate = useNavigate()
  const [params] = useSearchParams()
  // ?session= carries the session's server-issued opaque public_id (legacy
  // links with the raw numeric id still work).
  const token = params.get('session')
  const [sessionId, setSessionId] = useState<number | null>(null)

  // Resolve the URL token to the numeric session id Chat works with.
  // Numeric tokens resolve locally; opaque public ids take one round-trip.
  useEffect(() => {
    let cancelled = false
    if (!token) {
      setSessionId(null)
      return
    }
    if (/^\d+$/.test(token)) {
      setSessionId(Number(token))
      return
    }
    void getSession(token).then(
      (s) => {
        if (!cancelled) setSessionId(s.id)
      },
      () => {
        // Deleted / not-ours / malformed: drop the dead token from the URL
        // so the page shows the normal empty state.
        if (!cancelled) {
          setSessionId(null)
          navigate('/my-projects', { replace: true })
        }
      },
    )
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  // Persist the active session's URL token so navigating to other tabs and
  // back returns the user to the same conversation. (Only once it resolved,
  // so a dead token never gets stashed.)
  useEffect(() => {
    if (token && sessionId != null) {
      try {
        sessionStorage.setItem(LAST_BUILD_SESSION_KEY, token)
      } catch {
        /* ignore */
      }
    }
  }, [token, sessionId])

  // Arrived with no token → restore the last conversation.
  useEffect(() => {
    if (token) return
    try {
      const last = sessionStorage.getItem(LAST_BUILD_SESSION_KEY)
      if (last) {
        navigate(`/my-projects?session=${encodeURIComponent(last)}`, { replace: true })
      }
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  return (
    <Chat
      kind="build"
      // The sidebar lists EVERY conversation (search + build). Search-kind
      // chats started from the Explore drawer surface here too so the user
      // can resume them from one place. Per-session sends still go out
      // with the session's own kind, so a search chat keeps using the
      // search prompt even though kind="build" is the default for new
      // sessions launched from this page.
      listAllKinds
      enableSchematic
      sidebarTitle="All conversations"
      activeSessionId={sessionId}
      onSessionCreated={(id) => {
        void sessionUrlToken(id).then((t) =>
          navigate(`/my-projects?session=${encodeURIComponent(t)}`, { replace: true }),
        )
      }}
      onSessionDeleted={() => {
        try {
          sessionStorage.removeItem(LAST_BUILD_SESSION_KEY)
        } catch {
          /* ignore */
        }
        navigate('/my-projects', { replace: true })
      }}
      composerPlaceholder='Refine: "swap the BLE chip for an ESP32", "what is the cheapest BOM"…'
      kickoffSummary={(s) => s.title}
      renderKickoff={() => <MyProjectsEmpty />}
    />
  )
}

function MyProjectsEmpty() {
  const navigate = useNavigate()
  return (
    <div className="my-projects-empty">
      <h2 className="my-projects-empty-title">No project selected</h2>
      <p className="my-projects-empty-sub">
        Pick a project from the sidebar to keep refining it, or start a new one in the Project
        Builder.
      </p>
      <button type="button" className="builder-submit" onClick={() => navigate('/build')}>
        Start a new project →
      </button>
    </div>
  )
}
