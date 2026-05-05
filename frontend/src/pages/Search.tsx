import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Badge, EmptyState, Skeleton } from '../components/ui'
import { useCart } from '../cart/CartContext'
import { useSaved } from '../lib/saved'
import { appendSearchHistory } from '../lib/searchHistory'
import './search.css'

/* -------------------------------------------------------------------------- */
/* API shape (mirrors the legacy /api/search/all response)                     */
/* -------------------------------------------------------------------------- */

interface RawListing {
  supplier: string
  supplier_pn?: string | null
  unit_price?: number | null
  stock_qty?: number | null
  product_url?: string | null
  image_url?: string | null
}

interface RawItem {
  id: string
  mpn?: string | null
  manufacturer?: string | null
  description?: string | null
  category?: string | null
  image_url?: string | null
  distance?: number | null
  listings?: RawListing[]
}

interface RawResponse {
  results?: RawItem[]
}

type StockLevel = 'in_stock' | 'low' | 'out' | 'unknown'

interface ResultCardModel {
  cardId: string
  partNo: string
  name: string
  description?: string
  category?: string
  supplier: string
  price: number | null
  stock: StockLevel
  stockQty: number | null
  matchScore: number // 0..1
  productUrl?: string
  imageUrl?: string
}

function classifyStock(qty: number | null | undefined): StockLevel {
  if (qty == null) return 'unknown'   // supplier didn't report — don't punish the listing
  if (qty <= 0) return 'out'
  if (qty < 10) return 'low'
  return 'in_stock'
}

function flattenItems(items: RawItem[]): ResultCardModel[] {
  const ds = items.map((i) => i.distance).filter((d): d is number => d != null)
  const minD = ds.length ? Math.min(...ds) : 0
  const maxD = ds.length ? Math.max(...ds) : 1
  const range = maxD - minD || 1

  const cards: ResultCardModel[] = []
  for (const item of items) {
    const score = item.distance != null ? 1 - (item.distance - minD) / range : 0.5
    const listings = item.listings ?? []
    if (listings.length === 0) {
      cards.push({
        cardId: item.id,
        partNo: item.mpn || item.id,
        name: item.mpn || item.manufacturer || item.id,
        description: item.description ?? undefined,
        category: item.category ?? undefined,
        supplier: '—',
        price: null,
        stock: 'out',
        stockQty: null,
        matchScore: score,
        imageUrl: item.image_url ?? undefined,
      })
      continue
    }
    for (const l of listings) {
      const partNo = l.supplier_pn || item.mpn || item.id
      cards.push({
        cardId: `${item.id}::${l.supplier}::${partNo}`,
        partNo,
        name: item.mpn || item.manufacturer || partNo,
        description: item.description ?? undefined,
        category: item.category ?? undefined,
        supplier: l.supplier,
        price: l.unit_price ?? null,
        stock: classifyStock(l.stock_qty),
        stockQty: l.stock_qty ?? null,
        matchScore: score,
        productUrl: l.product_url ?? undefined,
        imageUrl: l.image_url ?? item.image_url ?? undefined,
      })
    }
  }
  return cards
}

function fmtPrice(n: number | null): string {
  return n == null ? '—' : `$${n.toFixed(2)}`
}

/* -------------------------------------------------------------------------- */
/* Icons                                                                       */
/* -------------------------------------------------------------------------- */
const stroke = {
  fill: 'none' as const,
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
}
const SearchSVG = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
)
const PlusSVG = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M12 5v14" />
    <path d="M5 12h14" />
  </svg>
)
const CheckSVG = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="m5 12 5 5L20 7" />
  </svg>
)
const BookmarkSVG = ({ filled }: { filled: boolean }) => (
  <svg viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z" />
  </svg>
)

/* -------------------------------------------------------------------------- */
/* Dual-handle slider                                                          */
/* -------------------------------------------------------------------------- */
interface DualSliderProps {
  min: number
  max: number
  step?: number
  value: [number, number]
  onChange: (next: [number, number]) => void
}
function DualSlider({ min, max, step = 1, value, onChange }: DualSliderProps) {
  const [low, high] = value
  const range = max - min || 1
  const lowPct = ((low - min) / range) * 100
  const highPct = ((high - min) / range) * 100

  const handleLow = (e: ChangeEvent<HTMLInputElement>) => {
    const v = Math.min(parseFloat(e.target.value), high)
    onChange([v, high])
  }
  const handleHigh = (e: ChangeEvent<HTMLInputElement>) => {
    const v = Math.max(parseFloat(e.target.value), low)
    onChange([low, v])
  }

  return (
    <div className="dual-slider" aria-label="Price range">
      <div className="dual-slider-track">
        <div className="dual-slider-fill" style={{ left: `${lowPct}%`, right: `${100 - highPct}%` }} />
      </div>
      <input
        type="range"
        className="dual-slider-input"
        min={min}
        max={max}
        step={step}
        value={low}
        onChange={handleLow}
        aria-label="Minimum price"
      />
      <input
        type="range"
        className="dual-slider-input"
        min={min}
        max={max}
        step={step}
        value={high}
        onChange={handleHigh}
        aria-label="Maximum price"
      />
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Page component                                                              */
/* -------------------------------------------------------------------------- */
export default function Search() {
  const [params, setParams] = useSearchParams()
  const initialQ = params.get('q') ?? ''

  const [query, setQuery] = useState(initialQ)
  const [activeQuery, setActiveQuery] = useState(initialQ)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rawResults, setRawResults] = useState<RawItem[]>([])
  const [hasSearched, setHasSearched] = useState(false)

  // Filter state
  const [pickedCategories, setPickedCategories] = useState<Set<string>>(new Set())
  const [pickedSuppliers, setPickedSuppliers] = useState<Set<string>>(new Set())
  const [inStockOnly, setInStockOnly] = useState(false)
  const [priceRange, setPriceRange] = useState<[number, number]>([0, 100])

  const { addItem, items: cartItems } = useCart()
  const { isSaved, toggle: toggleSaved } = useSaved()

  // Reset filters whenever a fresh result set arrives.
  const resetFiltersForResults = (cards: ResultCardModel[]) => {
    setPickedCategories(new Set())
    setPickedSuppliers(new Set())
    setInStockOnly(false)
    const prices = cards.map((c) => c.price).filter((p): p is number => p != null)
    const maxP = prices.length ? Math.max(...prices) : 100
    setPriceRange([0, Math.max(1, Math.ceil(maxP))])
  }

  const runSearch = async (q: string) => {
    setLoading(true)
    setError(null)
    setHasSearched(true)
    setActiveQuery(q)
    try {
      const res = await fetch('/api/search/database', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, limit: 25 }),
      })
      if (!res.ok) {
        let detail = `Search failed (${res.status})`
        try {
          const body = await res.json()
          if (typeof body?.detail === 'string') detail = body.detail
        } catch { /* ignore */ }
        throw new Error(detail)
      }
      const data = (await res.json()) as RawResponse
      const items = Array.isArray(data.results) ? data.results : []
      setRawResults(items)
      const flat = flattenItems(items)
      resetFiltersForResults(flat)
      appendSearchHistory({ query: q, timestamp: Date.now(), resultCount: flat.length })
    } catch (e) {
      setRawResults([])
      setError(e instanceof Error ? e.message : 'Could not run search.')
    } finally {
      setLoading(false)
    }
  }

  // Trigger a search whenever the URL ?q changes (covers landing → /app/search nav).
  const lastFetchedQ = useRef<string | null>(null)
  useEffect(() => {
    const q = params.get('q')?.trim() ?? ''
    if (q && q !== lastFetchedQ.current) {
      lastFetchedQ.current = q
      setQuery(q)
      runSearch(q)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const q = query.trim()
    if (!q) return
    setParams({ q }, { replace: true })
    if (q !== lastFetchedQ.current) {
      lastFetchedQ.current = q
      runSearch(q)
    }
  }

  // Derived: flat cards + filter options + filtered list
  const allCards = useMemo(() => flattenItems(rawResults), [rawResults])

  const categoryOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const c of allCards) {
      if (c.category) counts.set(c.category, (counts.get(c.category) ?? 0) + 1)
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
  }, [allCards])

  const supplierOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const c of allCards) {
      counts.set(c.supplier, (counts.get(c.supplier) ?? 0) + 1)
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
  }, [allCards])

  const priceMaxBound = useMemo(() => {
    const prices = allCards.map((c) => c.price).filter((p): p is number => p != null)
    return prices.length ? Math.max(1, Math.ceil(Math.max(...prices))) : 100
  }, [allCards])

  const visibleCards = useMemo(() => {
    return allCards.filter((c) => {
      if (pickedCategories.size > 0 && (!c.category || !pickedCategories.has(c.category))) return false
      if (pickedSuppliers.size > 0 && !pickedSuppliers.has(c.supplier)) return false
      if (inStockOnly && c.stock === 'out') return false
      if (c.price != null) {
        if (c.price < priceRange[0] || c.price > priceRange[1]) return false
      }
      return true
    })
  }, [allCards, pickedCategories, pickedSuppliers, inStockOnly, priceRange])

  const cartHas = (partNo: string) => cartItems.some((it) => it.partNo === partNo)

  const togglePicker = (set: Set<string>, key: string, setter: (s: Set<string>) => void) => {
    const next = new Set(set)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setter(next)
  }

  return (
    <div className="search-page">
      <form className="search-bar" onSubmit={handleSubmit} role="search" aria-label="Component search">
        <span className="search-bar-icon"><SearchSVG /></span>
        <input
          className="search-bar-input"
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder='Try: "low-noise rail-to-rail op-amp in SOIC-8"'
          aria-label="Search query"
        />
        <button type="submit" className="search-bar-submit" disabled={loading || !query.trim()}>
          {loading ? 'Searching…' : 'Search'}
        </button>
      </form>

      {!hasSearched ? (
        <div className="search-initial-hint">
          Enter a query above to search across Digi-Key, Mouser, Adafruit, and more.
        </div>
      ) : (
        <div className="search-layout">
          <aside className="search-filters" aria-label="Filters">
            <h2 className="search-filters-title">Filters</h2>

            <div className="search-filters-group">
              <p className="search-filters-heading">Category</p>
              {categoryOptions.length === 0 ? (
                <p style={{ color: 'var(--color-muted)', fontSize: '0.85rem', margin: 0 }}>—</p>
              ) : (
                <ul className="search-filter-list">
                  {categoryOptions.map(([cat, count]) => (
                    <li key={cat}>
                      <label className="search-filter-item">
                        <input
                          type="checkbox"
                          checked={pickedCategories.has(cat)}
                          onChange={() => togglePicker(pickedCategories, cat, setPickedCategories)}
                        />
                        <span className="search-filter-item-label">{cat}</span>
                        <span className="search-filter-item-count">{count}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="search-filters-group">
              <p className="search-filters-heading">Supplier</p>
              {supplierOptions.length === 0 ? (
                <p style={{ color: 'var(--color-muted)', fontSize: '0.85rem', margin: 0 }}>—</p>
              ) : (
                <ul className="search-filter-list">
                  {supplierOptions.map(([sup, count]) => (
                    <li key={sup}>
                      <label className="search-filter-item">
                        <input
                          type="checkbox"
                          checked={pickedSuppliers.has(sup)}
                          onChange={() => togglePicker(pickedSuppliers, sup, setPickedSuppliers)}
                        />
                        <span className="search-filter-item-label">{sup}</span>
                        <span className="search-filter-item-count">{count}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="search-filters-group">
              <label className="search-toggle">
                <input
                  type="checkbox"
                  checked={inStockOnly}
                  onChange={(e) => setInStockOnly(e.target.checked)}
                />
                <span className="search-toggle-control" aria-hidden="true" />
                <span className="search-toggle-label">Hide out of stock</span>
              </label>
            </div>

            <div className="search-filters-group">
              <p className="search-filters-heading">Price range</p>
              <DualSlider
                min={0}
                max={priceMaxBound}
                step={priceMaxBound > 50 ? 1 : 0.1}
                value={[Math.min(priceRange[0], priceMaxBound), Math.min(priceRange[1], priceMaxBound)]}
                onChange={setPriceRange}
              />
              <div className="search-price-readout">
                <span>${priceRange[0].toFixed(priceMaxBound > 50 ? 0 : 2)}</span>
                <span>${priceRange[1].toFixed(priceMaxBound > 50 ? 0 : 2)}</span>
              </div>
            </div>
          </aside>

          <section className="search-results">
            <div className="search-results-head">
              <span>
                {loading
                  ? 'Searching…'
                  : `${visibleCards.length} result${visibleCards.length === 1 ? '' : 's'}${activeQuery ? ` for "${activeQuery}"` : ''}`}
              </span>
            </div>

            {error ? <div className="search-error-banner" role="alert">{error}</div> : null}

            {loading ? (
              <div className="search-results" aria-label="Loading results" role="status">
                {Array.from({ length: 4 }).map((_, i) => (
                  <article key={i} className="search-result-card" aria-hidden="true">
                    <div className="search-result-image">
                      <Skeleton width={64} height={64} radius={8} />
                    </div>
                    <div className="search-result-body" style={{ gap: 8 }}>
                      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                        <Skeleton width={180} height={16} />
                        <Skeleton width={70} height={20} radius={999} />
                      </div>
                      <Skeleton width="92%" height={12} />
                      <Skeleton width="68%" height={12} />
                      <div style={{ display: 'flex', gap: 12, marginTop: 6 }}>
                        <Skeleton width={60} height={14} />
                        <Skeleton width={90} height={14} />
                      </div>
                      <Skeleton width={220} height={4} radius={2} style={{ marginTop: 8 }} />
                    </div>
                    <div className="search-result-actions">
                      <Skeleton width={80} height={32} radius={8} />
                      <Skeleton width={32} height={32} radius={8} />
                    </div>
                  </article>
                ))}
              </div>
            ) : visibleCards.length === 0 ? (
              <EmptyState
                title="No matching parts"
                message={
                  allCards.length === 0
                    ? 'Try a different query or check that the search backend is running.'
                    : 'Loosen your filters or broaden your query.'
                }
              />
            ) : (
              visibleCards.map((c) => {
                const added = cartHas(c.partNo)
                const saved = isSaved(c.partNo)
                const stockBadge =
                  c.stock === 'in_stock' ? (
                    <Badge variant="blue">In Stock</Badge>
                  ) : c.stock === 'low' ? (
                    <Badge variant="orange">Low</Badge>
                  ) : c.stock === 'out' ? (
                    <Badge variant="red">Out</Badge>
                  ) : null
                return (
                  <article key={c.cardId} className="search-result-card">
                    <div className="search-result-image">
                      {c.imageUrl ? (
                        <img src={c.imageUrl} alt="" />
                      ) : (
                        <span className="search-result-image-placeholder">IC</span>
                      )}
                    </div>

                    <div className="search-result-body">
                      <div className="search-result-row1">
                        <span className="search-result-name">{c.partNo}</span>
                        {stockBadge}
                        <span className="search-result-supplier">{c.supplier}</span>
                      </div>

                      {c.description ? <p className="search-result-desc">{c.description}</p> : null}

                      <div className="search-result-meta">
                        <span className="search-result-price">{fmtPrice(c.price)}</span>
                        {c.stockQty != null && c.stockQty > 0 ? (
                          <span className="search-result-stockcount">{c.stockQty.toLocaleString()} in stock</span>
                        ) : null}
                        {c.category ? <Badge variant="dim">{c.category}</Badge> : null}
                      </div>

                      <div className="search-result-score" aria-label={`Match score ${Math.round(c.matchScore * 100)}%`}>
                        <div className="search-score-bar">
                          <div className="search-score-fill" style={{ width: `${Math.round(c.matchScore * 100)}%` }} />
                        </div>
                        <span className="search-score-pct">{Math.round(c.matchScore * 100)}%</span>
                      </div>
                    </div>

                    <div className="search-result-actions">
                      <button
                        type="button"
                        className={`search-result-add${added ? ' is-added' : ''}`}
                        onClick={() =>
                          addItem({
                            partNo: c.partNo,
                            name: c.name || c.partNo,
                            supplier: c.supplier,
                            unitPrice: c.price ?? 0,
                          })
                        }
                        aria-label={added ? `${c.partNo} added to cart` : `Add ${c.partNo} to cart`}
                      >
                        {added ? <CheckSVG /> : <PlusSVG />}
                        <span>{added ? 'Added' : 'Add'}</span>
                      </button>

                      <button
                        type="button"
                        className={`search-result-save${saved ? ' is-saved' : ''}`}
                        onClick={() =>
                          toggleSaved({
                            partNo: c.partNo,
                            name: c.name || c.partNo,
                            description: c.description,
                            supplier: c.supplier,
                            unitPrice: c.price,
                            stock: c.stock,
                            category: c.category,
                            imageUrl: c.imageUrl,
                            productUrl: c.productUrl,
                            savedAt: Date.now(),
                          })
                        }
                        aria-pressed={saved}
                        aria-label={saved ? `Remove ${c.partNo} from saved` : `Save ${c.partNo}`}
                        title={saved ? 'Saved' : 'Save'}
                      >
                        <BookmarkSVG filled={saved} />
                      </button>
                    </div>
                  </article>
                )
              })
            )}
          </section>
        </div>
      )}
    </div>
  )
}
