import { useCallback, useEffect, useState } from 'react'
import { fetchAudit, type AdminAuditResponse } from '../../lib/adminApi'
import { Pagination } from './Users'

/**
 * Read-only view of the append-only admin audit log: admin mutations
 * (ban/unban, promo create/edit/delete) plus table-viewer access. Newest
 * first. There's no write path here — the log is append-only server-side.
 */
function fmtTime(iso: string): string {
  const ts = new Date(iso).getTime()
  if (!Number.isFinite(ts)) return iso
  return new Date(ts).toLocaleString()
}

function fmtDetail(detail: Record<string, unknown> | null): string {
  if (!detail || Object.keys(detail).length === 0) return '-'
  return Object.entries(detail)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`)
    .join(' · ')
}

export default function AuditLog() {
  const [data, setData] = useState<AdminAuditResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setData(await fetchAudit(page, pageSize))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load audit log.')
    } finally {
      setLoading(false)
    }
  }, [page, pageSize])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="admin-page">
      <header className="admin-page-head">
        <h1 className="admin-page-title">Audit Log</h1>
        <p style={{ opacity: 0.7, fontSize: '0.85rem', marginTop: 4 }}>
          Admin actions and raw-table access, newest first. Append-only.
        </p>
      </header>

      {error ? (
        <div className="admin-error" role="alert">
          {error}
        </div>
      ) : null}

      <div className="admin-table-wrap" style={{ overflowX: 'auto' }}>
        <table className="admin-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Action</th>
              <th>Target</th>
              <th>Detail</th>
              <th>IP</th>
            </tr>
          </thead>
          <tbody>
            {loading && !data ? (
              <tr>
                <td colSpan={5}>Loading…</td>
              </tr>
            ) : data && data.entries.length === 0 ? (
              <tr>
                <td colSpan={5}>No audit entries yet.</td>
              </tr>
            ) : (
              (data?.entries ?? []).map((e) => (
                <tr key={e.id}>
                  <td>{fmtTime(e.created_at)}</td>
                  <td>
                    <code>{e.action}</code>
                  </td>
                  <td>
                    {e.target_type
                      ? `${e.target_type}${e.target_id ? ` #${e.target_id}` : ''}`
                      : '-'}
                  </td>
                  <td>{fmtDetail(e.detail)}</td>
                  <td>{e.ip || '-'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {data ? (
        <Pagination
          page={data.page}
          totalPages={data.total_pages}
          pageSize={pageSize}
          onPrev={() => setPage((p) => Math.max(1, p - 1))}
          onNext={() => setPage((p) => p + 1)}
          onChangePageSize={(n) => {
            setPageSize(n)
            setPage(1)
          }}
        />
      ) : null}
    </div>
  )
}
