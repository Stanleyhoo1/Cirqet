import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { adminFetchJson } from '../../lib/adminApi'
import { Pagination } from './Users'

interface AdminComponentRow {
  id: string
  mpn: string | null
  manufacturer: string | null
  description: string | null
  category: string | null
  supplier_count: number
  last_synced_at: string | null
}

interface ComponentsResponse {
  components: AdminComponentRow[]
  total_count: number
  page: number
  page_size: number
  total_pages: number
}

/* The supplier dropdown is sourced from the dashboard's per_supplier list
 * (already cached by the time the user navigates here). To keep the
 * Components page self-sufficient we hit /admin/stats once on mount. */
function useSupplierList(): string[] {
  const [list, setList] = useState<string[]>([])
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const stats = await adminFetchJson<{
          database_health?: { per_supplier?: { supplier: string }[] }
        }>('/admin/stats')
        if (cancelled) return
        const suppliers = (stats.database_health?.per_supplier ?? [])
          .map((s) => s.supplier)
          .filter((s): s is string => typeof s === 'string' && s.length > 0)
        setList(suppliers)
      } catch {
        // Failure is non-fatal — the dropdown just stays at "All".
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])
  return list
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

export default function Components() {
  const [data, setData] = useState<ComponentsResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [supplier, setSupplier] = useState('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)

  const suppliers = useSupplierList()

  // 300ms debounce on the search input.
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

  const fetchComponents = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
      })
      if (debouncedSearch) params.set('search', debouncedSearch)
      if (supplier && supplier !== 'all') params.set('supplier', supplier)
      const res = await adminFetchJson<ComponentsResponse>(`/admin/components?${params.toString()}`)
      setData(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load components')
    } finally {
      setLoading(false)
    }
  }, [page, pageSize, debouncedSearch, supplier])

  useEffect(() => {
    void fetchComponents()
  }, [fetchComponents])

  const totalCountLabel = useMemo(
    () => (data ? `${data.total_count.toLocaleString()} components` : '- components'),
    [data],
  )

  return (
    <>
      <header className="admin-page-head">
        <h1 className="admin-page-title">Components</h1>
      </header>

      <div className="admin-filter-bar">
        <div className="admin-filter-bar-left">
          <span className="admin-total-count">{totalCountLabel}</span>
        </div>
        <div className="admin-filter-bar-right">
          <input
            type="search"
            className="admin-input"
            placeholder="Search MPN or description…"
            value={search}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
            aria-label="Search components"
          />
          <select
            className="admin-select"
            value={supplier}
            onChange={(e) => {
              setSupplier(e.target.value)
              setPage(1)
            }}
            aria-label="Filter by supplier"
          >
            <option value="all">All suppliers</option>
            {suppliers.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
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
                <th>MPN</th>
                <th>Manufacturer</th>
                <th>Description</th>
                <th>Category</th>
                <th className="num">Suppliers</th>
                <th>Last Synced</th>
              </tr>
            </thead>
            <tbody>
              {loading && !data ? (
                <tr>
                  <td colSpan={6} className="admin-table-empty">
                    Loading…
                  </td>
                </tr>
              ) : data && data.components.length === 0 ? (
                <tr>
                  <td colSpan={6} className="admin-table-empty">
                    No components match.
                  </td>
                </tr>
              ) : (
                data?.components.map((c) => (
                  <tr key={c.id}>
                    <td>{c.mpn || '-'}</td>
                    <td>{c.manufacturer || '-'}</td>
                    <td
                      title={c.description || ''}
                      style={{
                        maxWidth: 360,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {c.description || '-'}
                    </td>
                    <td>{c.category || '-'}</td>
                    <td className="num">{c.supplier_count.toLocaleString()}</td>
                    <td>{fmtRelative(c.last_synced_at)}</td>
                  </tr>
                ))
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
    </>
  )
}
