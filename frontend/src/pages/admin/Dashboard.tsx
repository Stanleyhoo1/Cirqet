import { useCallback, useEffect, useState } from 'react'
import { adminFetchJson } from '../../lib/adminApi'

interface TopQuery {
  query: string
  count: number
}

interface SupplierHealth {
  supplier: string
  component_count: number
  last_synced_at: string | null
}

interface AdminStats {
  users: {
    total_users: number
    new_this_week: number
    activated: number
    never_searched: number
  }
  searches: {
    total_searches: number
    searches_today: number
    searches_this_week: number
    zero_result_searches: number
    top_queries: TopQuery[]
  }
  bom_builds: {
    total_builds: number
    builds_this_week: number
    avg_components_per_build: number
  }
  chat: {
    total_sessions: number
    sessions_this_week: number
  }
  database_health: {
    per_supplier: SupplierHealth[]
    stale_suppliers: string[]
  }
}

function StatCard({
  label,
  value,
  sub,
  warn,
}: {
  label: string
  value: number | string
  sub?: string
  warn?: boolean
}) {
  return (
    <div className={`admin-stat-card${warn ? ' warn' : ''}`}>
      <p className="admin-stat-card-label">{label}</p>
      <p className="admin-stat-card-value">{value}</p>
      {sub ? <p className="admin-stat-card-sub">{sub}</p> : null}
    </div>
  )
}

/** Format a stat value with thousands separators, gracefully handling
 *  decimals (avg_components_per_build) and missing data. */
function fmtCount(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '-'
  if (Number.isInteger(n)) return n.toLocaleString()
  return n.toFixed(2)
}

function relativeFromNow(iso: string | null): string {
  if (!iso) return 'Never'
  const ts = new Date(iso).getTime()
  if (!Number.isFinite(ts)) return '-'
  const diff = Date.now() - ts
  const sec = 1000,
    min = 60 * sec,
    hr = 60 * min,
    day = 24 * hr
  if (diff < min) return 'just now'
  if (diff < hr) return `${Math.floor(diff / min)}m ago`
  if (diff < day) return `${Math.floor(diff / hr)}h ago`
  if (diff < 7 * day) return `${Math.floor(diff / day)}d ago`
  return new Date(ts).toLocaleDateString()
}

/** Map supplier `last_synced_at` to a status pill. The thresholds mirror
 *  the spec: <24h fresh, 24–48h stale, >48h or null critical. */
function supplierStatus(iso: string | null): { label: string; cls: string } {
  if (!iso) return { label: 'Critical', cls: 'admin-pill admin-pill-red' }
  const ageMs = Date.now() - new Date(iso).getTime()
  const hr = 1000 * 60 * 60
  if (ageMs < 24 * hr) return { label: 'Fresh', cls: 'admin-pill admin-pill-green' }
  if (ageMs < 48 * hr) return { label: 'Stale', cls: 'admin-pill admin-pill-amber' }
  return { label: 'Critical', cls: 'admin-pill admin-pill-red' }
}

export default function Dashboard() {
  const [stats, setStats] = useState<AdminStats | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [lastUpdated, setLastUpdated] = useState<number | null>(null)
  // re-render tick so the "last updated X seconds ago" label refreshes
  // without us re-fetching anything.
  const [, setNow] = useState(0)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await adminFetchJson<AdminStats>('/admin/stats')
      setStats(data)
      setLastUpdated(Date.now())
    } catch (err) {
      // 403s flip the gate elsewhere; everything else surfaces here.
      setError(err instanceof Error ? err.message : 'Failed to load stats')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Tick once a second for the "last updated" counter.
  useEffect(() => {
    const id = window.setInterval(() => setNow((n) => n + 1), 1000)
    return () => window.clearInterval(id)
  }, [])

  const lastUpdatedLabel =
    lastUpdated == null
      ? 'Never'
      : `${Math.max(0, Math.floor((Date.now() - lastUpdated) / 1000))} seconds ago`

  const u = stats?.users
  const s = stats?.searches
  const b = stats?.bom_builds
  const c = stats?.chat
  const db = stats?.database_health

  const activationRate =
    u && u.total_users > 0 ? Math.round((u.activated / u.total_users) * 100) : 0

  return (
    <>
      <header className="admin-page-head">
        <h1 className="admin-page-title">Beta Dashboard</h1>
        <div className="admin-refresh">
          <span>Last updated {lastUpdatedLabel}</span>
          <button
            type="button"
            className="admin-btn admin-btn-primary"
            onClick={() => {
              void refresh()
            }}
            disabled={loading}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>

      {error ? (
        <div className="admin-error" role="alert">
          {error}
        </div>
      ) : null}

      {/* Section 1 — Users */}
      <section className="admin-section">
        <h2 className="admin-section-title">Users</h2>
        <div className="admin-stat-grid">
          <StatCard label="Total Users" value={fmtCount(u?.total_users)} />
          <StatCard label="New This Week" value={fmtCount(u?.new_this_week)} />
          <StatCard label="Activated" value={fmtCount(u?.activated)} />
          <StatCard label="Never Searched" value={fmtCount(u?.never_searched)} />
        </div>
        <p className="admin-section-summary">
          Activation rate: <strong>{u ? `${activationRate}%` : '-'}</strong>
        </p>
      </section>

      {/* Section 2 — Searches */}
      <section className="admin-section">
        <h2 className="admin-section-title">Searches</h2>
        <div className="admin-stat-grid">
          <StatCard label="Total Searches" value={fmtCount(s?.total_searches)} />
          <StatCard label="Today" value={fmtCount(s?.searches_today)} />
          <StatCard label="This Week" value={fmtCount(s?.searches_this_week)} />
          <StatCard
            label="Zero-Result Searches"
            value={fmtCount(s?.zero_result_searches)}
            warn={(s?.zero_result_searches ?? 0) > 20}
          />
        </div>
        <h3 className="admin-section-title" style={{ marginTop: 22 }}>
          Top Search Queries
        </h3>
        <div className="admin-table-wrap">
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Query</th>
                  <th className="num">Count</th>
                </tr>
              </thead>
              <tbody>
                {(s?.top_queries ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={2} className="admin-table-empty">
                      No searches yet.
                    </td>
                  </tr>
                ) : (
                  s!.top_queries.map((q, i) => (
                    <tr key={`${q.query}-${i}`}>
                      <td>{q.query || '(empty)'}</td>
                      <td className="num">{q.count.toLocaleString()}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Section 3 — Builds & Chat */}
      <section className="admin-section">
        <h2 className="admin-section-title">Builds &amp; Chat</h2>
        <div className="admin-stat-grid">
          <StatCard label="Total BOMs" value={fmtCount(b?.total_builds)} />
          <StatCard label="BOMs This Week" value={fmtCount(b?.builds_this_week)} />
          <StatCard label="Avg Components/BOM" value={fmtCount(b?.avg_components_per_build)} />
          <StatCard label="Chat Sessions" value={fmtCount(c?.total_sessions)} />
          <StatCard label="Sessions This Week" value={fmtCount(c?.sessions_this_week)} />
        </div>
      </section>

      {/* Section 4 — Database health */}
      <section className="admin-section">
        <h2 className="admin-section-title">Database Health</h2>
        <div className="admin-table-wrap">
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Supplier</th>
                  <th className="num">Components</th>
                  <th>Last Synced</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(db?.per_supplier ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="admin-table-empty">
                      No supplier data.
                    </td>
                  </tr>
                ) : (
                  db!.per_supplier.map((row) => {
                    const status = supplierStatus(row.last_synced_at)
                    return (
                      <tr key={row.supplier}>
                        <td>{row.supplier}</td>
                        <td className="num">{row.component_count.toLocaleString()}</td>
                        <td>{relativeFromNow(row.last_synced_at)}</td>
                        <td>
                          <span className={status.cls}>{status.label}</span>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </>
  )
}
