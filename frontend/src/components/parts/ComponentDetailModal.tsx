import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useCart } from '../../cart/CartContext'
import { safeUrl } from '../../lib/safeUrl'
import './componentDetailModal.css'

export interface PartListing {
  supplier?: string | null
  supplier_pn?: string | null
  price?: number | null
  stock?: number | null
  product_url?: string | null
}

export interface PartDetail {
  id?: string | null
  mpn?: string | null
  manufacturer?: string | null
  category?: string | null
  description?: string | null
  datasheet_url?: string | null
  image_url?: string | null
  best?: PartListing | null
  listings?: PartListing[]
  specs?: Record<string, string | number | null | undefined> | null
}

const CloseSVG = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M6 6 18 18M18 6 6 18" />
  </svg>
)

const ExternalSVG = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M14 4h6v6" />
    <path d="M20 4 11 13" />
    <path d="M19 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h6" />
  </svg>
)

/* -------------------------------------------------------------------------- */
/* Spec filtering                                                              */
/* -------------------------------------------------------------------------- */

/** Spec keys we never show — regulatory codes, internal flags, catalog noise. */
const SPEC_BLACKLIST = new Set([
  // Export / customs / regulatory
  'useccn',
  'eueccn',
  'eccn',
  'tariffcode',
  'tariff',
  'svhc',
  'rohscompliant',
  'rohsphthalatescompliant',
  'reachcompliant',
  // Boolean catalog / internal flags
  'hazardous',
  'hazmat',
  'iscanonical',
  'canonical',
  'producttraceability',
  'productrange',
  'productstatus',
  // Internal sync metadata
  'lastsynced',
  'lastsync',
  'lastsyncedat',
  'createdat',
  'updatedat',
  'cachedat',
  'syncedat',
  // Empty/redundant catalog tags we don't want to surface
  'norm',
  'normalized',
  'searchkeywords',
])

const norm = (s: string) => s.toLowerCase().replace(/[\s_\-/]/g, '')

function isUserSpec(key: string, rawValue: unknown): boolean {
  const value = rawValue == null ? '' : String(rawValue).trim()
  if (!value) return false
  const v = value.toLowerCase()
  if (v === '-' || v === '—' || v === 'none' || v === 'null' || v === 'n/a' || v === 'na')
    return false
  return !SPEC_BLACKLIST.has(norm(key))
}

/** Sort specs by usefulness — likely-relevant ones first (voltage, power, dimensions, …). */
const PRIORITY_HINTS = [
  'voltage',
  'current',
  'power',
  'rpm',
  'speed',
  'frequency',
  'rate',
  'torque',
  'gear',
  'ratio',
  'size',
  'dimension',
  'length',
  'width',
  'height',
  'diameter',
  'mounting',
  'temperature',
  'humidity',
  'package',
  'termination',
  'pin',
  'pitch',
  'type',
  'function',
  'features',
  'protocol',
  'interface',
  'memory',
  'flash',
  'core',
  'bit',
  'channel',
  'tolerance',
  'accuracy',
  'resolution',
]

function specPriority(key: string): number {
  const lower = key.toLowerCase()
  for (let i = 0; i < PRIORITY_HINTS.length; i++) {
    if (lower.includes(PRIORITY_HINTS[i])) return i
  }
  return PRIORITY_HINTS.length + 1
}

function prettifyKey(key: string): string {
  // Convert "Operating Temperature" / "operatingTemperature" / "operating_temperature"
  // into "Operating Temperature".
  const spaced = key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
  return spaced
    .split(' ')
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ')
}

export interface ComponentDetailModalProps {
  part: PartDetail | null
  onClose: () => void
}

export default function ComponentDetailModal({ part, onClose }: ComponentDetailModalProps) {
  const { addItem } = useCart()
  const [addedKeys, setAddedKeys] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!part) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [part, onClose])

  const visibleSpecs = useMemo(() => {
    const raw = part?.specs ?? {}
    return Object.entries(raw)
      .filter(([k, v]) => isUserSpec(k, v))
      .map(([k, v]) => ({ key: k, label: prettifyKey(k), value: String(v) }))
      .sort((a, b) => specPriority(a.key) - specPriority(b.key) || a.label.localeCompare(b.label))
  }, [part])

  if (!part) return null

  const partLabel = part.mpn || part.manufacturer || part.id || 'Component'
  const sortedListings = [...(part.listings ?? [])].sort((a, b) => {
    const ap = a.price ?? Infinity
    const bp = b.price ?? Infinity
    return ap - bp
  })

  const handleAdd = (l: PartListing) => {
    const key = l.supplier_pn || part.mpn || part.id || `${l.supplier}:${partLabel}`
    addItem({
      partNo: key,
      name: partLabel,
      description: part.description ?? undefined,
      supplier: l.supplier || '-',
      unitPrice: l.price ?? 0,
      imageUrl: part.image_url ?? undefined,
      manufacturer: part.manufacturer ?? undefined,
      category: part.category ?? undefined,
      datasheetUrl: part.datasheet_url ?? undefined,
      productUrl: l.product_url ?? undefined,
      mpn: part.mpn ?? undefined,
    })
    setAddedKeys((prev) => new Set(prev).add(key))
  }

  return createPortal(
    <>
      <div className="cmp-modal-backdrop" onClick={onClose} aria-hidden="true" />
      <div className="cmp-modal" role="dialog" aria-modal="true" aria-labelledby="cmp-modal-title">
        <header className="cmp-modal-head">
          <div>
            <p className="cmp-modal-eyebrow">Component</p>
            <h2 id="cmp-modal-title" className="cmp-modal-title">
              {partLabel}
            </h2>
            <p className="cmp-modal-sub">
              {[part.manufacturer, part.category].filter(Boolean).join(' · ') || '-'}
            </p>
          </div>
          <button type="button" className="cmp-modal-close" onClick={onClose} aria-label="Close">
            <CloseSVG />
          </button>
        </header>

        <div className="cmp-modal-body">
          <div className="cmp-modal-image-row">
            <div className="cmp-modal-image">
              {safeUrl(part.image_url) ? (
                <img src={safeUrl(part.image_url)} alt="" />
              ) : (
                <span className="cmp-modal-image-placeholder">IC</span>
              )}
            </div>
            {part.description ? <p className="cmp-modal-desc">{part.description}</p> : null}
          </div>

          {safeUrl(part.datasheet_url) ? (
            <a
              className="cmp-modal-datasheet"
              href={safeUrl(part.datasheet_url)}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalSVG />
              <span>View datasheet</span>
            </a>
          ) : null}

          {/* Specs (filtered + prioritised) */}
          {visibleSpecs.length > 0 ? (
            <div>
              <h3 className="cmp-modal-section-title">Specs</h3>
              <dl className="cmp-specs">
                {visibleSpecs.map((s) => (
                  <div key={s.key} className="cmp-spec-row">
                    <dt className="cmp-spec-label">{s.label}</dt>
                    <dd className="cmp-spec-value">{s.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}

          {/* Suppliers */}
          <div>
            <h3 className="cmp-modal-section-title">
              {sortedListings.length} supplier{sortedListings.length === 1 ? '' : 's'}
            </h3>
            {sortedListings.length === 0 ? (
              <p style={{ color: 'var(--color-muted)', fontSize: '0.88rem' }}>
                No supplier listings cached for this part.
              </p>
            ) : (
              <div className="cmp-suppliers" role="table" aria-label="Supplier listings">
                {/* Header row — same column count as data rows so they line up. */}
                <span className="cmp-cell cmp-th" role="columnheader">
                  Supplier
                </span>
                <span className="cmp-cell cmp-th" role="columnheader">
                  Part #
                </span>
                <span className="cmp-cell cmp-th cmp-th-right" role="columnheader">
                  Price
                </span>
                <span className="cmp-cell cmp-th cmp-th-right" role="columnheader">
                  Stock
                </span>
                <span className="cmp-cell cmp-th" role="columnheader" aria-label="Add to cart" />
                <span
                  className="cmp-cell cmp-th"
                  role="columnheader"
                  aria-label="View on supplier"
                />

                {sortedListings.map((l, i) => {
                  const key = l.supplier_pn || `${l.supplier}-${i}`
                  const addedKey =
                    l.supplier_pn || part.mpn || part.id || `${l.supplier}:${partLabel}`
                  const isAdded = addedKeys.has(addedKey)
                  return (
                    <div key={key} role="row" className="cmp-row" style={{ display: 'contents' }}>
                      <span className="cmp-cell cmp-supplier-name" role="cell">
                        {l.supplier || '-'}
                      </span>
                      <span className="cmp-cell cmp-supplier-pn" role="cell">
                        {l.supplier_pn || '-'}
                      </span>
                      <span className="cmp-cell cmp-supplier-price" role="cell">
                        {l.price != null ? `$${l.price.toFixed(2)}` : '-'}
                      </span>
                      <span className="cmp-cell cmp-supplier-stock" role="cell">
                        {l.stock != null ? l.stock.toLocaleString() : '-'}
                      </span>
                      <span className="cmp-cell" role="cell">
                        <button
                          type="button"
                          className={`cmp-supplier-add${isAdded ? ' is-added' : ''}`}
                          onClick={() => handleAdd(l)}
                        >
                          {isAdded ? 'Added ✓' : 'Add'}
                        </button>
                      </span>
                      <span className="cmp-cell" role="cell">
                        <a
                          className="cmp-supplier-link"
                          href={safeUrl(l.product_url) || '#'}
                          target="_blank"
                          rel="noreferrer"
                          aria-disabled={!safeUrl(l.product_url)}
                          onClick={(e) => {
                            if (!safeUrl(l.product_url)) e.preventDefault()
                          }}
                        >
                          <span>View</span>
                          <ExternalSVG />
                        </a>
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </>,
    document.body,
  )
}
