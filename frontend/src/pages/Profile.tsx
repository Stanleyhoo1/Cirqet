import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useCart } from '../cart/CartContext'
import { useSaved } from '../lib/saved'
import {
  getSearchHistory,
  setSearchHistory,
} from '../lib/searchHistory'
import {
  exportUserData,
  useNotifications,
  useTheme,
  type ThemePref,
} from '../lib/settings'
import {
  deleteSession as apiDeleteSession,
  importLegacyHistory,
  listSessions,
  type ChatKind,
  type ChatSessionSummary,
} from '../lib/chat'
import { Badge, EmptyState, Skeleton } from '../components/ui'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import './profile.css'

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */
function initialsFor(user: { name?: string | null; email: string }): string {
  if (user.name) {
    const parts = user.name.trim().split(/\s+/).slice(0, 2)
    return parts.map((p) => p[0]?.toUpperCase() ?? '').join('') || '?'
  }
  return user.email.slice(0, 2).toUpperCase()
}

function formatDate(ts: number | string): string {
  return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function formatRelative(ts: number): string {
  const diff = Date.now() - ts
  const min = 60_000
  const hour = 60 * min
  const day = 24 * hour
  if (diff < min) return 'just now'
  if (diff < hour) return `${Math.floor(diff / min)}m ago`
  if (diff < day) return `${Math.floor(diff / hour)}h ago`
  if (diff < 7 * day) return `${Math.floor(diff / day)}d ago`
  return formatDate(ts)
}


/* -------------------------------------------------------------------------- */
/* Icons                                                                       */
/* -------------------------------------------------------------------------- */
const TrashIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 7h16" />
    <path d="M10 11v6M14 11v6" />
    <path d="M6 7v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7" />
    <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
  </svg>
)
const PlusIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
)
const DownloadIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 4v12" />
    <path d="m7 11 5 5 5-5" />
    <path d="M5 20h14" />
  </svg>
)

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

export default function Profile() {
  const { user, updateProfile } = useAuth()
  const { addItem } = useCart()
  const { saved, remove: removeSaved } = useSaved()
  const navigate = useNavigate()

  /* ---------------------------- Identity ---------------------------- */
  const [editing, setEditing] = useState(false)
  const [draftName, setDraftName] = useState(user?.name ?? '')
  const [draftRole, setDraftRole] = useState(user?.role ?? '')

  const startEdit = () => {
    setDraftName(user?.name ?? '')
    setDraftRole(user?.role ?? '')
    setEditing(true)
  }
  const cancelEdit = () => setEditing(false)
  const saveEdit = async (e: FormEvent) => {
    e.preventDefault()
    try {
      await updateProfile({
        name: draftName.trim() || undefined,
        role: draftRole.trim() || undefined,
      })
      setEditing(false)
    } catch {
      // Surface as inline error in a follow-up; for now just keep editing open.
    }
  }

  useDocumentMeta('Profile')

  /* ---------------------------- Conversation history -------------------- */
  const [activeKind, setActiveKind] = useState<ChatKind>('search')
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [sessionsLoading, setSessionsLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [importStatus, setImportStatus] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const legacyCount = useMemo(() => getSearchHistory().length, [])

  const fetchSessions = useCallback(async (kind: ChatKind, cursor?: string) => {
    if (cursor) setLoadingMore(true)
    else setSessionsLoading(true)
    setHistoryError(null)
    try {
      const res = await listSessions({ kind, cursor, limit: 30 })
      setSessions((prev) => (cursor ? [...prev, ...res.sessions] : res.sessions))
      setNextCursor(res.next_cursor)
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Could not load history.')
    } finally {
      setSessionsLoading(false)
      setLoadingMore(false)
    }
  }, [])

  useEffect(() => {
    void fetchSessions(activeKind)
  }, [activeKind, fetchSessions])

  const handleDeleteSession = async (id: number) => {
    setSessions((prev) => prev.filter((s) => s.id !== id))
    try {
      await apiDeleteSession(id)
    } catch {
      // refetch on failure to resync
      void fetchSessions(activeKind)
    }
  }

  const openSession = (s: ChatSessionSummary) => {
    // Phase 2 wires the chat UI on /app/{kind}; this URL will load the session.
    const route = s.kind === 'build' ? '/app/my-projects' : '/app/explore'
    navigate(`${route}?session=${s.id}`)
  }

  const handleImportLegacy = async () => {
    const entries = getSearchHistory()
    if (entries.length === 0) {
      setImportStatus('No legacy searches found in this browser.')
      return
    }
    setImporting(true)
    setImportStatus(null)
    try {
      const res = await importLegacyHistory(
        entries.map((e) => ({ query: e.query, timestamp: e.timestamp, result_count: e.resultCount, kind: 'search' })),
      )
      setImportStatus(`Imported ${res.imported} entr${res.imported === 1 ? 'y' : 'ies'}.`)
      // Wipe localStorage so the offer doesn't keep nagging.
      setSearchHistory([])
      void fetchSessions(activeKind)
    } catch (err) {
      setImportStatus(err instanceof Error ? `Import failed: ${err.message}` : 'Import failed.')
    } finally {
      setImporting(false)
    }
  }

  /* ---------------------------- Settings ---------------------------- */
  const [themePref, setThemePref] = useTheme()
  const [notifs, updateNotifs] = useNotifications()

  const handleExport = () => {
    exportUserData({
      exportedAt: new Date().toISOString(),
      user,
      searchHistory: history,
      savedParts: saved,
      settings: { theme: themePref, notifications: notifs },
    })
  }

  if (!user) return null

  /* ---------------------------- Render ---------------------------- */
  return (
    <div className="profile-page">
      {/* ----- Identity ----- */}
      <section className="profile-section" aria-labelledby="ident-title">
        <div className="profile-section-head" style={{ marginBottom: 18 }}>
          <h2 id="ident-title" className="profile-section-title">Account</h2>
        </div>

        <div className="profile-identity">
          <span className="profile-avatar-lg" aria-hidden="true">{initialsFor(user)}</span>

          <div className="profile-identity-fields">
            <span className="profile-field-label">Name</span>
            {editing ? (
              <input
                className="profile-input"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="Your name"
                aria-label="Name"
              />
            ) : (
              <span className="profile-field-value">{user.name || '—'}</span>
            )}

            <span className="profile-field-label">Email</span>
            <span className="profile-field-value">{user.email}</span>

            <span className="profile-field-label">Role</span>
            {editing ? (
              <input
                className="profile-input"
                value={draftRole}
                onChange={(e) => setDraftRole(e.target.value)}
                placeholder="e.g. Hardware Engineer"
                aria-label="Role"
              />
            ) : (
              <span className="profile-field-value">{user.role || '—'}</span>
            )}

            <span className="profile-field-label">Member since</span>
            <span className="profile-field-value">
              {user.member_since ? formatDate(user.member_since) : '—'}
            </span>
          </div>

          {editing ? (
            <div className="profile-edit-actions">
              <button type="button" className="profile-edit-btn" onClick={cancelEdit}>Cancel</button>
              <button type="button" className="profile-edit-btn profile-edit-btn--primary" onClick={saveEdit}>
                Save
              </button>
            </div>
          ) : (
            <button type="button" className="profile-edit-btn" onClick={startEdit}>
              Edit profile
            </button>
          )}
        </div>
      </section>

      {/* ----- Conversation history ----- */}
      <section className="profile-section" aria-labelledby="hist-title">
        <div className="profile-section-head">
          <div>
            <h2 id="hist-title" className="profile-section-title">Conversation history</h2>
            <p className="profile-section-sub">
              Every search and project build, saved with results so you can resume any conversation.
            </p>
          </div>
        </div>

        <div className="profile-history-toolbar">
          <div className="profile-filter-chips" role="tablist" aria-label="Conversation kind">
            <button
              type="button"
              role="tab"
              aria-selected={activeKind === 'search'}
              className={`profile-filter-chip${activeKind === 'search' ? ' is-active' : ''}`}
              onClick={() => setActiveKind('search')}
            >
              Component Searches
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeKind === 'build'}
              className={`profile-filter-chip${activeKind === 'build' ? ' is-active' : ''}`}
              onClick={() => setActiveKind('build')}
            >
              Project Builds
            </button>
          </div>
          {legacyCount > 0 ? (
            <button
              type="button"
              className="profile-edit-btn"
              onClick={handleImportLegacy}
              disabled={importing}
              title="Bring in old searches stored in this browser"
            >
              {importing ? 'Importing…' : `Import ${legacyCount} old search${legacyCount === 1 ? '' : 'es'}`}
            </button>
          ) : null}
        </div>

        {importStatus ? (
          <p style={{ color: 'var(--color-muted)', fontSize: '0.85rem', margin: '0 0 12px' }}>
            {importStatus}
          </p>
        ) : null}

        {historyError ? (
          <div className="auth-error" role="alert" style={{ marginBottom: 12 }}>{historyError}</div>
        ) : null}

        {sessionsLoading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="profile-history-row" style={{ cursor: 'default', pointerEvents: 'none' }}>
                <div>
                  <Skeleton width="55%" height={14} />
                  <Skeleton width="80%" height={12} style={{ marginTop: 6 }} />
                </div>
                <Skeleton width={70} height={12} />
                <Skeleton width={56} height={12} />
                <Skeleton width={28} height={28} radius={6} />
              </div>
            ))}
          </div>
        ) : sessions.length === 0 ? (
          <EmptyState
            title={activeKind === 'search' ? 'No component searches yet' : 'No project builds yet'}
            message={
              activeKind === 'search'
                ? 'Conversations from Component Search will show up here.'
                : 'Conversations from Project Builder will show up here.'
            }
          />
        ) : (
          <>
            <ul className="profile-history-list" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {sessions.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className="profile-history-row"
                    onClick={() => openSession(s)}
                    aria-label={`Open ${s.title}`}
                  >
                    <div>
                      <div className="profile-history-query">{s.title}</div>
                      {s.preview ? (
                        <div className="profile-history-tags" style={{ display: 'block' }}>
                          <span style={{ color: 'var(--color-muted)', fontSize: '0.82rem' }}>{s.preview}</span>
                        </div>
                      ) : null}
                    </div>
                    <span className="profile-history-meta">
                      {s.message_count} {s.message_count === 1 ? 'msg' : 'msgs'}
                    </span>
                    <span className="profile-history-meta">{formatRelative(new Date(s.updated_at).getTime())}</span>
                    <span
                      role="button"
                      tabIndex={0}
                      className="profile-history-trash"
                      aria-label={`Delete conversation: ${s.title}`}
                      title="Delete conversation"
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleDeleteSession(s.id)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          e.stopPropagation()
                          void handleDeleteSession(s.id)
                        }
                      }}
                    >
                      <TrashIcon />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {nextCursor ? (
              <div style={{ display: 'flex', justifyContent: 'center', marginTop: 12 }}>
                <button
                  type="button"
                  className="profile-edit-btn"
                  onClick={() => fetchSessions(activeKind, nextCursor)}
                  disabled={loadingMore}
                >
                  {loadingMore ? 'Loading…' : 'Load older'}
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>

      {/* ----- Saved Parts ----- */}
      <section className="profile-section" aria-labelledby="saved-title">
        <div className="profile-section-head">
          <div>
            <h2 id="saved-title" className="profile-section-title">Saved Parts</h2>
            <p className="profile-section-sub">
              Parts you've bookmarked from search results.
            </p>
          </div>
        </div>

        {saved.length === 0 ? (
          <EmptyState
            title="Nothing saved yet"
            message="Click the bookmark icon on any search result to save it here."
          />
        ) : (
          <div className="profile-saved-list">
            {saved.map((p) => (
              <article key={p.partNo} className="profile-saved-card">
                <div className="profile-saved-img">
                  {p.imageUrl ? <img src={p.imageUrl} alt="" /> : <span className="profile-saved-img-placeholder">IC</span>}
                </div>

                <div className="profile-saved-body">
                  <div className="profile-saved-row1">
                    <span className="profile-saved-name">{p.partNo}</span>
                    {p.stock === 'in_stock' ? <Badge variant="blue">In Stock</Badge>
                      : p.stock === 'low' ? <Badge variant="orange">Low</Badge>
                      : p.stock === 'out' ? <Badge variant="red">Out</Badge>
                      : null}
                    <span className="profile-saved-supplier">{p.supplier}</span>
                  </div>
                  {p.description ? <p className="profile-saved-desc">{p.description}</p> : null}
                  <div className="profile-saved-meta">
                    <span className="profile-saved-price">{p.unitPrice == null ? '—' : `$${p.unitPrice.toFixed(2)}`}</span>
                    {p.category ? <Badge variant="dim">{p.category}</Badge> : null}
                  </div>
                </div>

                <div className="profile-saved-actions">
                  <button
                    type="button"
                    className="profile-saved-add"
                    onClick={() =>
                      addItem({
                        partNo: p.partNo,
                        name: p.name,
                        description: p.description,
                        supplier: p.supplier,
                        unitPrice: p.unitPrice ?? 0,
                      })
                    }
                  >
                    <PlusIcon />
                    <span>Add</span>
                  </button>
                  <button
                    type="button"
                    className="profile-saved-remove"
                    onClick={() => removeSaved(p.partNo)}
                    aria-label={`Remove ${p.partNo} from saved`}
                    title="Remove from saved"
                  >
                    <TrashIcon />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* ----- Settings ----- */}
      <section className="profile-section" aria-labelledby="settings-title">
        <div className="profile-section-head">
          <h2 id="settings-title" className="profile-section-title">Settings</h2>
        </div>

        <div className="settings-grid">
          {/* Theme */}
          <div className="settings-block">
            <div className="settings-block-text">
              <h3 className="settings-block-title">Theme</h3>
              <p className="settings-block-sub">
                Choose how CirqetAI looks. "Auto" follows your system preference.
              </p>
            </div>
            <div className="settings-theme-segment" role="group" aria-label="Theme">
              {(['auto', 'dark', 'light'] as ThemePref[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`settings-theme-btn${themePref === t ? ' is-active' : ''}`}
                  onClick={() => setThemePref(t)}
                  aria-pressed={themePref === t}
                >
                  {t === 'auto' ? 'Auto' : t === 'dark' ? 'Dark' : 'Light'}
                </button>
              ))}
            </div>
          </div>

          {/* Notifications */}
          <div className="settings-block">
            <div className="settings-block-text">
              <h3 className="settings-block-title">Notifications</h3>
              <p className="settings-block-sub">
                Pick which emails CirqetAI can send you.
              </p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <label className="settings-toggle-row">
                <input
                  type="checkbox"
                  className="settings-toggle-input"
                  checked={notifs.orderUpdates}
                  onChange={(e) => updateNotifs({ orderUpdates: e.target.checked })}
                />
                <span className="settings-toggle" aria-hidden="true" />
                <span className="settings-block-sub" style={{ color: 'var(--color-text)' }}>Order updates</span>
              </label>
              <label className="settings-toggle-row">
                <input
                  type="checkbox"
                  className="settings-toggle-input"
                  checked={notifs.stockAlerts}
                  onChange={(e) => updateNotifs({ stockAlerts: e.target.checked })}
                />
                <span className="settings-toggle" aria-hidden="true" />
                <span className="settings-block-sub" style={{ color: 'var(--color-text)' }}>Stock alerts on saved parts</span>
              </label>
              <label className="settings-toggle-row">
                <input
                  type="checkbox"
                  className="settings-toggle-input"
                  checked={notifs.marketing}
                  onChange={(e) => updateNotifs({ marketing: e.target.checked })}
                />
                <span className="settings-toggle" aria-hidden="true" />
                <span className="settings-block-sub" style={{ color: 'var(--color-text)' }}>Marketing emails</span>
              </label>
            </div>
          </div>

          {/* Export */}
          <div className="settings-block">
            <div className="settings-block-text">
              <h3 className="settings-block-title">Export my data</h3>
              <p className="settings-block-sub">
                Download a JSON file of your search history, saved parts, and settings.
              </p>
            </div>
            <button type="button" className="settings-export-btn" onClick={handleExport}>
              <DownloadIcon />
              <span>Export JSON</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}
