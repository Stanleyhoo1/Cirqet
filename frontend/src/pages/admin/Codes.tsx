import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { adminFetch, adminFetchJson } from '../../lib/adminApi'
import './codes.css'

/* -------------------------------------------------------------------------- */
/* API shapes (mirror backend/app/schemas/codes.py)                            */
/* -------------------------------------------------------------------------- */
interface AdminCodeRow {
  id: string
  code: string
  description: string | null
  tier: 'pro' | 'teams'
  duration_days: number
  max_redemptions: number | null
  redemption_count: number
  expires_at: string | null
  is_active: boolean
  created_at: string
  created_by: string | null
}

interface AdminRedemptionRow {
  user_id: number
  email: string | null
  redeemed_at: string
  access_expires_at: string
}

/* -------------------------------------------------------------------------- */
/* Date formatting                                                             */
/* -------------------------------------------------------------------------- */
function fmtDate(iso: string | null): string {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function fmtDateTime(iso: string | null): string {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

/* -------------------------------------------------------------------------- */
/* Page                                                                        */
/* -------------------------------------------------------------------------- */
export default function AdminCodes() {
  const [codes, setCodes] = useState<AdminCodeRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [generateOpen, setGenerateOpen] = useState(false)
  const [generatedBatch, setGeneratedBatch] = useState<AdminCodeRow[] | null>(null)
  const [redemptionsFor, setRedemptionsFor] = useState<AdminCodeRow | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  // Auto-dismiss the bottom toast after 4s — these are confirmations
  // ("X users downgraded"), not errors that need to stick around.
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 4000)
    return () => window.clearTimeout(t)
  }, [toast])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const rows = await adminFetchJson<AdminCodeRow[]>('/admin/codes')
      setCodes(rows)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load codes')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const totalActive = useMemo(() => codes.filter((c) => c.is_active).length, [codes])

  const handleToggleActive = async (row: AdminCodeRow) => {
    setBusyId(row.id)
    try {
      const updated = await adminFetchJson<AdminCodeRow>(`/admin/codes/${row.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !row.is_active }),
      })
      setCodes((prev) => prev.map((c) => (c.id === row.id ? updated : c)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed')
    } finally {
      setBusyId(null)
    }
  }

  const handleExpireCheck = async () => {
    try {
      const res = await adminFetchJson<{ downgraded_count: number }>('/admin/codes/expire-check', {
        method: 'POST',
      })
      const n = res.downgraded_count
      setToast(`${n} user${n === 1 ? '' : 's'} downgraded to free`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Expire check failed')
    }
  }

  return (
    <>
      <div className="admin-page-head">
        <h1 className="admin-page-title">Codes</h1>
      </div>

      <div className="admin-codes-bar">
        <div className="admin-codes-summary">
          {loading ? (
            '- codes'
          ) : (
            <>
              <strong>{codes.length.toLocaleString()}</strong> code{codes.length === 1 ? '' : 's'},{' '}
              <strong>{totalActive.toLocaleString()}</strong> active
            </>
          )}
        </div>
        <button
          type="button"
          className="admin-btn admin-btn-primary"
          onClick={() => setGenerateOpen(true)}
        >
          Generate Codes
        </button>
      </div>

      {error ? (
        <div className="admin-error" role="alert">
          {error}
        </div>
      ) : null}

      <div className="admin-table-wrap">
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Description</th>
                <th>Tier</th>
                <th>Duration</th>
                <th>Redeemed</th>
                <th>Limit</th>
                <th>Code Expires</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={9} className="admin-table-empty">
                    Loading…
                  </td>
                </tr>
              ) : codes.length === 0 ? (
                <tr>
                  <td colSpan={9} className="admin-table-empty">
                    No codes generated yet.
                  </td>
                </tr>
              ) : (
                codes.map((c) => {
                  const limit = c.max_redemptions == null ? '∞' : c.max_redemptions.toLocaleString()
                  const redeemedLabel = `${c.redemption_count.toLocaleString()} / ${limit}`
                  const isBusy = busyId === c.id
                  return (
                    <tr key={c.id} className={c.is_active ? undefined : 'admin-row-inactive'}>
                      <td>
                        <CodeCell code={c.code} />
                      </td>
                      <td className="admin-codes-desc">{c.description || '-'}</td>
                      <td>
                        <span
                          className={`admin-pill ${c.tier === 'pro' ? 'admin-pill-blue' : 'admin-pill-purple'}`}
                        >
                          {c.tier === 'pro' ? 'Pro' : 'Teams'}
                        </span>
                      </td>
                      <td className="num">{c.duration_days} days</td>
                      <td className="num">{redeemedLabel}</td>
                      <td className="num">{limit}</td>
                      <td>{c.expires_at ? fmtDate(c.expires_at) : 'Never'}</td>
                      <td>
                        <span
                          className={`admin-pill ${c.is_active ? 'admin-pill-green' : 'admin-pill-grey'}`}
                        >
                          {c.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td>
                        <div className="admin-row-actions">
                          <button
                            type="button"
                            className="admin-btn admin-btn-sm"
                            onClick={() => setRedemptionsFor(c)}
                            disabled={isBusy}
                          >
                            View redemptions
                          </button>
                          <button
                            type="button"
                            className="admin-btn admin-btn-sm"
                            onClick={() => {
                              void handleToggleActive(c)
                            }}
                            disabled={isBusy}
                          >
                            {isBusy ? '…' : c.is_active ? 'Deactivate' : 'Reactivate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="admin-codes-foot">
        <button type="button" className="admin-btn admin-btn-sm" onClick={handleExpireCheck}>
          Run expiry check
        </button>
        <span className="admin-codes-foot-note">
          Sweeps every user whose Pro/Teams trial has ended and resets them to the free tier.
        </span>
      </div>

      {toast ? (
        <div className="admin-toast" role="status">
          {toast}
        </div>
      ) : null}

      {generateOpen ? (
        <GenerateCodesModal
          onClose={() => setGenerateOpen(false)}
          onGenerated={(batch) => {
            // Splice the new rows in front of the existing list and show
            // them in a copyable list panel — no need to refetch.
            setCodes((prev) => [...batch, ...prev])
            setGeneratedBatch(batch)
            setGenerateOpen(false)
          }}
        />
      ) : null}

      {generatedBatch ? (
        <GeneratedCodesPanel batch={generatedBatch} onClose={() => setGeneratedBatch(null)} />
      ) : null}

      {redemptionsFor ? (
        <RedemptionsPanel code={redemptionsFor} onClose={() => setRedemptionsFor(null)} />
      ) : null}
    </>
  )
}

/* ------------------------------------------------------------------------ */
/* Code cell — monospace + copy-on-click                                     */
/* ------------------------------------------------------------------------ */
function CodeCell({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard refused (insecure context) — silent */
    }
  }
  return (
    <button
      type="button"
      className="admin-codes-code-cell"
      onClick={handleCopy}
      title={copied ? 'Copied!' : 'Click to copy'}
    >
      <span className="admin-codes-code-text">{code}</span>
      <span className={`admin-codes-code-copy${copied ? ' is-copied' : ''}`} aria-hidden="true">
        {copied ? '✓' : '⧉'}
      </span>
    </button>
  )
}

/* ------------------------------------------------------------------------ */
/* Generate modal                                                            */
/* ------------------------------------------------------------------------ */
function GenerateCodesModal({
  onClose,
  onGenerated,
}: {
  onClose: () => void
  onGenerated: (batch: AdminCodeRow[]) => void
}) {
  const [description, setDescription] = useState('')
  const [tier, setTier] = useState<'pro' | 'teams'>('pro')
  const [durationDays, setDurationDays] = useState('90')
  const [maxRedemptions, setMaxRedemptions] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [createdBy, setCreatedBy] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const dur = Number(durationDays)
    const qty = Number(quantity)
    if (!Number.isFinite(dur) || dur < 1) {
      setErr('Duration must be at least 1 day')
      return
    }
    if (!Number.isFinite(qty) || qty < 1 || qty > 100) {
      setErr('Quantity must be between 1 and 100')
      return
    }
    setErr(null)
    setSubmitting(true)
    try {
      // The backend expects null (not "") for unset optional fields.
      const body = {
        description: description.trim() || null,
        tier,
        duration_days: dur,
        max_redemptions: maxRedemptions.trim() ? Number(maxRedemptions) : null,
        // Datetime input gives YYYY-MM-DD; parse to a midnight UTC ISO so
        // the backend stores a real timestamp.
        expires_at: expiresAt ? new Date(`${expiresAt}T23:59:59`).toISOString() : null,
        created_by: createdBy.trim() || null,
        quantity: qty,
      }
      const res = await adminFetch('/admin/codes', {
        method: 'POST',
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error(`Generate failed (${res.status})`)
      const data = (await res.json()) as { codes: AdminCodeRow[] }
      onGenerated(data.codes)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Generate failed')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="admin-modal-backdrop" role="dialog" aria-modal="true">
      <div className="admin-modal admin-codes-modal" onClick={(e) => e.stopPropagation()}>
        <h3 className="admin-modal-title">Generate codes</h3>
        <p className="admin-modal-sub">
          Each code has the same metadata; users redeem them individually.
        </p>
        <form className="admin-codes-form" onSubmit={handleSubmit}>
          <label className="admin-codes-form-row">
            <span>Description</span>
            <input
              className="admin-input"
              type="text"
              placeholder="HackNation beta batch"
              value={description}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setDescription(e.target.value)}
            />
          </label>

          <div className="admin-codes-form-row admin-codes-form-grid">
            <label>
              <span>Tier</span>
              <select
                className="admin-select"
                value={tier}
                onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                  setTier(e.target.value as 'pro' | 'teams')
                }
              >
                <option value="pro">Pro</option>
                <option value="teams">Teams</option>
              </select>
            </label>
            <label>
              <span>Duration</span>
              <div className="admin-codes-form-inline">
                <input
                  className="admin-input"
                  type="number"
                  min={1}
                  value={durationDays}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setDurationDays(e.target.value)}
                />
                <span className="admin-codes-form-suffix">days</span>
              </div>
            </label>
          </div>

          <div className="admin-codes-form-row admin-codes-form-grid">
            <label>
              <span>Max redemptions per code</span>
              <input
                className="admin-input"
                type="number"
                min={1}
                placeholder="Unlimited"
                value={maxRedemptions}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setMaxRedemptions(e.target.value)}
              />
            </label>
            <label>
              <span>Code expiry date</span>
              <input
                className="admin-input"
                type="date"
                value={expiresAt}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setExpiresAt(e.target.value)}
              />
            </label>
          </div>

          <div className="admin-codes-form-row admin-codes-form-grid">
            <label>
              <span>Created by</span>
              <input
                className="admin-input"
                type="text"
                placeholder="Your name"
                value={createdBy}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setCreatedBy(e.target.value)}
              />
            </label>
            <label>
              <span>Quantity</span>
              <input
                className="admin-input"
                type="number"
                min={1}
                max={100}
                value={quantity}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setQuantity(e.target.value)}
              />
            </label>
          </div>

          {err ? (
            <div className="admin-error" role="alert">
              {err}
            </div>
          ) : null}

          <div className="admin-modal-foot">
            <button type="button" className="admin-btn admin-btn-sm" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="admin-btn admin-btn-primary admin-btn-sm"
              disabled={submitting}
            >
              {submitting ? 'Generating…' : 'Generate'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------------ */
/* Generated codes panel — copyable list shown post-generate                 */
/* ------------------------------------------------------------------------ */
function GeneratedCodesPanel({ batch, onClose }: { batch: AdminCodeRow[]; onClose: () => void }) {
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [copiedAll, setCopiedAll] = useState(false)

  const copyOne = async (id: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code)
      setCopiedId(id)
      window.setTimeout(() => setCopiedId(null), 1500)
    } catch {
      /* ignore */
    }
  }

  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(batch.map((c) => c.code).join('\n'))
      setCopiedAll(true)
      window.setTimeout(() => setCopiedAll(false), 1500)
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="admin-modal-backdrop" role="dialog" aria-modal="true">
      <div className="admin-modal admin-codes-modal" onClick={(e) => e.stopPropagation()}>
        <h3 className="admin-modal-title">
          Generated {batch.length} code{batch.length === 1 ? '' : 's'}
        </h3>
        <p className="admin-modal-sub">Copy these now. They're listed in the table below too.</p>
        <ul className="admin-codes-generated-list">
          {batch.map((c) => (
            <li key={c.id}>
              <span className="admin-codes-code-text">{c.code}</span>
              <button
                type="button"
                className="admin-btn admin-btn-sm"
                onClick={() => {
                  void copyOne(c.id, c.code)
                }}
              >
                {copiedId === c.id ? 'Copied' : 'Copy'}
              </button>
            </li>
          ))}
        </ul>
        <div className="admin-modal-foot">
          <button
            type="button"
            className="admin-btn admin-btn-sm"
            onClick={() => {
              void copyAll()
            }}
          >
            {copiedAll ? 'Copied all ✓' : 'Copy All'}
          </button>
          <button
            type="button"
            className="admin-btn admin-btn-primary admin-btn-sm"
            onClick={onClose}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------------ */
/* Redemptions slide-over                                                    */
/* ------------------------------------------------------------------------ */
function RedemptionsPanel({ code, onClose }: { code: AdminCodeRow; onClose: () => void }) {
  const [rows, setRows] = useState<AdminRedemptionRow[] | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    adminFetchJson<{ redemptions: AdminRedemptionRow[] }>(`/admin/codes/${code.id}/redemptions`)
      .then((data) => {
        if (!cancelled) setRows(data.redemptions)
      })
      .catch((e: Error) => {
        if (!cancelled) setErr(e.message)
      })
    return () => {
      cancelled = true
    }
  }, [code.id])

  return (
    <div className="admin-slideover-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <aside className="admin-slideover" onClick={(e) => e.stopPropagation()}>
        <header className="admin-slideover-head">
          <div>
            <h3 className="admin-slideover-title">Redemptions</h3>
            <p className="admin-slideover-sub">
              <span className="admin-codes-code-text">{code.code}</span>
              {code.description ? ` · ${code.description}` : ''}
            </p>
          </div>
          <button
            type="button"
            className="admin-btn admin-btn-sm admin-slideover-close"
            onClick={onClose}
            aria-label="Close"
          >
            ×
          </button>
        </header>
        <div className="admin-slideover-body">
          {err ? <div className="admin-error">{err}</div> : null}
          {!rows ? (
            <div className="admin-slideover-empty">Loading…</div>
          ) : rows.length === 0 ? (
            <div className="admin-slideover-empty">No redemptions yet.</div>
          ) : (
            <table className="admin-table admin-table-compact">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Redeemed</th>
                  <th>Access expires</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.user_id}-${r.redeemed_at}`}>
                    <td>{r.email || `user #${r.user_id}`}</td>
                    <td>{fmtDateTime(r.redeemed_at)}</td>
                    <td>{fmtDateTime(r.access_expires_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </aside>
    </div>
  )
}
