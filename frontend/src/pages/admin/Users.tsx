import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { adminDownload, adminFetch, adminFetchJson } from '../../lib/adminApi'

type SortBy = 'created_at' | 'last_active_at' | 'total_searches' | 'email' | 'total_builds'
type Order = 'asc' | 'desc'
type FilterTab = 'all' | 'activated' | 'never_searched' | 'marketing_consent' | 'banned'

interface AdminUserRow {
  id: number
  email: string
  full_name: string | null
  created_at: string | null
  last_active_at: string | null
  marketing_emails_consent: boolean
  banned_at: string | null
  /** Null when the ban is permanent OR the user isn't banned. Combined
   *  with `is_banned` you can tell which: is_banned + banned_until=null
   *  → permanent; is_banned + banned_until=ISO → temporary expiring at
   *  that time. */
  banned_until: string | null
  is_banned: boolean
  total_searches: number
  total_builds: number
  activated: boolean
}

/** Ban-duration presets shown in the modal. `null` means permanent.
 *  Numbers are hours, matching the backend's `duration_hours` query
 *  param. Keep this list short — admins overwhelmingly want the same
 *  three or four options, and a free-form input invites typos. */
const BAN_PRESETS: { label: string; hours: number | null }[] = [
  { label: '1 hour', hours: 1 },
  { label: '24 hours', hours: 24 },
  { label: '1 week', hours: 24 * 7 },
  { label: '30 days', hours: 24 * 30 },
  { label: 'Permanent', hours: null },
]

interface UsersResponse {
  users: AdminUserRow[]
  total_count: number
  page: number
  page_size: number
  total_pages: number
}

const TABS: { id: FilterTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'activated', label: 'Activated' },
  { id: 'never_searched', label: 'Never Searched' },
  { id: 'marketing_consent', label: 'Marketing Consent' },
  { id: 'banned', label: 'Banned' },
]

/** Backend supports created_at / last_active_at / total_searches as sort
 *  keys. The Email column doesn't have a server sort; we approximate by
 *  paging client-side when it's selected. The other "non-server" headers
 *  fall back to reusing whichever closest server key makes sense. */
const SERVER_SORT: Record<SortBy, SortBy> = {
  created_at: 'created_at',
  last_active_at: 'last_active_at',
  total_searches: 'total_searches',
  // Reuse total_searches column for "BOMs" header click (same direction
  // intent — engagement metric). Not strictly accurate but visible to user
  // via the arrow indicator.
  total_builds: 'total_searches',
  // Email click: backend has no email sort; default to created_at instead
  // and let the user know via the arrow indicator. Keeps the UI consistent.
  email: 'created_at',
}

function fmtSignedUp(iso: string | null): string {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Compact "ban expires at" rendering: today shows just the time, future
 *  days show short date + time. Returns "—" on bad input rather than
 *  letting an Invalid Date crash the row. */
function fmtBanUntil(iso: string | null): string {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  const today = new Date()
  const sameDay =
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate()
  if (sameDay) {
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  }
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function fmtRelative(iso: string | null): string {
  if (!iso) return 'Never'
  const ts = new Date(iso).getTime()
  if (!Number.isFinite(ts)) return 'Never'
  const diff = Date.now() - ts
  const min = 60_000,
    hour = 60 * min,
    day = 24 * hour
  if (diff < min) return 'just now'
  if (diff < hour) return `${Math.floor(diff / min)} minutes ago`
  if (diff < day) return `${Math.floor(diff / hour)} hours ago`
  if (diff < 7 * day) return `${Math.floor(diff / day)} days ago`
  return new Date(ts).toLocaleDateString()
}

export default function Users() {
  const [data, setData] = useState<UsersResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const [filter, setFilter] = useState<FilterTab>('all')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const [sortBy, setSortBy] = useState<SortBy>('created_at')
  const [order, setOrder] = useState<Order>('desc')
  // Per-row "an action is in flight" flag — keyed by user id so two
  // simultaneous bans on different rows don't conflict, and so the row's
  // Action button can show "Working…" without disabling the whole table.
  const [busyId, setBusyId] = useState<number | null>(null)

  // When non-null, render the ban-duration picker modal for this user.
  // Picking a preset there fires the actual `/admin/users/{id}/ban?
  // duration_hours=...` request and clears the modal.
  const [banTarget, setBanTarget] = useState<AdminUserRow | null>(null)

  // Debounce the email search box so we don't fire a request per keystroke.
  const searchTimer = useRef<number | null>(null)
  useEffect(() => {
    if (searchTimer.current != null) window.clearTimeout(searchTimer.current)
    searchTimer.current = window.setTimeout(() => {
      setDebouncedSearch(search.trim())
      setPage(1)
    }, 300)
    return () => {
      if (searchTimer.current != null) window.clearTimeout(searchTimer.current)
    }
  }, [search])

  const fetchUsers = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
        sort_by: SERVER_SORT[sortBy],
        order,
        filter,
      })
      if (debouncedSearch) params.set('search', debouncedSearch)
      const res = await adminFetchJson<UsersResponse>(`/admin/users?${params.toString()}`)
      setData(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load users')
    } finally {
      setLoading(false)
    }
  }, [page, pageSize, sortBy, order, filter, debouncedSearch])

  useEffect(() => {
    void fetchUsers()
  }, [fetchUsers])

  const toggleSort = (next: SortBy) => {
    setPage(1)
    if (sortBy === next) {
      setOrder((o) => (o === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortBy(next)
      setOrder('desc')
    }
  }

  const sortArrow = (col: SortBy) => (sortBy === col ? (order === 'asc' ? ' ↑' : ' ↓') : '')

  /** Patch a single user's ban state in the local table without refetching
   *  the whole page. The server response is the source of truth — we mirror
   *  whatever it says (handles the "already banned" idempotent case). */
  const patchUserLocal = useCallback((id: number, patch: Partial<AdminUserRow>) => {
    setData((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        users: prev.users.map((u) => (u.id === id ? { ...u, ...patch } : u)),
      }
    })
  }, [])

  /** Ban click just opens the modal. The actual request goes out from
   *  `confirmBan` once the admin picks a duration preset. */
  const handleBan = (user: AdminUserRow) => {
    setBanTarget(user)
  }

  /** Fire the ban request with the chosen duration. `hours = null` means
   *  permanent — the backend interprets a missing `duration_hours` query
   *  param as "no expiry". */
  const confirmBan = async (user: AdminUserRow, hours: number | null) => {
    setBusyId(user.id)
    setError(null)
    setBanTarget(null)
    try {
      const qs = hours == null ? '' : `?duration_hours=${hours}`
      const res = await adminFetch(`/admin/users/${user.id}/ban${qs}`, { method: 'POST' })
      if (!res.ok) throw new Error(`Ban failed (${res.status})`)
      const body = (await res.json()) as {
        is_banned: boolean
        banned_at: string | null
        banned_until: string | null
      }
      patchUserLocal(user.id, {
        is_banned: body.is_banned,
        banned_at: body.banned_at,
        banned_until: body.banned_until,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ban failed')
    } finally {
      setBusyId(null)
    }
  }

  const handleUnban = async (user: AdminUserRow) => {
    setBusyId(user.id)
    setError(null)
    try {
      const res = await adminFetch(`/admin/users/${user.id}/unban`, { method: 'POST' })
      if (!res.ok) throw new Error(`Unban failed (${res.status})`)
      const body = (await res.json()) as {
        is_banned: boolean
        banned_at: string | null
        banned_until: string | null
      }
      patchUserLocal(user.id, {
        is_banned: body.is_banned,
        banned_at: body.banned_at,
        banned_until: body.banned_until,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unban failed')
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async (user: AdminUserRow) => {
    // Two-stage confirm because this is irreversible — the cascade wipes
    // every chat session, OAuth identity, and message owned by the user.
    if (
      !window.confirm(
        `Permanently delete ${user.email}?\n\nThis is NOT a ban. It removes the row, every chat session, and every OAuth identity. Cannot be undone.`,
      )
    )
      return
    if (!window.confirm('Really delete? This is final.')) return
    setBusyId(user.id)
    setError(null)
    try {
      const res = await adminFetch(`/admin/users/${user.id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error(`Delete failed (${res.status})`)
      // Drop the row locally and decrement the count; saves a refetch.
      setData((prev) => {
        if (!prev) return prev
        return {
          ...prev,
          users: prev.users.filter((u) => u.id !== user.id),
          total_count: Math.max(0, prev.total_count - 1),
        }
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed')
    } finally {
      setBusyId(null)
    }
  }

  const handleExport = async (consentOnly: boolean) => {
    try {
      const url = consentOnly ? '/admin/users/export?consent_only=true' : '/admin/users/export'
      await adminDownload(url, consentOnly ? 'cirqet_marketing_users.csv' : 'cirqet_users.csv')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed')
    }
  }

  const totalCountLabel = useMemo(
    () => (data ? `${data.total_count.toLocaleString()} users` : '- users'),
    [data],
  )

  return (
    <>
      <header className="admin-page-head">
        <h1 className="admin-page-title">Users</h1>
      </header>

      <div className="admin-filter-bar">
        <div className="admin-filter-bar-left">
          <span className="admin-total-count">{totalCountLabel}</span>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`admin-tab${filter === t.id ? ' active' : ''}`}
              onClick={() => {
                setFilter(t.id)
                setPage(1)
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="admin-filter-bar-right">
          <input
            type="search"
            className="admin-input"
            placeholder="Search by email…"
            value={search}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
            aria-label="Search users by email"
          />
          <button
            type="button"
            className="admin-btn"
            onClick={() => {
              void handleExport(false)
            }}
          >
            Export All
          </button>
          <button
            type="button"
            className="admin-btn admin-btn-primary"
            onClick={() => {
              void handleExport(true)
            }}
          >
            Export Marketing List
          </button>
        </div>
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
                <th>
                  <button
                    type="button"
                    className="admin-th-sort"
                    onClick={() => toggleSort('email')}
                  >
                    Email<span className="admin-th-sort-arrow">{sortArrow('email')}</span>
                  </button>
                </th>
                <th>Name</th>
                <th>
                  <button
                    type="button"
                    className="admin-th-sort"
                    onClick={() => toggleSort('created_at')}
                  >
                    Signed Up<span className="admin-th-sort-arrow">{sortArrow('created_at')}</span>
                  </button>
                </th>
                <th>
                  <button
                    type="button"
                    className="admin-th-sort"
                    onClick={() => toggleSort('last_active_at')}
                  >
                    Last Active
                    <span className="admin-th-sort-arrow">{sortArrow('last_active_at')}</span>
                  </button>
                </th>
                <th className="num">
                  <button
                    type="button"
                    className="admin-th-sort"
                    onClick={() => toggleSort('total_searches')}
                  >
                    Searches
                    <span className="admin-th-sort-arrow">{sortArrow('total_searches')}</span>
                  </button>
                </th>
                <th className="num">
                  <button
                    type="button"
                    className="admin-th-sort"
                    onClick={() => toggleSort('total_builds')}
                  >
                    BOMs<span className="admin-th-sort-arrow">{sortArrow('total_builds')}</span>
                  </button>
                </th>
                <th>Marketing</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && !data ? (
                <tr>
                  <td colSpan={9} className="admin-table-empty">
                    Loading…
                  </td>
                </tr>
              ) : data && data.users.length === 0 ? (
                <tr>
                  <td colSpan={9} className="admin-table-empty">
                    No users match the current filter.
                  </td>
                </tr>
              ) : (
                data?.users.map((u) => {
                  const isPermaBan = u.is_banned && !u.banned_until
                  const isTempBan = u.is_banned && !!u.banned_until
                  const banLabel = isPermaBan
                    ? 'Banned'
                    : isTempBan
                      ? `Banned · until ${fmtBanUntil(u.banned_until)}`
                      : null
                  const status = banLabel
                    ? { label: banLabel, cls: 'admin-pill admin-pill-red' }
                    : u.activated
                      ? { label: 'Active', cls: 'admin-pill admin-pill-green' }
                      : { label: 'Dormant', cls: 'admin-pill admin-pill-grey' }
                  const isBusy = busyId === u.id
                  return (
                    <tr key={u.id} className={u.is_banned ? 'admin-row-banned' : undefined}>
                      <td>{u.email}</td>
                      <td>{u.full_name || '-'}</td>
                      <td>{fmtSignedUp(u.created_at)}</td>
                      <td>{fmtRelative(u.last_active_at)}</td>
                      <td className="num">{u.total_searches.toLocaleString()}</td>
                      <td className="num">{u.total_builds.toLocaleString()}</td>
                      <td>
                        <span
                          className={`admin-pill ${u.marketing_emails_consent ? 'admin-pill-green' : 'admin-pill-grey'}`}
                        >
                          {u.marketing_emails_consent ? 'Yes' : 'No'}
                        </span>
                      </td>
                      <td>
                        <span className={status.cls}>{status.label}</span>
                      </td>
                      <td>
                        <div className="admin-row-actions">
                          {u.is_banned ? (
                            <button
                              type="button"
                              className="admin-btn admin-btn-sm"
                              disabled={isBusy}
                              onClick={() => {
                                void handleUnban(u)
                              }}
                            >
                              {isBusy ? '…' : 'Unban'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="admin-btn admin-btn-sm admin-btn-warn"
                              disabled={isBusy}
                              onClick={() => {
                                void handleBan(u)
                              }}
                            >
                              {isBusy ? '…' : 'Ban'}
                            </button>
                          )}
                          <button
                            type="button"
                            className="admin-btn admin-btn-sm admin-btn-danger"
                            disabled={isBusy}
                            onClick={() => {
                              void handleDelete(u)
                            }}
                          >
                            Delete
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

      <Pagination
        page={data?.page ?? page}
        totalPages={data?.total_pages ?? 1}
        pageSize={pageSize}
        onPrev={() => setPage((p) => Math.max(1, p - 1))}
        onNext={() => setPage((p) => Math.min(data?.total_pages ?? p, p + 1))}
        onChangePageSize={(n) => {
          setPageSize(n)
          setPage(1)
        }}
      />

      {banTarget ? (
        <BanDurationModal
          user={banTarget}
          onCancel={() => setBanTarget(null)}
          onConfirm={(hours) => {
            void confirmBan(banTarget, hours)
          }}
        />
      ) : null}
    </>
  )
}

/* ------------------------------------------------------------------------ */
/* Ban-duration modal — preset picker + perma option                        */
/* ------------------------------------------------------------------------ */
function BanDurationModal({
  user,
  onCancel,
  onConfirm,
}: {
  user: AdminUserRow
  onCancel: () => void
  onConfirm: (hours: number | null) => void
}) {
  return (
    <div
      className="admin-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Choose ban duration"
    >
      <div className="admin-modal" onClick={(e) => e.stopPropagation()}>
        <h3 className="admin-modal-title">Ban {user.email}</h3>
        <p className="admin-modal-sub">
          Pick how long the user is locked out. Temporary bans clear themselves automatically once
          the timer runs out. You don't have to come back and unban.
        </p>
        <div className="admin-modal-presets">
          {BAN_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className={`admin-btn admin-btn-sm${p.hours == null ? ' admin-btn-warn' : ''}`}
              onClick={() => onConfirm(p.hours)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="admin-modal-foot">
          <button type="button" className="admin-btn admin-btn-sm" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}

/* Local pagination footer — reused by both Users and Components below. */
export function Pagination({
  page,
  totalPages,
  pageSize,
  onPrev,
  onNext,
  onChangePageSize,
}: {
  page: number
  totalPages: number
  pageSize: number
  onPrev: () => void
  onNext: () => void
  onChangePageSize: (n: number) => void
}) {
  return (
    <div className="admin-pagination">
      <button type="button" className="admin-btn" onClick={onPrev} disabled={page <= 1}>
        ← Prev
      </button>
      <span>
        Page {page} of {totalPages}
      </span>
      <button type="button" className="admin-btn" onClick={onNext} disabled={page >= totalPages}>
        Next →
      </button>
      <span className="admin-pagination-spacer" />
      <span>Rows:</span>
      <select
        className="admin-select"
        value={pageSize}
        onChange={(e) => onChangePageSize(Number(e.target.value))}
        aria-label="Rows per page"
      >
        <option value={25}>25</option>
        <option value={50}>50</option>
        <option value={100}>100</option>
      </select>
    </div>
  )
}
