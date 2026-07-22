import { ChangeEvent, CSSProperties, FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import DiscoveryLayout from '../layouts/DiscoveryLayout'
import { Badge, EmptyState, Skeleton } from '../components/ui'
import ComponentDetailModal, { type PartDetail } from '../components/parts/ComponentDetailModal'
import { useCart } from '../cart/CartContext'
import { useSaved } from '../lib/saved'
import {
  appendSearchHistory,
  clearSearchHistory,
  getSearchHistory,
  removeSearchHistoryAt,
  type SearchHistoryEntry,
} from '../lib/searchHistory'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import ExploreChatPanel from '../explore/ExploreChatPanel'
import { CURATED_SHELVES, type CuratedShelf } from '../explore/curatedShelves'
import BoardScene from '../components/landing/CircuitBoard/BoardScene'
import './search.css'
import './explore.css'

/* -------------------------------------------------------------------------- */
/* Constants                                                                   */
/* -------------------------------------------------------------------------- */

/** Mirrors the constant in Landing.tsx — duplicated rather than exported
 *  because the two pages don't otherwise share a module. */
const PENDING_CHAT_QUERY_KEY = 'pending_chat_query'
/** Persists the user's preference for the "Ask AI" toggle. */
const NLP_MODE_KEY = 'explore_nlp_mode'

/* -------------------------------------------------------------------------- */
/* API shape (mirrors backend /search/database response)                       */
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
  datasheet_url?: string | null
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
  matchScore: number
  imageUrl?: string
  productUrl?: string
  datasheetUrl?: string
  raw: RawItem
}

function classifyStock(qty: number | null | undefined): StockLevel {
  if (qty == null) return 'unknown'
  if (qty <= 0) return 'out'
  if (qty < 10) return 'low'
  return 'in_stock'
}

/* Match-score thresholds (absolute, not within-set).
 *
 * `distance` is pgvector cosine distance from text-embedding-3-small.
 * Sampled values across queries:
 *   - very relevant ('10k resistor 0805'):     0.29 – 0.35
 *   - relevant ('arduino giga'):               0.43 – 0.61
 *   - tangential ('microcontroller', generic):  0.43 – 1.00
 *   - irrelevant ('airpods', 'iphone 15 pro'): 0.63 – 1.00
 *
 * Mapping: d ≤ 0.35 → 100%, d ≥ 0.60 → 0%, linear in between.
 * Anything above the cutoff is dropped — that's why "airpods" now
 * yields the empty state instead of a 100%-confidence microphone.
 */
const SCORE_FULL_DISTANCE = 0.35
const SCORE_ZERO_DISTANCE = 0.6

function relevanceScore(distance: number): number {
  if (distance <= SCORE_FULL_DISTANCE) return 1
  if (distance >= SCORE_ZERO_DISTANCE) return 0
  return (SCORE_ZERO_DISTANCE - distance) / (SCORE_ZERO_DISTANCE - SCORE_FULL_DISTANCE)
}

function flattenItems(items: RawItem[]): ResultCardModel[] {
  const cards: ResultCardModel[] = []
  for (const item of items) {
    // Drop semantically-irrelevant rows. We previously normalized distance
    // within the result set, which always gave the closest of a bad bunch
    // a 100% score — a query like "airpods" returned random microphones
    // at full confidence.
    if (item.distance == null || item.distance >= SCORE_ZERO_DISTANCE) {
      continue
    }
    const score = relevanceScore(item.distance)
    // Drop listings without a product_url — there's nowhere for the user
    // to actually buy the part, so it shouldn't pollute the results.
    const listings = (item.listings ?? []).filter((l) => !!l.product_url)
    if (listings.length === 0) {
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
        imageUrl: l.image_url ?? item.image_url ?? undefined,
        productUrl: l.product_url ?? undefined,
        datasheetUrl: item.datasheet_url ?? undefined,
        raw: item,
      })
    }
  }
  return cards
}

function fmtPrice(n: number | null): string {
  return n == null ? '-' : `$${n.toFixed(2)}`
}

function rawItemToPartDetail(item: RawItem): PartDetail {
  return {
    id: item.id,
    mpn: item.mpn,
    manufacturer: item.manufacturer,
    category: item.category,
    description: item.description,
    datasheet_url: item.datasheet_url,
    image_url: item.image_url,
    // Same filter as flattenItems — the modal shouldn't list suppliers
    // we have no buy link for.
    listings: (item.listings ?? [])
      .filter((l) => !!l.product_url)
      .map((l) => ({
        supplier: l.supplier,
        supplier_pn: l.supplier_pn,
        price: l.unit_price,
        stock: l.stock_qty,
        product_url: l.product_url,
      })),
  }
}

/* -------------------------------------------------------------------------- */
/* Inline icons                                                                */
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
  <svg
    viewBox="0 0 24 24"
    fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z" />
  </svg>
)

/** Cache TTL for the curated-shelf MPN lookups. The shelves are
 *  hand-curated, so the underlying MPN list doesn't change between
 *  loads — only the supplier listings (price/stock) drift. 1h is a fair
 *  balance: long enough that page reloads feel instant, short enough
 *  that the user sees fresh stock numbers within a session. */
const CURATED_SHELF_CACHE_TTL_MS = 60 * 60 * 1000

interface CuratedShelfCacheEntry {
  fetchedAt: number
  rawResults: RawItem[]
}

function curatedCacheKey(shelfId: string): string {
  // Versioned key — bump the suffix when the shelf data shape OR the
  // by-mpns matching semantics change so existing browser caches don't
  // serve stale "no results" responses.
  return `curated_shelf_v3_${shelfId}`
}

function readCuratedShelfCache(shelfId: string): RawItem[] | null {
  try {
    const raw = sessionStorage.getItem(curatedCacheKey(shelfId))
    if (!raw) return null
    const entry = JSON.parse(raw) as CuratedShelfCacheEntry
    if (!entry || typeof entry !== 'object') return null
    if (Date.now() - entry.fetchedAt > CURATED_SHELF_CACHE_TTL_MS) return null
    if (!Array.isArray(entry.rawResults) || entry.rawResults.length === 0) return null
    return entry.rawResults
  } catch {
    return null
  }
}

function writeCuratedShelfCache(shelfId: string, rawResults: RawItem[]): void {
  // Don't persist an empty result set — otherwise a transient empty
  // response (auth blip, DB not yet seeded) locks the shelf empty until
  // the TTL expires.
  if (rawResults.length === 0) return
  try {
    const entry: CuratedShelfCacheEntry = { fetchedAt: Date.now(), rawResults }
    sessionStorage.setItem(curatedCacheKey(shelfId), JSON.stringify(entry))
  } catch {
    /* quota or private mode — silent */
  }
}

/* -------------------------------------------------------------------------- */
/* CategoryShelf — lazy-loaded horizontal product row                         */
/* -------------------------------------------------------------------------- */

interface CategoryShelfProps {
  shelf: CuratedShelf
  onSearch: (q: string) => void
  onPartSelect: (part: PartDetail) => void
  onAddToCart: (c: ResultCardModel) => void
  onToggleSaved: (c: ResultCardModel) => void
  cartHas: (partNo: string) => boolean
  isSaved: (partNo: string) => boolean
}

/** Build cards from RawItem[] in the order the curated MPN list specified.
 *  `flattenItems` already drops listings with no buy URL and rows with poor
 *  match scores; for curated rows we hardcode `distance: 0` server-side so
 *  the relevance filter keeps everything. We also dedupe so a component
 *  with multiple supplier listings shows up once with its best listing. */
function flattenCuratedShelf(items: RawItem[]): ResultCardModel[] {
  const flat = flattenItems(items)
  const seen = new Set<string>()
  const out: ResultCardModel[] = []
  for (const card of flat) {
    if (seen.has(card.raw.id)) continue
    seen.add(card.raw.id)
    out.push(card)
  }
  return out
}

function CategoryShelf({
  shelf,
  onSearch,
  onPartSelect,
  onAddToCart,
  onToggleSaved,
  cartHas,
  isSaved,
}: CategoryShelfProps) {
  // Hydrate from the sessionStorage cache synchronously so a cached shelf
  // shows up instantly on page load instead of flicker-fetching.
  const [items, setItems] = useState<ResultCardModel[]>(() => {
    const cached = readCuratedShelfCache(shelf.id)
    return cached ? flattenCuratedShelf(cached) : []
  })
  const [loading, setLoading] = useState(false)
  const [fetched, setFetched] = useState(() => readCuratedShelfCache(shelf.id) != null)
  const shelfRef = useRef<HTMLElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (fetched) return
    const el = shelfRef.current
    if (!el) return
    // Lazy-load: don't fire the fetch until the shelf scrolls near the
    // viewport. With curated data + the by-mpns endpoint the response
    // is fast (single DB round-trip), but the page has 7 shelves and
    // pre-loading them all on mount adds noise.
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting) return
        setFetched(true)
        observer.disconnect()
        setLoading(true)
        fetch('/api/search/by-mpns', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mpns: shelf.mpns }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (!data?.results) return
            const raw = data.results as RawItem[]
            writeCuratedShelfCache(shelf.id, raw)
            setItems(flattenCuratedShelf(raw))
          })
          .catch(() => {
            /* ignore — shelf just stays empty */
          })
          .finally(() => setLoading(false))
      },
      { rootMargin: '300px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [fetched, shelf.id, shelf.mpns])

  const scroll = (dir: 1 | -1) => {
    scrollRef.current?.scrollBy({ left: dir * (186 + 12) * 3, behavior: 'smooth' })
  }

  const showNav = !loading && items.length > 4

  return (
    <section className="category-shelf" id={`shelf-${shelf.id}`} ref={shelfRef}>
      <div className="category-shelf-header">
        <h2 className="category-shelf-title">{shelf.title}</h2>
        <button
          type="button"
          className="category-shelf-see-all"
          onClick={() => onSearch(shelf.searchTerm)}
        >
          See all →
        </button>
      </div>
      <div className="category-shelf-container">
        {showNav && (
          <button
            type="button"
            className="category-shelf-nav prev"
            onClick={() => scroll(-1)}
            aria-label="Scroll left"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ width: 14, height: 14 }}
            >
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>
        )}

        <div className="category-shelf-scroll" ref={scrollRef}>
          {loading
            ? Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="mini-product-card-skeleton">
                  <Skeleton width="100%" height={140} />
                  <div
                    style={{
                      padding: '11px 12px 12px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <Skeleton width="72%" height={13} />
                    <Skeleton width="100%" height={10} />
                    <Skeleton width="50%" height={10} />
                    <Skeleton width={50} height={18} style={{ marginTop: 3 }} />
                    <Skeleton width="100%" height={30} radius={8} style={{ marginTop: 2 }} />
                  </div>
                </div>
              ))
            : items.map((c, i) => {
                const added = cartHas(c.partNo)
                const saved = isSaved(c.partNo)
                return (
                  <article
                    key={c.cardId}
                    className="mini-product-card reflow-item"
                    onClick={() => onPartSelect(rawItemToPartDetail(c.raw))}
                    style={{ '--reflow-i': Math.min(i, 8) } as CSSProperties}
                  >
                    <div className="mini-product-card-img">
                      {c.imageUrl ? (
                        <img src={c.imageUrl} alt={c.partNo} />
                      ) : (
                        <span className="mini-product-card-placeholder">IC</span>
                      )}
                    </div>
                    <div className="mini-product-card-body">
                      <span className="mini-product-card-pn">{c.partNo}</span>
                      {c.description && <p className="mini-product-card-desc">{c.description}</p>}
                      <span className="mini-product-card-price">{fmtPrice(c.price)}</span>
                      <div className="mini-product-card-meta">
                        <span className="mini-product-card-supplier">{c.supplier}</span>
                        {c.stock === 'in_stock' && <Badge variant="blue">In Stock</Badge>}
                        {c.stock === 'low' && <Badge variant="orange">Low</Badge>}
                      </div>
                      <div
                        className="mini-product-card-actions"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className={`mini-product-card-add${added ? ' is-added' : ''}`}
                          onClick={() => onAddToCart(c)}
                          aria-label={added ? `${c.partNo} added` : `Add ${c.partNo} to cart`}
                        >
                          {added ? <CheckSVG /> : <PlusSVG />}
                          <span>{added ? 'Added' : 'Add'}</span>
                        </button>
                        <button
                          type="button"
                          className={`mini-product-card-save${saved ? ' is-saved' : ''}`}
                          onClick={() => onToggleSaved(c)}
                          aria-pressed={saved}
                          aria-label={saved ? 'Remove from saved' : 'Save'}
                        >
                          <BookmarkSVG filled={saved} />
                        </button>
                      </div>
                    </div>
                  </article>
                )
              })}
        </div>

        {showNav && (
          <button
            type="button"
            className="category-shelf-nav next"
            onClick={() => scroll(1)}
            aria-label="Scroll right"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ width: 14, height: 14 }}
            >
              <path d="m9 18 6-6-6-6" />
            </svg>
          </button>
        )}
      </div>
    </section>
  )
}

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
        <div
          className="dual-slider-fill"
          style={{ left: `${lowPct}%`, right: `${100 - highPct}%` }}
        />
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
/* Persistence — keep the latest results around when navigating between tabs  */
/* -------------------------------------------------------------------------- */
const SEARCH_CACHE_KEY = 'cirqet_search_state'
const SEARCH_CACHE_TTL_MS = 60 * 60 * 1000

interface SearchCache {
  query: string
  rawResults: RawItem[]
  pickedCategories: string[]
  pickedSuppliers: string[]
  hideOutOfStock: boolean
  priceRange: [number, number]
  timestamp: number
}

function readSearchCache(): SearchCache | null {
  try {
    const raw = sessionStorage.getItem(SEARCH_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as SearchCache
    if (Date.now() - parsed.timestamp > SEARCH_CACHE_TTL_MS) return null
    return parsed
  } catch {
    return null
  }
}

/* -------------------------------------------------------------------------- */
/* Page                                                                        */
/* -------------------------------------------------------------------------- */
export default function Explore() {
  useDocumentMeta('Explore')

  const [params, setParams] = useSearchParams()
  const initialQ = params.get('q') ?? ''

  const [query, setQuery] = useState(initialQ)
  const [activeQuery, setActiveQuery] = useState(initialQ)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rawResults, setRawResults] = useState<RawItem[]>([])
  const [hasSearched, setHasSearched] = useState(false)

  const [pickedCategories, setPickedCategories] = useState<Set<string>>(new Set())
  const [pickedSuppliers, setPickedSuppliers] = useState<Set<string>>(new Set())
  const [hideOutOfStock, setHideOutOfStock] = useState(false)
  const [priceRange, setPriceRange] = useState<[number, number]>([0, 100])

  const [selectedPart, setSelectedPart] = useState<PartDetail | null>(null)

  // Recent-search dropdown (Google-style typeahead)
  const [history, setHistory] = useState<SearchHistoryEntry[]>(() => getSearchHistory())
  const [historyOpen, setHistoryOpen] = useState(false)

  // Chat drawer + "Ask AI" toggle.
  const [chatOpen, setChatOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(NLP_MODE_KEY) === '1'
    } catch {
      return false
    }
  })
  const [pendingChatMessage, setPendingChatMessage] = useState<string | null>(null)
  const [initialChatDraft, setInitialChatDraft] = useState<string | null>(null)

  useEffect(() => {
    try {
      window.localStorage.setItem(NLP_MODE_KEY, chatOpen ? '1' : '0')
    } catch {
      /* ignore */
    }
  }, [chatOpen])

  // Hand-off from Landing's hero search.
  useEffect(() => {
    let q: string | null = null
    try {
      q = window.sessionStorage.getItem(PENDING_CHAT_QUERY_KEY)
    } catch {
      /* ignore */
    }
    if (!q) return
    try {
      window.sessionStorage.removeItem(PENDING_CHAT_QUERY_KEY)
    } catch {
      /* ignore */
    }
    setPendingChatMessage(q)
    setChatOpen(true)
  }, [])

  const { addItem, items: cartItems } = useCart()
  const { isSaved, toggle: toggleSaved } = useSaved()

  const lastFetchedQ = useRef<string | null>(null)
  const restoredRef = useRef(false)
  const historyWrapRef = useRef<HTMLDivElement | null>(null)

  // Last 8 unique queries, optionally filtered by what the user is typing.
  const visibleHistory = useMemo(() => {
    const trimmed = query.trim().toLowerCase()
    const seen = new Set<string>()
    const out: SearchHistoryEntry[] = []
    for (const entry of history) {
      const key = entry.query.toLowerCase()
      if (seen.has(key)) continue
      if (trimmed && !key.includes(trimmed)) continue
      seen.add(key)
      out.push(entry)
      if (out.length >= 8) break
    }
    return out
  }, [history, query])

  // Close the dropdown when clicking anywhere outside.
  useEffect(() => {
    if (!historyOpen) return
    const handler = (e: MouseEvent) => {
      if (!historyWrapRef.current) return
      if (!historyWrapRef.current.contains(e.target as Node)) setHistoryOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [historyOpen])

  useEffect(() => {
    if (!hasSearched) return
    try {
      sessionStorage.setItem(
        SEARCH_CACHE_KEY,
        JSON.stringify({
          query: activeQuery,
          rawResults,
          pickedCategories: Array.from(pickedCategories),
          pickedSuppliers: Array.from(pickedSuppliers),
          hideOutOfStock,
          priceRange,
          timestamp: Date.now(),
        }),
      )
    } catch {
      /* ignore */
    }
  }, [
    hasSearched,
    activeQuery,
    rawResults,
    pickedCategories,
    pickedSuppliers,
    hideOutOfStock,
    priceRange,
  ])

  const resetFiltersForResults = (cards: ResultCardModel[]) => {
    setPickedCategories(new Set())
    setPickedSuppliers(new Set())
    setHideOutOfStock(false)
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
      // AI-keyword path: backend extracts 2-8 keywords with the LLM,
      // then ranks by trigram + match-count. Faster than the embedding
      // route /search/database (no OpenAI embeddings round-trip), and
      // the same engine the chat tool uses, so search results stay
      // consistent with whatever the AI surfaces in the drawer.
      const res = await fetch('/api/search/keywords', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, limit: 50 }),
      })
      if (!res.ok) {
        let detail = `Search failed (${res.status})`
        try {
          const body = await res.json()
          if (typeof body?.detail === 'string') detail = body.detail
        } catch {
          /* ignore */
        }
        throw new Error(detail)
      }
      const data = (await res.json()) as RawResponse
      const items = Array.isArray(data.results) ? data.results : []
      setRawResults(items)
      const flat = flattenItems(items)
      resetFiltersForResults(flat)
      appendSearchHistory({ query: q, timestamp: Date.now(), resultCount: flat.length })
      setHistory(getSearchHistory())
    } catch (e) {
      setRawResults([])
      setError(e instanceof Error ? e.message : 'Could not run search.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (restoredRef.current) return
    restoredRef.current = true
    const cached = readSearchCache()
    if (!cached) return
    const urlQ = params.get('q')?.trim() ?? ''
    if (urlQ && urlQ !== cached.query) return
    setQuery(cached.query)
    setActiveQuery(cached.query)
    setRawResults(cached.rawResults)
    setPickedCategories(new Set(cached.pickedCategories))
    setPickedSuppliers(new Set(cached.pickedSuppliers))
    setHideOutOfStock(cached.hideOutOfStock)
    setPriceRange(cached.priceRange)
    setHasSearched(true)
    lastFetchedQ.current = cached.query
    if (!urlQ) setParams({ q: cached.query }, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const q = params.get('q')?.trim() ?? ''
    if (q && q !== lastFetchedQ.current) {
      lastFetchedQ.current = q
      setQuery(q)
      void runSearch(q)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const q = query.trim()
    if (!q) return
    setHistoryOpen(false)
    setParams({ q }, { replace: true })
    if (q !== lastFetchedQ.current) {
      lastFetchedQ.current = q
      void runSearch(q)
    }
  }

  const handleAskAiClick = () => {
    if (chatOpen) {
      setChatOpen(false)
      return
    }
    const draft = query.trim()
    if (draft) {
      setInitialChatDraft(draft)
      setQuery('')
      setHistoryOpen(false)
    }
    setChatOpen(true)
  }

  const pickHistory = (entry: SearchHistoryEntry) => {
    setHistoryOpen(false)
    setQuery(entry.query)
    setParams({ q: entry.query }, { replace: true })
    if (entry.query !== lastFetchedQ.current) {
      lastFetchedQ.current = entry.query
      void runSearch(entry.query)
    }
  }

  const removeHistoryEntry = (timestamp: number) => {
    removeSearchHistoryAt(timestamp)
    setHistory((prev) => prev.filter((e) => e.timestamp !== timestamp))
  }

  const clearAllHistory = () => {
    clearSearchHistory()
    setHistory([])
    setHistoryOpen(false)
  }

  const clearSearch = () => {
    lastFetchedQ.current = null
    setQuery('')
    setActiveQuery('')
    setRawResults([])
    setHasSearched(false)
    setError(null)
    setParams({}, { replace: true })
    try {
      sessionStorage.removeItem(SEARCH_CACHE_KEY)
    } catch {
      /* ignore */
    }
  }

  const seedSearch = (q: string) => {
    setQuery(q)
    setParams({ q }, { replace: true })
    if (q !== lastFetchedQ.current) {
      lastFetchedQ.current = q
      void runSearch(q)
    }
  }

  // BoardScene nodes scroll to their matching curated shelf on this page
  // (node ids mirror CuratedShelf ids) instead of running a search.
  const scrollToShelf = (id: string) => {
    const el = document.getElementById(`shelf-${id}`)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  // Derived
  const allCards = useMemo(() => flattenItems(rawResults), [rawResults])

  const categoryOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const c of allCards)
      if (c.category) counts.set(c.category, (counts.get(c.category) ?? 0) + 1)
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
  }, [allCards])

  const supplierOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const c of allCards) counts.set(c.supplier, (counts.get(c.supplier) ?? 0) + 1)
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
  }, [allCards])

  const priceMaxBound = useMemo(() => {
    const prices = allCards.map((c) => c.price).filter((p): p is number => p != null)
    return prices.length ? Math.max(1, Math.ceil(Math.max(...prices))) : 100
  }, [allCards])

  const visibleCards = useMemo(() => {
    const filtered = allCards.filter((c) => {
      if (pickedCategories.size > 0 && (!c.category || !pickedCategories.has(c.category)))
        return false
      if (pickedSuppliers.size > 0 && !pickedSuppliers.has(c.supplier)) return false
      if (hideOutOfStock && c.stock === 'out') return false
      if (c.price != null) {
        if (c.price < priceRange[0] || c.price > priceRange[1]) return false
      }
      return true
    })
    const stockRank: Record<StockLevel, number> = { in_stock: 0, low: 1, unknown: 2, out: 3 }
    return filtered.sort((a, b) => {
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore
      const sa = stockRank[a.stock]
      const sb = stockRank[b.stock]
      if (sa !== sb) return sa - sb
      const pa = a.price ?? Number.POSITIVE_INFINITY
      const pb = b.price ?? Number.POSITIVE_INFINITY
      return pa - pb
    })
  }, [allCards, pickedCategories, pickedSuppliers, hideOutOfStock, priceRange])

  const cartHas = (partNo: string) => cartItems.some((it) => it.partNo === partNo)

  const togglePicker = (set: Set<string>, key: string, setter: (s: Set<string>) => void) => {
    const next = new Set(set)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setter(next)
  }

  const handleAddToCart = (c: ResultCardModel) =>
    addItem({
      partNo: c.partNo,
      name: c.name || c.partNo,
      description: c.description,
      supplier: c.supplier,
      unitPrice: c.price ?? 0,
      imageUrl: c.imageUrl,
      category: c.category,
      datasheetUrl: c.datasheetUrl,
      productUrl: c.productUrl,
      manufacturer: c.raw.manufacturer ?? undefined,
      mpn: c.raw.mpn ?? undefined,
    })

  const handleToggleSaved = (c: ResultCardModel) =>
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

  return (
    <DiscoveryLayout>
      <div className="search-page" style={{ padding: 0 }}>
        <div className="search-bar-wrap" ref={historyWrapRef}>
          <form
            className="search-bar"
            onSubmit={handleSubmit}
            role="search"
            aria-label="Component search"
          >
            <span className="search-bar-icon">
              <SearchSVG />
            </span>
            <input
              className="search-bar-input"
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setHistoryOpen(true)
              }}
              onFocus={() => setHistoryOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setHistoryOpen(false)
              }}
              placeholder='Try: "low-noise rail-to-rail op-amp in SOIC-8"'
              aria-label="Search query"
              aria-autocomplete="list"
              aria-expanded={!chatOpen && historyOpen && visibleHistory.length > 0}
            />
            <button
              type="button"
              className={`explore-ask-ai-toggle${chatOpen ? ' is-on' : ''}`}
              onClick={handleAskAiClick}
              aria-pressed={chatOpen}
              title={chatOpen ? 'Close the AI chat panel' : 'Open the AI chat panel'}
            >
              Ask AI
            </button>
            {hasSearched ? (
              <button
                type="button"
                className="search-bar-clear"
                onClick={clearSearch}
                aria-label="Clear search"
              >
                Clear
              </button>
            ) : null}
            <button type="submit" className="search-bar-submit" disabled={loading || !query.trim()}>
              {loading ? 'Searching…' : 'Search'}
            </button>
          </form>

          {!chatOpen && historyOpen && visibleHistory.length > 0 ? (
            <ul className="search-history" role="listbox">
              {visibleHistory.map((entry) => (
                <li key={entry.timestamp}>
                  <button
                    type="button"
                    className="search-history-row"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pickHistory(entry)}
                  >
                    <span className="search-history-icon" aria-hidden="true">
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={1.6}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 7v5l3 2" />
                      </svg>
                    </span>
                    <span className="search-history-query">{entry.query}</span>
                    <span className="search-history-meta">
                      {entry.resultCount} hit{entry.resultCount === 1 ? '' : 's'}
                    </span>
                    <span
                      role="button"
                      tabIndex={0}
                      className="search-history-remove"
                      aria-label={`Remove "${entry.query}" from history`}
                      title="Remove"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation()
                        removeHistoryEntry(entry.timestamp)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          e.stopPropagation()
                          removeHistoryEntry(entry.timestamp)
                        }
                      }}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={1.8}
                        strokeLinecap="round"
                      >
                        <path d="M6 6 18 18M18 6 6 18" />
                      </svg>
                    </span>
                  </button>
                </li>
              ))}
              <div className="search-history-foot">
                <button type="button" className="search-history-clear" onClick={clearAllHistory}>
                  Clear all
                </button>
              </div>
            </ul>
          ) : null}
        </div>

        {hasSearched ? (
          <div className="search-layout">
            <aside className="search-filters" aria-label="Filters">
              <h2 className="search-filters-title">Filters</h2>

              <div className="search-filters-group">
                <p className="search-filters-heading">Category</p>
                {categoryOptions.length === 0 ? (
                  <p style={{ color: 'var(--color-muted)', fontSize: '0.85rem', margin: 0 }}>-</p>
                ) : (
                  <ul className="search-filter-list">
                    {categoryOptions.map(([cat, count]) => (
                      <li key={cat}>
                        <label className="search-filter-item">
                          <input
                            type="checkbox"
                            checked={pickedCategories.has(cat)}
                            onChange={() =>
                              togglePicker(pickedCategories, cat, setPickedCategories)
                            }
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
                  <p style={{ color: 'var(--color-muted)', fontSize: '0.85rem', margin: 0 }}>-</p>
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
                    checked={hideOutOfStock}
                    onChange={(e) => setHideOutOfStock(e.target.checked)}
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
                  value={[
                    Math.min(priceRange[0], priceMaxBound),
                    Math.min(priceRange[1], priceMaxBound),
                  ]}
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
                {!loading && visibleCards.length > 0 ? (
                  <span className="search-results-sort">Sorted by relevance</span>
                ) : null}
              </div>

              {error ? (
                <div className="search-error-banner" role="alert">
                  {error}
                </div>
              ) : null}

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
                  title={allCards.length === 0 ? 'No relevant parts found' : 'No matching parts'}
                  message={
                    allCards.length === 0
                      ? 'Nothing in the catalog looks like a real match for that query. Try different keywords or a more specific component name.'
                      : 'Loosen your filters or broaden your query.'
                  }
                />
              ) : (
                visibleCards.map((c, i) => {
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
                    <article
                      key={c.cardId}
                      className="search-result-card reflow-item"
                      onClick={() => setSelectedPart(rawItemToPartDetail(c.raw))}
                      style={{ cursor: 'pointer', '--reflow-i': Math.min(i, 8) } as CSSProperties}
                    >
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

                        {c.description ? (
                          <p className="search-result-desc">{c.description}</p>
                        ) : null}

                        <div className="search-result-meta">
                          <span className="search-result-price">{fmtPrice(c.price)}</span>
                          {c.stockQty != null && c.stockQty > 0 ? (
                            <span className="search-result-stockcount">
                              {c.stockQty.toLocaleString()} in stock
                            </span>
                          ) : null}
                          {c.category ? <Badge variant="dim">{c.category}</Badge> : null}
                        </div>

                        <div
                          className="search-result-score"
                          aria-label={`Match score ${Math.round(c.matchScore * 100)}%`}
                        >
                          <div className="search-score-bar">
                            <div
                              className="search-score-fill"
                              style={{ width: `${Math.round(c.matchScore * 100)}%` }}
                            />
                          </div>
                          <span className="search-score-pct">
                            {Math.round(c.matchScore * 100)}%
                          </span>
                        </div>
                      </div>

                      <div className="search-result-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className={`search-result-add${added ? ' is-added' : ''}`}
                          onClick={() =>
                            addItem({
                              partNo: c.partNo,
                              name: c.name || c.partNo,
                              description: c.description,
                              supplier: c.supplier,
                              unitPrice: c.price ?? 0,
                              imageUrl: c.imageUrl,
                              category: c.category,
                              datasheetUrl: c.datasheetUrl,
                              productUrl: c.productUrl,
                              manufacturer: c.raw.manufacturer ?? undefined,
                              mpn: c.raw.mpn ?? undefined,
                            })
                          }
                          aria-label={
                            added ? `${c.partNo} added to cart` : `Add ${c.partNo} to cart`
                          }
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
        ) : (
          <>
            <header className="discovery-page-header">
              <p className="discovery-page-eyebrow">Component Catalog</p>
              <h1 className="discovery-page-title">Find exactly what you need.</h1>
              <p className="discovery-page-sub">
                Browse thousands of parts from top suppliers, organized by category.
              </p>
            </header>

            <div className="explore-board-scene">
              <BoardScene onNodeSelect={scrollToShelf} />
            </div>

            {CURATED_SHELVES.map((shelf) => (
              <CategoryShelf
                key={shelf.id}
                shelf={shelf}
                onSearch={seedSearch}
                onPartSelect={setSelectedPart}
                onAddToCart={handleAddToCart}
                onToggleSaved={handleToggleSaved}
                cartHas={cartHas}
                isSaved={isSaved}
              />
            ))}
          </>
        )}

        <ComponentDetailModal part={selectedPart} onClose={() => setSelectedPart(null)} />
      </div>

      <ExploreChatPanel
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        pendingMessage={pendingChatMessage}
        onPendingConsumed={() => setPendingChatMessage(null)}
        initialDraft={initialChatDraft}
        onInitialDraftConsumed={() => setInitialChatDraft(null)}
      />
    </DiscoveryLayout>
  )
}
