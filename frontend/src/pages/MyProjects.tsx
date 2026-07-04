import { useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import Chat from '../chat/Chat'
import { useDocumentMeta } from '../lib/useDocumentMeta'

const LAST_BUILD_SESSION_KEY = 'cirqet_last_build_session'

/**
 * /app/my-projects — chats-only view of saved build conversations.
 * Sessions are created in the Builder tab; this page is purely for resuming.
 */
export default function MyProjects() {
  useDocumentMeta('My Projects')

  const navigate = useNavigate()
  const [params] = useSearchParams()
  const sessionId = params.get('session') ? Number(params.get('session')) : null

  // Persist the active session id so navigating to other tabs and back
  // returns the user to the same conversation.
  useEffect(() => {
    if (sessionId != null && Number.isFinite(sessionId)) {
      try { sessionStorage.setItem(LAST_BUILD_SESSION_KEY, String(sessionId)) } catch { /* ignore */ }
      return
    }
    try {
      const last = sessionStorage.getItem(LAST_BUILD_SESSION_KEY)
      if (last) {
        const lastId = Number(last)
        if (Number.isFinite(lastId)) {
          navigate(`/app/my-projects?session=${lastId}`, { replace: true })
        }
      }
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId])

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
      activeSessionId={Number.isFinite(sessionId as number) ? sessionId : null}
      onSessionCreated={(id) => navigate(`/app/my-projects?session=${id}`, { replace: true })}
      onSessionDeleted={() => {
        try { sessionStorage.removeItem(LAST_BUILD_SESSION_KEY) } catch { /* ignore */ }
        navigate('/app/my-projects', { replace: true })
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
        Pick a project from the sidebar to keep refining it,
        or start a new one in the Project Builder.
      </p>
      <button
        type="button"
        className="builder-submit"
        onClick={() => navigate('/app/build')}
      >
        Start a new project →
      </button>
    </div>
  )
}
