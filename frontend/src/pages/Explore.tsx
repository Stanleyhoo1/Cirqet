import { ChangeEvent, FormEvent, ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import DiscoveryLayout from '../layouts/DiscoveryLayout'
import { Badge, EmptyState, Skeleton } from '../components/ui'
import ComponentDetailModal, {
  type PartDetail,
} from '../components/parts/ComponentDetailModal'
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
import './search.css'
import './explore.css'

<<<<<<< HEAD

=======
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
const SCORE_ZERO_DISTANCE = 0.60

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
        stock: 'unknown',
        stockQty: null,
        matchScore: score,
        imageUrl: item.image_url ?? undefined,
        datasheetUrl: item.datasheet_url ?? undefined,
        raw: item,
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
  return n == null ? '—' : `$${n.toFixed(2)}`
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
    listings: (item.listings ?? []).map((l) => ({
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
  <svg viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z" />
  </svg>
)
const WatchIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <rect x="6" y="6" width="12" height="12" rx="3" />
    <path d="M9 6V3h6v3" />
    <path d="M9 18v3h6v-3" />
    <path d="M12 10v3l2 1" />
  </svg>
)
const RobotIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <rect x="4" y="8" width="16" height="11" rx="3" />
    <circle cx="9" cy="13" r="1.4" />
    <circle cx="15" cy="13" r="1.4" />
    <path d="M12 4v4" />
    <circle cx="12" cy="3" r="1" />
  </svg>
)
const CloudIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M7 19a4 4 0 1 1 1.2-7.83A6 6 0 0 1 19 13a3 3 0 0 1 0 6Z" />
  </svg>
)
const FactoryIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M3 21V10l5 4V10l5 4V8l5 4v9z" />
    <path d="M3 21h18" />
  </svg>
)
const AudioIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M3 12h2l3-7 4 14 3-9 2 5h4" />
  </svg>
)
const SchoolIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="m3 10 9-5 9 5-9 5z" />
    <path d="M7 12v5a5 5 0 0 0 10 0v-5" />
  </svg>
)
>>>>>>> d1793a6497ed7e7d8e273a32a23e2ef55cd4946b

const anatomy = [
  {
    id: 'mcu',
    name: 'Microcontrollers (MCU)',
    desc: 'The brain of the board. Runs your code and talks to sensors.',
    use: 'Logic, control, communication',
    search: 'MCU ESP32 STM32 RP2040',
  },
  {
    id: 'capacitor',
    name: 'Capacitors',
    desc: 'Stores energy temporarily. Used to smooth out power spikes.',
    use: 'Decoupling, filtering, timing',
    search: 'Capacitor MLCC 100nF 10uF',
  },
  {
    id: 'resistor',
    name: 'Resistors',
    desc: 'Limits electrical current and divides voltages.',
    use: 'Pull-ups, voltage dividers, LED limits',
    search: 'Resistor SMD 10k 1k',
  },
  {
    id: 'diode',
    name: 'Diodes',
    desc: 'A one-way valve for electricity. Prevents reverse voltage.',
    use: 'Reverse polarity protection, flyback',
    search: 'Diode Schottky 1N4148 SS34',
  },
  {
    id: 'mosfet',
    name: 'MOSFETs',
    desc: 'An electronic switch controlled by voltage.',
    use: 'Switching high current loads, motors',
    search: 'MOSFET N-channel logic level',
  },
  {
    id: 'ldo',
    name: 'Voltage Regulators (LDO)',
    desc: 'Steps down voltage to a clean, stable level (e.g., 5V to 3.3V).',
    use: 'Powering MCUs and sensors',
    search: 'LDO regulator 3.3v',
  },
]

const starterKits = [
  {
    id: 'kit-esp32',
    name: 'The ESP32 Wi-Fi Base',
    desc: 'Everything you need to build a connected smart device.',
    parts: 'ESP32-WROOM, 3.3V LDO, 10k pull-ups, 10uF caps, USB-to-UART',
    search: 'ESP32-WROOM AMS1117-3.3 CH340C 10k resistor 10uF capacitor',
  },
  {
    id: 'kit-motor',
    name: 'Basic Motor Control',
    desc: 'Drive a DC motor safely from a microcontroller.',
    parts: 'N-Channel MOSFET, Flyback Diode, 10k pull-down, 100R gate resistor',
    search: 'N-channel logic mosfet 1N5819 diode 10k resistor 100R resistor',
  },
]

<<<<<<< HEAD
const glossary = [
  { term: 'SMD / SMT', def: 'Surface Mount Device / Technology. Components soldered flat on the PCB.' },
  { term: 'THT', def: 'Through-Hole Technology. Components with legs that go through holes in the PCB.' },
  { term: '0402, 0603, 0805', def: 'Standard SMD sizes. 0402 is tiny (1x0.5mm), 0603 is standard, 0805 is easy to hand-solder.' },
  { term: 'I2C', def: 'A 2-wire communication protocol (SDA, SCL) perfect for connecting multiple sensors.' },
  { term: 'SPI', def: 'A 4-wire communication protocol. Much faster than I2C, used for displays and SD cards.' },
  { term: 'UART', def: 'Standard serial communication (TX/RX). Used for debugging and GPS modules.' },
=======
const themes: Theme[] = [
  { id: 'wearables', name: 'Wearables', description: 'Ultra-low-power MCUs, compact sensors, and battery-safe charging paths.', icon: <WatchIcon />, searchQuery: 'wearable BLE low-power MCU coin cell' },
  { id: 'robotics', name: 'Robotics', description: 'Motor drivers, current sensing, and robust power delivery for motion systems.', icon: <RobotIcon />, searchQuery: 'motor driver current sense IMU encoder' },
  { id: 'iot', name: 'IoT Monitoring', description: 'Connectivity modules and environmental sensors for remote telemetry.', icon: <CloudIcon />, searchQuery: 'IoT environmental sensor LoRa Wi-Fi' },
  { id: 'industrial', name: 'Industrial Controls', description: 'Isolation, protection, and reliable interfaces for noisy environments.', icon: <FactoryIcon />, searchQuery: 'industrial isolated RS-485 24V protection' },
  { id: 'audio', name: 'Audio + DSP', description: 'Low-noise codecs, amplifiers, and processing components for signal paths.', icon: <AudioIcon />, searchQuery: 'audio codec class-D amplifier op-amp' },
  { id: 'education', name: 'Education Kits', description: 'Beginner-friendly modules with clear availability and easy integration.', icon: <SchoolIcon />, searchQuery: 'education kit Arduino sensor breakout' },
>>>>>>> d1793a6497ed7e7d8e273a32a23e2ef55cd4946b
]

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
      <input type="range" className="dual-slider-input" min={min} max={max} step={step} value={low} onChange={handleLow} aria-label="Minimum price" />
      <input type="range" className="dual-slider-input" min={min} max={max} step={step} value={high} onChange={handleHigh} aria-label="Maximum price" />
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Persistence — keep the latest results around when navigating between tabs    */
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
  } catch { return null }
}

/* -------------------------------------------------------------------------- */
/* Page                                                                        */
/* -------------------------------------------------------------------------- */
export default function Explore() {
<<<<<<< HEAD
  const navigate = useNavigate()
  const location = useLocation()
  const anatomyRef = useRef<HTMLElement | null>(null)

  // Scroll to the matching section when arriving with #hash in the URL.
  useEffect(() => {
    if (location.hash === '#anatomy' && anatomyRef.current) {
      anatomyRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
=======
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
>>>>>>> d1793a6497ed7e7d8e273a32a23e2ef55cd4946b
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
    } catch { /* ignore */ }
  }, [hasSearched, activeQuery, rawResults, pickedCategories, pickedSuppliers, hideOutOfStock, priceRange])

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
    try { sessionStorage.removeItem(SEARCH_CACHE_KEY) } catch { /* ignore */ }
  }

  const seedSearch = (q: string) => {
    setQuery(q)
    setParams({ q }, { replace: true })
    if (q !== lastFetchedQ.current) {
      lastFetchedQ.current = q
      void runSearch(q)
    }
  }

  // Derived
  const allCards = useMemo(() => flattenItems(rawResults), [rawResults])

  const categoryOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const c of allCards) if (c.category) counts.set(c.category, (counts.get(c.category) ?? 0) + 1)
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
      if (pickedCategories.size > 0 && (!c.category || !pickedCategories.has(c.category))) return false
      if (pickedSuppliers.size > 0 && !pickedSuppliers.has(c.supplier)) return false
      if (hideOutOfStock && c.stock === 'out') return false
      if (c.price != null) {
        if (c.price < priceRange[0] || c.price > priceRange[1]) return false
      }
      return true
    })
    // Sort by relevance (highest matchScore first). Tie-break: in-stock before
    // out-of-stock, then by price ascending so the cheapest in-stock listing of
    // an equally-relevant part wins.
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

  return (
    <DiscoveryLayout>
<<<<<<< HEAD
      <header className="discovery-page-header">
        <p className="discovery-page-eyebrow">Explore & Learn</p>
        <h1 className="discovery-page-title">Hardware building blocks.</h1>
        <p className="discovery-page-sub">
          Learn the basics of component anatomy, find starter kits for your next PCB, or decode standard terminology.
        </p>
      </header>

      <section className="explore-section" id="anatomy" ref={anatomyRef}>
        <div className="explore-section-head">
          <div>
            <h2 className="explore-section-title">Component Anatomy</h2>
            <p className="explore-section-sub">
              Quick reference for what components do and when to use them.
            </p>
          </div>
        </div>
        <div className="theme-grid anatomy-grid">
          {anatomy.map((item) => (
            <div key={item.id} className="theme-card anatomy-card">
              <h3 className="theme-name">{item.name}</h3>
              <p className="theme-desc"><strong>What it is:</strong> {item.desc}</p>
              <p className="theme-desc"><strong>Use for:</strong> {item.use}</p>
              <button className="anatomy-btn" onClick={() => goToSearch(item.search)}>
                Shop {item.name} →
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="explore-section" id="starter-kits">
        <div className="explore-section-head">
          <div>
            <h2 className="explore-section-title">Starter Kits</h2>
            <p className="explore-section-sub">
              Pre-filled searches for the standard parts you need to build common circuits.
            </p>
          </div>
        </div>
        <div className="starter-grid">
          {starterKits.map((kit) => (
            <div key={kit.id} className="theme-card kit-card" onClick={() => goToSearch(kit.search)}>
              <h3 className="theme-name">{kit.name}</h3>
              <p className="theme-desc">{kit.desc}</p>
              <p className="kit-parts"><strong>Includes:</strong> {kit.parts}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="explore-section" id="glossary">
        <div className="explore-section-head">
          <div>
            <h2 className="explore-section-title">Quick Glossary</h2>
            <p className="explore-section-sub">
              Decoding the jargon of electronics.
            </p>
          </div>
        </div>
        <div className="glossary-grid">
          {glossary.map((g) => (
            <div key={g.term} className="glossary-item">
              <span className="glossary-term">{g.term}</span>
              <span className="glossary-def">{g.def}</span>
            </div>
          ))}
        </div>
      </section>
=======
      <div className="search-page" style={{ padding: 0 }}>
        <div className="search-bar-wrap" ref={historyWrapRef}>
          <form className="search-bar" onSubmit={handleSubmit} role="search" aria-label="Component search">
            <span className="search-bar-icon"><SearchSVG /></span>
            <input
              className="search-bar-input"
              type="text"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setHistoryOpen(true) }}
              onFocus={() => setHistoryOpen(true)}
              onKeyDown={(e) => { if (e.key === 'Escape') setHistoryOpen(false) }}
              placeholder='Try: "low-noise rail-to-rail op-amp in SOIC-8"'
              aria-label="Search query"
              aria-autocomplete="list"
              aria-expanded={historyOpen && visibleHistory.length > 0}
            />
            {hasSearched ? (
              <button type="button" className="search-bar-clear" onClick={clearSearch} aria-label="Clear search">
                Clear
              </button>
            ) : null}
            <button type="submit" className="search-bar-submit" disabled={loading || !query.trim()}>
              {loading ? 'Searching…' : 'Search'}
            </button>
          </form>

          {historyOpen && visibleHistory.length > 0 ? (
            <ul className="search-history" role="listbox">
              {visibleHistory.map((entry) => (
                <li key={entry.timestamp}>
                  <button
                    type="button"
                    className="search-history-row"
                    onMouseDown={(e) => e.preventDefault() /* keep input focus */}
                    onClick={() => pickHistory(entry)}
                  >
                    <span className="search-history-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 7v5l3 2" />
                      </svg>
                    </span>
                    <span className="search-history-query">{entry.query}</span>
                    <span className="search-history-meta">{entry.resultCount} hit{entry.resultCount === 1 ? '' : 's'}</span>
                    <span
                      role="button"
                      tabIndex={0}
                      className="search-history-remove"
                      aria-label={`Remove "${entry.query}" from history`}
                      title="Remove"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => { e.stopPropagation(); removeHistoryEntry(entry.timestamp) }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          e.stopPropagation()
                          removeHistoryEntry(entry.timestamp)
                        }
                      }}
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round">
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
                  <p style={{ color: 'var(--color-muted)', fontSize: '0.85rem', margin: 0 }}>—</p>
                ) : (
                  <ul className="search-filter-list">
                    {categoryOptions.map(([cat, count]) => (
                      <li key={cat}>
                        <label className="search-filter-item">
                          <input type="checkbox" checked={pickedCategories.has(cat)} onChange={() => togglePicker(pickedCategories, cat, setPickedCategories)} />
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
                          <input type="checkbox" checked={pickedSuppliers.has(sup)} onChange={() => togglePicker(pickedSuppliers, sup, setPickedSuppliers)} />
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
                  <input type="checkbox" checked={hideOutOfStock} onChange={(e) => setHideOutOfStock(e.target.checked)} />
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
                {!loading && visibleCards.length > 0 ? (
                  <span className="search-results-sort">Sorted by relevance</span>
                ) : null}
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
                  title={allCards.length === 0 ? 'No relevant parts found' : 'No matching parts'}
                  message={
                    allCards.length === 0
                      ? 'Nothing in the catalog looks like a real match for that query. Try different keywords or a more specific component name.'
                      : 'Loosen your filters or broaden your query.'
                  }
                />
              ) : (
                visibleCards.map((c) => {
                  const added = cartHas(c.partNo)
                  const saved = isSaved(c.partNo)
                  const stockBadge =
                    c.stock === 'in_stock' ? <Badge variant="blue">In Stock</Badge>
                      : c.stock === 'low' ? <Badge variant="orange">Low</Badge>
                      : c.stock === 'out' ? <Badge variant="red">Out</Badge>
                      : null
                  return (
                    <article
                      key={c.cardId}
                      className="search-result-card"
                      onClick={() => setSelectedPart(rawItemToPartDetail(c.raw))}
                      style={{ cursor: 'pointer' }}
                    >
                      <div className="search-result-image">
                        {c.imageUrl ? <img src={c.imageUrl} alt="" /> : <span className="search-result-image-placeholder">IC</span>}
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
        ) : (
          <>
            <header className="discovery-page-header">
              <p className="discovery-page-eyebrow">Explore</p>
              <h1 className="discovery-page-title">Search components, or browse by brand and theme.</h1>
              <p className="discovery-page-sub">
                Type a part description above to search the database, or pick a starting point below.
              </p>
            </header>

            <section className="explore-section" id="brand" aria-labelledby="brand-title">
              <div className="explore-section-head">
                <div>
                  <h2 id="brand-title" className="explore-section-title">By Brand</h2>
                  <p className="explore-section-sub">
                    Click a manufacturer to filter search to that ecosystem.
                  </p>
                </div>
              </div>
              <div className="brand-cloud" role="list">
                {brands.map((b) => (
                  <button
                    key={b}
                    type="button"
                    className="brand-tag"
                    onClick={() => seedSearch(b)}
                    role="listitem"
                    aria-label={`Search for parts by ${b}`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </section>

            <section className="explore-section" id="theme" aria-labelledby="theme-title">
              <div className="explore-section-head">
                <div>
                  <h2 id="theme-title" className="explore-section-title">By Theme</h2>
                  <p className="explore-section-sub">
                    Pick a use case and we'll pre-fill the search with the right keywords.
                  </p>
                </div>
              </div>
              <div className="theme-grid">
                {themes.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className="theme-card"
                    onClick={() => seedSearch(t.searchQuery)}
                    aria-label={`Explore ${t.name} parts`}
                  >
                    <span className="theme-icon" aria-hidden="true">{t.icon}</span>
                    <h3 className="theme-name">{t.name}</h3>
                    <p className="theme-desc">{t.description}</p>
                  </button>
                ))}
              </div>
            </section>
          </>
        )}

        <ComponentDetailModal part={selectedPart} onClose={() => setSelectedPart(null)} />
      </div>
>>>>>>> d1793a6497ed7e7d8e273a32a23e2ef55cd4946b
    </DiscoveryLayout>
  )
}
