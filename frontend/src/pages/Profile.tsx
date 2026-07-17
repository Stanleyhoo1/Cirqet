import { FormEvent, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { useCart } from '../cart/CartContext'
import { useSaved } from '../lib/saved'
import { exportUserData, useNotifications, useTheme, type ThemePref } from '../lib/settings'
import { Badge, EmptyState } from '../components/ui'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import { redeemCode } from '../lib/codes'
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
  return new Date(ts).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

/* -------------------------------------------------------------------------- */
/* Icons                                                                       */
/* -------------------------------------------------------------------------- */
const TrashIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M4 7h16" />
    <path d="M10 11v6M14 11v6" />
    <path d="M6 7v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7" />
    <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
  </svg>
)
const PlusIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M12 5v14M5 12h14" />
  </svg>
)
const DownloadIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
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

  /* ---------------------------- Settings ---------------------------- */
  const [themePref, setThemePref] = useTheme()
  const [notifs, updateNotifs] = useNotifications()

  /** Pulls the server-side dump (account fields, OAuth identities, every
   *  chat session with its messages) and merges it with the local-only
   *  bits (saved parts, theme, notification prefs) before triggering the
   *  download. We don't have a separate "search history" table — every
   *  search the user runs is a chat session, so those appear under
   *  `serverData.chat_sessions` with `kind: 'search'`. */
  const handleExport = async () => {
    let serverData: unknown = null
    try {
      const res = await fetch('/api/auth/me/export', { credentials: 'include' })
      if (res.ok) {
        serverData = await res.json()
      }
    } catch {
      // Best-effort: if the server is offline we still ship the local
      // bits so the export doesn't silently fail.
    }
    exportUserData({
      exportedAt: new Date().toISOString(),
      user,
      serverData,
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
          <h2 id="ident-title" className="profile-section-title">
            Account
          </h2>
        </div>

        <div className="profile-identity">
          <span className="profile-avatar-lg" aria-hidden="true">
            {initialsFor(user)}
          </span>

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
              <span className="profile-field-value">{user.name || '-'}</span>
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
              <span className="profile-field-value">{user.role || '-'}</span>
            )}

            <span className="profile-field-label">Member since</span>
            <span className="profile-field-value">
              {user.member_since ? formatDate(user.member_since) : '-'}
            </span>
          </div>

          {editing ? (
            <div className="profile-edit-actions">
              <button type="button" className="profile-edit-btn" onClick={cancelEdit}>
                Cancel
              </button>
              <button
                type="button"
                className="profile-edit-btn profile-edit-btn--primary"
                onClick={saveEdit}
              >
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

      {/* ----- Redeem a code ----- */}
      <ProfileRedeemSection />

      {/* ----- Saved Parts ----- */}
      <section className="profile-section" aria-labelledby="saved-title">
        <div className="profile-section-head">
          <div>
            <h2 id="saved-title" className="profile-section-title">
              Saved Parts
            </h2>
            <p className="profile-section-sub">Parts you've bookmarked from search results.</p>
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
                  {p.imageUrl ? (
                    <img src={p.imageUrl} alt="" />
                  ) : (
                    <span className="profile-saved-img-placeholder">IC</span>
                  )}
                </div>

                <div className="profile-saved-body">
                  <div className="profile-saved-row1">
                    <span className="profile-saved-name">{p.partNo}</span>
                    {p.stock === 'in_stock' ? (
                      <Badge variant="blue">In Stock</Badge>
                    ) : p.stock === 'low' ? (
                      <Badge variant="orange">Low</Badge>
                    ) : p.stock === 'out' ? (
                      <Badge variant="red">Out</Badge>
                    ) : null}
                    <span className="profile-saved-supplier">{p.supplier}</span>
                  </div>
                  {p.description ? <p className="profile-saved-desc">{p.description}</p> : null}
                  <div className="profile-saved-meta">
                    <span className="profile-saved-price">
                      {p.unitPrice == null ? '-' : `$${p.unitPrice.toFixed(2)}`}
                    </span>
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
          <h2 id="settings-title" className="profile-section-title">
            Settings
          </h2>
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
              <p className="settings-block-sub">Pick which emails CirqetAI can send you.</p>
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
                <span className="settings-block-sub" style={{ color: 'var(--color-text)' }}>
                  Order updates
                </span>
              </label>
              <label className="settings-toggle-row">
                <input
                  type="checkbox"
                  className="settings-toggle-input"
                  checked={notifs.stockAlerts}
                  onChange={(e) => updateNotifs({ stockAlerts: e.target.checked })}
                />
                <span className="settings-toggle" aria-hidden="true" />
                <span className="settings-block-sub" style={{ color: 'var(--color-text)' }}>
                  Stock alerts on saved parts
                </span>
              </label>
              <label className="settings-toggle-row">
                <input
                  type="checkbox"
                  className="settings-toggle-input"
                  checked={Boolean(user?.marketing_opt_in)}
                  onChange={(e) => {
                    // Persist consent server-side. The admin panel's
                    // `marketing_consent` filter and the Marketing CSV
                    // export both read this column directly.
                    void updateProfile({ marketing_opt_in: e.target.checked })
                    // Mirror the toggle into the local notifs store too
                    // so this page renders consistently if the user is
                    // offline / the request fails.
                    updateNotifs({ marketing: e.target.checked })
                  }}
                />
                <span className="settings-toggle" aria-hidden="true" />
                <span className="settings-block-sub" style={{ color: 'var(--color-text)' }}>
                  Marketing emails
                </span>
              </label>
            </div>
          </div>

          {/* Export */}
          <div className="settings-block">
            <div className="settings-block-text">
              <h3 className="settings-block-title">Export my data</h3>
              <p className="settings-block-sub">
                Download a JSON file of your account, every chat conversation, saved parts, and
                settings.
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

/* ------------------------------------------------------------------------ */
/* Profile redeem section — same shape as the /redeem page but inline.      */
/* Uses local state (no router redirect) and reloads the auth context after */
/* a successful redemption so the rest of Profile reflects the new tier.   */
/* ------------------------------------------------------------------------ */
function ProfileRedeemSection() {
  const { refresh } = useAuth()
  const [code, setCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [success, setSuccess] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const trimmed = code.trim()
    if (!trimmed || submitting) return
    setError(null)
    setSuccess(null)
    setSubmitting(true)
    try {
      const data = await redeemCode(trimmed)
      setSuccess(data.message)
      setCode('')
      // Refresh /auth/me — Profile renders the user's tier; if we ever
      // surface tier on this page it'll reflect the redemption.
      void refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not redeem code.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="profile-section" aria-labelledby="redeem-title">
      <div className="profile-section-head">
        <div>
          <h2 id="redeem-title" className="profile-section-title">
            Redeem a code
          </h2>
          <p className="profile-section-sub">
            Have a Pro or Teams promo code? Activate it on this account.
          </p>
        </div>
      </div>
      <form className="profile-redeem-form" onSubmit={onSubmit}>
        <input
          className="auth-input redeem-code-input"
          type="text"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="XXXX-XXXX-XXXX"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" className="auth-submit" disabled={submitting || !code.trim()}>
          {submitting ? 'Activating…' : 'Activate'}
        </button>
      </form>
      {success ? (
        <div className="redeem-success" role="status" style={{ marginTop: 12 }}>
          <strong>✓ {success}</strong>
        </div>
      ) : error ? (
        <div className="auth-error" role="alert" style={{ marginTop: 12 }}>
          {error}
        </div>
      ) : null}
    </section>
  )
}
