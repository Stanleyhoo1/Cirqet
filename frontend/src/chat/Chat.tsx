import {
  KeyboardEvent,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  ChatApiError,
  deleteSession as apiDeleteSession,
  getSession,
  listSessions,
  renameSession as apiRenameSession,
  swapFindPartsSelection,
  type ChatKind,
  type ChatMessage,
  type ChatSessionFull,
  type ChatSessionSummary,
} from '../lib/chat'
import {
  dismissStream,
  getStreamByKey,
  getStreamBySession,
  startStream,
  subscribe as subscribeStreams,
} from '../lib/chatStreamStore'
import { safeUrl } from '../lib/safeUrl'
import ComponentDetailModal, { type PartDetail } from '../components/parts/ComponentDetailModal'
import { Badge } from '../components/ui'
import { useCart } from '../cart/CartContext'
import { useSaved } from '../lib/saved'
import { Markdown } from './markdown'
import SchematicPanel, { type SchematicPhase } from './SchematicPanel'
import { generateSessionSchematic, type SchematicResult } from '../lib/schematic'
import '../pages/search.css'
import './chat.css'

/* ------------------------------------------------------------------------ */
/* Helpers                                                                   */
/* ------------------------------------------------------------------------ */
function formatRelative(iso: string): string {
  const ts = new Date(iso).getTime()
  const diff = Date.now() - ts
  const min = 60_000,
    hour = 60 * min,
    day = 24 * hour
  if (diff < min) return 'just now'
  if (diff < hour) return `${Math.floor(diff / min)}m`
  if (diff < day) return `${Math.floor(diff / hour)}h`
  if (diff < 7 * day) return `${Math.floor(diff / day)}d`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

const TrashSVG = () => (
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
  </svg>
)

const PlusSVG = () => (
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

const PencilSVG = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M14 4l6 6-12 12H2v-6z" />
    <path d="M12.5 5.5 18 11" />
  </svg>
)

const SchematicSVG = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="9" width="6" height="6" rx="1" />
    <path d="M9 12h4M15 5v4M15 15v4" />
    <circle cx="15" cy="12" r="2" />
    <path d="M17 12h4" />
  </svg>
)

/* ------------------------------------------------------------------------ */
/* Tool result rendering                                                     */
/* ------------------------------------------------------------------------ */
const PlusSmallSVG = () => (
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

const CheckSmallSVG = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M5 12l4 4L19 7" />
  </svg>
)

const BookmarkSVG = ({ filled }: { filled?: boolean }) => (
  <svg
    viewBox="0 0 24 24"
    fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M6 4h12v17l-6-4-6 4z" />
  </svg>
)

function fmtPrice(p: number | null | undefined): string {
  if (p == null || !Number.isFinite(p)) return '-'
  return `$${p.toFixed(2)}`
}

/** Render a single search-result-card-style block for one component row.
 *  Used both for the recommended pick and the alternatives list. */
function ChatSearchResultCard({
  row,
  onSelect,
  recommended = false,
}: {
  row: Record<string, unknown>
  onSelect: (part: PartDetail) => void
  recommended?: boolean
}) {
  const { addItem, items: cartItems } = useCart()
  const { isSaved, toggle: toggleSaved } = useSaved()

  const partNo = (row.mpn as string) || (row.id as string) || '-'
  const manufacturer = (row.manufacturer as string) || ''
  const description = (row.description as string) || undefined
  const category = (row.category as string) || undefined
  const imageUrl = safeUrl(row.image_url as string)
  const datasheetUrl = safeUrl(row.datasheet_url as string)
  const best = (row.best as Record<string, unknown> | null) ?? null
  const supplier = (best?.supplier as string) || '-'
  const price = (best?.price as number | null | undefined) ?? null
  const stockQty = (best?.stock as number | null | undefined) ?? null
  const productUrl = safeUrl(best?.product_url as string)

  const stockBadge =
    stockQty == null ? null : stockQty <= 0 ? (
      <Badge variant="red">Out</Badge>
    ) : stockQty < 10 ? (
      <Badge variant="orange">Low</Badge>
    ) : (
      <Badge variant="blue">In Stock</Badge>
    )

  const added = cartItems.some((it) => it.partNo === partNo)
  const saved = isSaved(partNo)

  return (
    <article
      className={`search-result-card${recommended ? ' is-recommended' : ''}`}
      onClick={() => onSelect(row as PartDetail)}
      style={{ cursor: 'pointer' }}
    >
      <div className="search-result-image">
        {imageUrl ? (
          <img src={imageUrl} alt="" />
        ) : (
          <span className="search-result-image-placeholder">IC</span>
        )}
      </div>

      <div className="search-result-body">
        <div className="search-result-row1">
          <span className="search-result-name">{partNo}</span>
          {stockBadge}
          {recommended ? <Badge variant="blue">Recommended</Badge> : null}
          <span className="search-result-supplier">{supplier}</span>
        </div>

        {description ? <p className="search-result-desc">{description}</p> : null}

        <div className="search-result-meta">
          <span className="search-result-price">{fmtPrice(price)}</span>
          {stockQty != null && stockQty > 0 ? (
            <span className="search-result-stockcount">{stockQty.toLocaleString()} in stock</span>
          ) : null}
          {category ? <Badge variant="dim">{category}</Badge> : null}
          {manufacturer ? <span className="search-result-stockcount">{manufacturer}</span> : null}
        </div>
      </div>

      <div className="search-result-actions" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className={`search-result-add${added ? ' is-added' : ''}`}
          onClick={() =>
            addItem({
              partNo,
              name: partNo,
              description,
              supplier,
              unitPrice: price ?? 0,
              imageUrl,
              category,
              datasheetUrl,
              productUrl,
              manufacturer: manufacturer || undefined,
              mpn: (row.mpn as string) || undefined,
            })
          }
          aria-label={added ? `${partNo} added to cart` : `Add ${partNo} to cart`}
        >
          {added ? <CheckSmallSVG /> : <PlusSmallSVG />}
          <span>{added ? 'Added' : 'Add'}</span>
        </button>
        <button
          type="button"
          className={`search-result-save${saved ? ' is-saved' : ''}`}
          onClick={() =>
            toggleSaved({
              partNo,
              name: partNo,
              description,
              supplier,
              unitPrice: price,
              stock:
                stockQty == null
                  ? 'unknown'
                  : stockQty <= 0
                    ? 'out'
                    : stockQty < 10
                      ? 'low'
                      : 'in_stock',
              category,
              imageUrl,
              productUrl,
              savedAt: Date.now(),
            })
          }
          aria-pressed={saved}
          aria-label={saved ? `Remove ${partNo} from saved` : `Save ${partNo}`}
          title={saved ? 'Saved' : 'Save'}
        >
          <BookmarkSVG filled={saved} />
        </button>
      </div>
    </article>
  )
}

function ChatSearchResults({
  rows,
  onSelectPart,
}: {
  rows: Array<Record<string, unknown>>
  onSelectPart: (part: PartDetail) => void
}) {
  const [showAlts, setShowAlts] = useState(false)
  if (rows.length === 0) {
    return (
      <div className="chat-tool-results">
        <div className="chat-tool-results-summary">No matches found.</div>
      </div>
    )
  }
  // 1 recommended + up to 5 alternatives
  const recommended = rows[0]
  const alternatives = rows.slice(1, 6)
  return (
    <div className="chat-tool-results">
      <div className="chat-search-results-list">
        <ChatSearchResultCard row={recommended} onSelect={onSelectPart} recommended />
        {alternatives.length > 0 ? (
          <button
            type="button"
            className="chat-search-alts-toggle"
            onClick={() => setShowAlts((s) => !s)}
          >
            {showAlts
              ? 'Hide alternatives'
              : `Show ${alternatives.length} alternative${alternatives.length === 1 ? '' : 's'}`}
          </button>
        ) : null}
        {showAlts
          ? alternatives.map((row, i) => (
              <ChatSearchResultCard key={`${row.id ?? i}`} row={row} onSelect={onSelectPart} />
            ))
          : null}
      </div>
    </div>
  )
}

/** Project-Builder find-parts shapes. Mirrors backend FindPartsResponse so we
 *  don't have to adapt at every render site. */
interface PartOption {
  provider: string
  title: string
  manufacturer?: string | null
  manufacturer_part_number?: string | null
  supplier_part_number?: string | null
  unit_price?: number | null
  in_stock_quantity?: number | null
  product_url?: string | null
  image_url?: string | null
  datasheet_url?: string | null
}

interface FindPartsBuildSlot {
  component_type: string
  role?: string | null
  quantity: number
  required: boolean
  selected: PartOption | null
  alternatives: PartOption[]
  selection_reason?: string | null
}

/** Adapt a `PartOption` from the find-parts response into the row shape
 *  `ChatSearchResultCard` and `ComponentDetailModal` expect. Lets us reuse
 *  the same visuals without duplicating cart/save/modal plumbing.
 *
 *  We surface the single sourced listing under both `best` (for the card
 *  preview) and `listings` (so the modal's supplier table renders the
 *  price + product URL row). PartOption doesn't carry specs/category, so
 *  those panels stay hidden — the modal already gracefully no-ops them. */
function partOptionToRow(p: PartOption): Record<string, unknown> {
  const partNo = p.manufacturer_part_number || p.supplier_part_number || p.title
  const listing = {
    supplier: p.provider,
    supplier_pn: p.supplier_part_number ?? null,
    price: p.unit_price ?? null,
    stock: p.in_stock_quantity ?? null,
    product_url: p.product_url ?? null,
  }
  return {
    id: partNo,
    mpn: p.manufacturer_part_number || p.supplier_part_number || partNo,
    manufacturer: p.manufacturer ?? '',
    description: p.title,
    image_url: p.image_url ?? undefined,
    datasheet_url: p.datasheet_url ?? undefined,
    best: listing,
    listings: [listing],
  }
}

function FindPartsSlot({
  slot,
  componentIndex,
  onSelectPart,
  onSwap,
  swapBusy,
}: {
  slot: FindPartsBuildSlot
  componentIndex: number
  onSelectPart: (part: PartDetail) => void
  onSwap: ((altIndex: number) => Promise<void>) | null
  swapBusy: boolean
}) {
  const [showAlts, setShowAlts] = useState(false)
  const alts = slot.alternatives ?? []
  return (
    <div className="chat-find-parts-slot">
      <div className="chat-find-parts-slot-head">
        <span className="chat-find-parts-slot-type">
          {slot.component_type} × {slot.quantity}
        </span>
        {slot.role ? <span className="chat-find-parts-slot-role">{slot.role}</span> : null}
      </div>
      {slot.selection_reason ? (
        <p className="chat-find-parts-slot-reason">{slot.selection_reason}</p>
      ) : null}

      {slot.selected ? (
        <ChatSearchResultCard
          row={partOptionToRow(slot.selected)}
          onSelect={onSelectPart}
          recommended
        />
      ) : (
        <div className="chat-find-parts-no-match">
          No supplier match was selected for this component.
        </div>
      )}

      {alts.length > 0 ? (
        <button
          type="button"
          className="chat-search-alts-toggle"
          onClick={() => setShowAlts((s) => !s)}
        >
          {showAlts
            ? 'Hide alternatives'
            : `Show ${alts.length} alternative${alts.length === 1 ? '' : 's'}`}
        </button>
      ) : null}
      {showAlts
        ? alts.map((alt, i) => (
            <div key={`${slot.component_type}-alt-${i}`} className="chat-find-parts-alt">
              <ChatSearchResultCard row={partOptionToRow(alt)} onSelect={onSelectPart} />
              {onSwap ? (
                <button
                  type="button"
                  className="chat-find-parts-swap-btn"
                  onClick={() => {
                    void onSwap(i)
                  }}
                  disabled={swapBusy}
                  aria-label={`Use ${alt.manufacturer_part_number || alt.title} for slot ${componentIndex + 1}`}
                >
                  {swapBusy ? 'Swapping…' : 'Use this instead'}
                </button>
              ) : null}
            </div>
          ))
        : null}
    </div>
  )
}

interface FindPartsCompatibility {
  summary?: string
  issues?: Array<{ severity: string; components: number[]; message: string }>
  stale?: boolean
}

function CompatibilityBanner({ report }: { report: FindPartsCompatibility }) {
  const issues = report.issues ?? []
  const hasError = issues.some((i) => i.severity === 'error')
  const hasWarn = issues.some((i) => i.severity === 'warn')
  const variant = hasError ? 'error' : hasWarn ? 'warn' : 'ok'
  return (
    <div
      className={`chat-compat-banner chat-compat-banner-${variant}${report.stale ? ' is-stale' : ''}`}
    >
      <div className="chat-compat-banner-head">
        <strong>
          {variant === 'ok'
            ? 'Compatibility: looks good'
            : variant === 'warn'
              ? 'Compatibility: review warnings'
              : 'Compatibility: issues found'}
        </strong>
        {report.stale ? <span className="chat-compat-stale">Stale: re-run after swap</span> : null}
      </div>
      {report.summary ? <p className="chat-compat-summary">{report.summary}</p> : null}
      {issues.length > 0 ? (
        <ul className="chat-compat-issues">
          {issues.map((iss, i) => (
            <li key={i} className={`chat-compat-issue chat-compat-issue-${iss.severity}`}>
              <span className="chat-compat-issue-tag">{iss.severity}</span>
              <span className="chat-compat-issue-text">
                {iss.components && iss.components.length > 0 ? (
                  <span className="chat-compat-issue-slots">
                    [{iss.components.map((c) => `#${c + 1}`).join(', ')}]
                  </span>
                ) : null}{' '}
                {iss.message}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

function ToolResultCards({
  name,
  result,
  onSelectPart,
  sessionId,
  onFindPartsPatched,
}: {
  name: string
  result: unknown
  onSelectPart: (part: PartDetail) => void
  /** Active session id, needed for the swap endpoint. When null, the
   *  alternatives still render but the "Use this instead" button is hidden. */
  sessionId?: number | null
  /** Called after a successful swap so the parent can patch the persisted
   *  tool result locally without refetching the whole session. */
  onFindPartsPatched?: (next: {
    build: Array<Record<string, unknown>>
    compatibility: FindPartsCompatibility | null
  }) => void
}) {
  if (name === 'search_components' && result && typeof result === 'object') {
    const r = result as { results?: Array<Record<string, unknown>>; count?: number }
    const results = Array.isArray(r.results) ? r.results : []
    return <ChatSearchResults rows={results} onSelectPart={onSelectPart} />
  }

  if (name === 'build_bom' && result && typeof result === 'object') {
    const r = result as {
      components?: Array<Record<string, unknown>>
      count?: number
      error?: string
    }
    const comps = Array.isArray(r.components) ? r.components : []
    return (
      <div className="chat-tool-results">
        {r.error ? (
          <div className="chat-tool-error" role="alert">
            BOM generation failed: {r.error}
          </div>
        ) : null}
        <div className="chat-tool-results-summary">
          {comps.length} component{comps.length === 1 ? '' : 's'} in BOM
        </div>
        <div className="chat-bom-cards">
          {comps.map((c, i) => (
            <BomComponentBlock key={i} component={c} onSelectPart={onSelectPart} />
          ))}
        </div>
      </div>
    )
  }

  if (name === 'finalize_build' && result && typeof result === 'object') {
    const r = result as {
      components?: Array<Record<string, unknown>>
      error?: string
    }
    const comps = Array.isArray(r.components) ? r.components : []
    return (
      <div className="chat-tool-results">
        {r.error ? (
          <div className="chat-tool-error" role="alert">
            Could not assemble final list: {r.error}
          </div>
        ) : null}
        <div className="chat-tool-results-summary">
          Final build · {comps.length} component{comps.length === 1 ? '' : 's'}
        </div>
        <div className="chat-finalize-list">
          {comps.map((c, i) => (
            <FinalizeBuildItem key={i} item={c} onSelectPart={onSelectPart} />
          ))}
        </div>
      </div>
    )
  }

  if (name === 'find_parts' && result && typeof result === 'object') {
    return (
      <FindPartsCards
        result={
          result as {
            build?: FindPartsBuildSlot[]
            errors?: string[]
            compatibility?: FindPartsCompatibility | null
          }
        }
        sessionId={sessionId ?? null}
        onSelectPart={onSelectPart}
        onPatched={onFindPartsPatched}
      />
    )
  }

  return null
}

/** One row in a finalize_build result: a small header with the generic type +
 *  quantity + role + status badge, optional reasoning, and the chosen /
 *  suggested part rendered as a search-result-card. */
function FinalizeBuildItem({
  item,
  onSelectPart,
}: {
  item: Record<string, unknown>
  onSelectPart: (part: PartDetail) => void
}) {
  const type = (item.type as string) || '-'
  const role = (item.role as string) || ''
  const reasoning = (item.reasoning as string) || ''
  const qty = (item.quantity as number) || 1
  const status = (item.status as string) || 'missing'
  const match = (item.match as Record<string, unknown> | null) ?? null

  const statusBadge =
    status === 'chosen' ? (
      <Badge variant="green">Chosen</Badge>
    ) : status === 'suggested' ? (
      <Badge variant="blue">Suggested</Badge>
    ) : (
      <Badge variant="dim">No match</Badge>
    )

  return (
    <article className="chat-finalize-item">
      <header className="chat-finalize-item-head">
        <span className="chat-finalize-item-title">{type}</span>
        {statusBadge}
        <span className="chat-finalize-item-qty">qty {qty}</span>
        {role ? <span className="chat-finalize-item-role">{role}</span> : null}
      </header>
      {reasoning ? <p className="chat-finalize-item-reasoning">{reasoning}</p> : null}
      {match ? (
        <ChatSearchResultCard
          row={match}
          onSelect={onSelectPart}
          recommended={status === 'suggested'}
        />
      ) : (
        <p className="chat-finalize-item-empty">
          No matching part in the database. Search for this manually.
        </p>
      )}
    </article>
  )
}

/** Stateful wrapper for the find-parts tool result. Owns the swap-busy
 *  flag and the swap callback so each slot doesn't have to duplicate the
 *  fetch logic. */
function FindPartsCards({
  result,
  sessionId,
  onSelectPart,
  onPatched,
}: {
  result: {
    build?: FindPartsBuildSlot[]
    errors?: string[]
    compatibility?: FindPartsCompatibility | null
  }
  sessionId: number | null
  onSelectPart: (part: PartDetail) => void
  onPatched?: (next: {
    build: Array<Record<string, unknown>>
    compatibility: FindPartsCompatibility | null
  }) => void
}) {
  const [busyComponentIdx, setBusyComponentIdx] = useState<number | null>(null)
  const [swapError, setSwapError] = useState<string | null>(null)
  const slots = Array.isArray(result.build) ? result.build : []
  const compat = result.compatibility ?? null

  const swap =
    sessionId == null
      ? null
      : async (componentIndex: number, alternativeIndex: number) => {
          setSwapError(null)
          setBusyComponentIdx(componentIndex)
          try {
            const res = await swapFindPartsSelection(sessionId, componentIndex, alternativeIndex)
            onPatched?.({
              build: res.build,
              compatibility: (res.compatibility as FindPartsCompatibility | null) ?? null,
            })
          } catch (err) {
            setSwapError(err instanceof Error ? err.message : 'Swap failed.')
          } finally {
            setBusyComponentIdx(null)
          }
        }

  return (
    <div className="chat-tool-results">
      <div className="chat-tool-results-summary">Sourced parts ({slots.length})</div>
      {compat ? <CompatibilityBanner report={compat} /> : null}
      <div className="chat-find-parts-list">
        {slots.map((slot, i) => (
          <FindPartsSlot
            key={`${slot.component_type}-${i}`}
            slot={slot}
            componentIndex={i}
            onSelectPart={onSelectPart}
            onSwap={swap == null ? null : (alt) => swap(i, alt)}
            swapBusy={busyComponentIdx === i}
          />
        ))}
      </div>
      {swapError ? (
        <div className="chat-tool-error" role="alert">
          {swapError}
        </div>
      ) : null}
      {result.errors && result.errors.length > 0 ? (
        <div className="chat-tool-error" role="alert">
          <strong>Some components had issues:</strong>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {result.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------------ */
/* BOM component card — generic type/role/reasoning summary.                 */
/* Sourcing data is a separate `find_parts` tool turn rendered below this    */
/* one; this card is the project-plan recap, not a sourcing target.          */
/* ------------------------------------------------------------------------ */
function BomComponentBlock({
  component,
}: {
  component: Record<string, unknown>
  onSelectPart: (part: PartDetail) => void
}) {
  const type = (component.type as string) || '-'
  const role = component.role as string | undefined
  const qty = (component.quantity as number) || 1
  const required = component.required !== false
  const reasoning = component.reasoning as string | undefined
  const specs = (component.specs as Record<string, unknown> | undefined) || {}
  const specEntries = Object.entries(specs).slice(0, 4)

  return (
    <article className="chat-bom-card">
      <div className="chat-bom-card-body">
        <div className="chat-bom-card-row1">
          <span className="chat-bom-card-title">{type}</span>
          {!required ? <span className="chat-bom-card-tag">optional</span> : null}
          <span className="chat-bom-card-qty">qty {qty}</span>
        </div>
        {role ? <p className="chat-bom-card-role">{role}</p> : null}
        {specEntries.length > 0 ? (
          <ul className="chat-bom-card-specs">
            {specEntries.map(([k, v]) => (
              <li key={k}>
                <span className="chat-bom-card-spec-key">{k}</span>
                <span className="chat-bom-card-spec-val">{String(v)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {reasoning ? <p className="chat-bom-card-reasoning">{reasoning}</p> : null}
      </div>
    </article>
  )
}

/* ------------------------------------------------------------------------ */
/* Main Chat component                                                       */
/* ------------------------------------------------------------------------ */
export interface ChatProps {
  /** Kind used for NEW sessions started from the kickoff form here. */
  kind: ChatKind
  /** When set, load this session on mount. */
  activeSessionId: number | null
  /** Notified when a new session is created (route should update URL). */
  onSessionCreated: (id: number) => void
  /** Notified when the active session is deleted. */
  onSessionDeleted: () => void
  /** Render the kickoff form when there's no active session. Receives a
   *  `onSend` callback that creates a session with the given message. */
  renderKickoff: (api: {
    onSend: (message: string) => Promise<void>
    sending: boolean
  }) => ReactNode
  /** Optional collapsed-mode summary text to show above an active session. */
  kickoffSummary?: (session: ChatSessionFull) => ReactNode
  composerPlaceholder?: string
  /** When true, the sessions sidebar lists EVERY conversation the user
   *  owns (search + build), not just `kind`. Follow-up messages still
   *  use the active session's own kind so a search thread keeps its
   *  search system prompt and a build thread keeps its build prompt. */
  listAllKinds?: boolean
  /** Override for the sidebar header title. Defaults to "Component
   *  Searches" / "Project Builds" based on `kind`. */
  sidebarTitle?: string
  /** When true, build sessions that have sourced parts get a "Schematic"
   *  button in the header that opens a slide-over with the generated netlist
   *  (My Projects). The netlist is generated on demand and cached server-side
   *  on the session, so it persists across reloads and is regeneratable. */
  enableSchematic?: boolean
}

export default function Chat({
  kind,
  activeSessionId,
  onSessionCreated,
  onSessionDeleted,
  renderKickoff,
  kickoffSummary,
  composerPlaceholder,
  listAllKinds = false,
  sidebarTitle,
  enableSchematic = false,
}: ChatProps) {
  // Sidebar state
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loadingSessions, setLoadingSessions] = useState(true)

  // Active thread
  const [activeSession, setActiveSession] = useState<ChatSessionFull | null>(null)
  const [loadingThread, setLoadingThread] = useState(false)

  // Schematic slide-over (My Projects only — gated by `enableSchematic`).
  const [schematicOpen, setSchematicOpen] = useState(false)
  const [schematicPhase, setSchematicPhase] = useState<SchematicPhase>('idle')
  const [schematicError, setSchematicError] = useState<string | null>(null)

  // When the user submits in the kickoff form, startStream() returns
  // an internal stream key BEFORE the backend assigns a real sessionId
  // (it lands later via the `session_created` SSE event). Until then we
  // can't look up the stream by sessionId — so we hold onto the key and
  // resolve via getStreamByKey as a fallback. Without this, kickoff
  // messages sent on a search-kind chat would just disappear: the
  // stream existed in the store but Chat had nothing to subscribe to.
  const [kickoffStreamKey, setKickoffStreamKey] = useState<number | null>(null)

  // Streaming state lives in a module-level store so navigating away mid-reply
  // doesn't kill the in-flight request. Subscribe to whatever stream targets
  // the currently active session, falling back to the kickoff key during the
  // brief window between submit and session_created.
  const activeStream = useSyncExternalStore(
    subscribeStreams,
    () => {
      if (activeSessionId != null) {
        const s = getStreamBySession(activeSessionId)
        if (s) return s
      }
      if (kickoffStreamKey != null) return getStreamByKey(kickoffStreamKey)
      return null
    },
    () => null,
  )
  const sending = activeStream?.status === 'pending'
  const streamingText = activeStream?.streamingText ?? ''
  const streamingTools = activeStream?.streamingTools ?? []

  const [composerValue, setComposerValue] = useState('')
  const [error, setError] = useState<string | null>(null)

  const threadRef = useRef<HTMLDivElement | null>(null)
  const composerRef = useRef<HTMLTextAreaElement | null>(null)

  // Component-detail modal
  const [selectedPart, setSelectedPart] = useState<PartDetail | null>(null)

  // Auto-dismiss transient errors after 6s. The user can also close manually.
  useEffect(() => {
    if (!error) return
    const t = window.setTimeout(() => setError(null), 6000)
    return () => window.clearTimeout(t)
  }, [error])

  /* -------- Sidebar load -------- */
  const loadSidebar = useCallback(
    async (cursor?: string) => {
      if (!cursor) setLoadingSessions(true)
      try {
        // listAllKinds: omit `kind` so the backend returns search + build.
        const res = await listSessions({
          kind: listAllKinds ? undefined : kind,
          cursor,
          limit: 30,
        })
        setSessions((prev) => (cursor ? [...prev, ...res.sessions] : res.sessions))
        setNextCursor(res.next_cursor)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load sessions.')
      } finally {
        setLoadingSessions(false)
      }
    },
    [kind, listAllKinds],
  )

  useEffect(() => {
    void loadSidebar()
  }, [loadSidebar])

  /* -------- Active session load -------- */
  useEffect(() => {
    if (activeSessionId == null) {
      setActiveSession(null)
      return
    }
    if (activeSession?.id === activeSessionId) return
    setLoadingThread(true)
    getSession(activeSessionId)
      .then((s) => setActiveSession(s))
      .catch((err) => {
        // A 404 means the persisted/URL session id points at a session
        // that no longer exists (deleted elsewhere, DB reset, other
        // account). Treat it like a deletion so the parent drops the
        // stale id — otherwise every mount re-errors on the same id.
        if (err instanceof ChatApiError && err.status === 404) {
          onSessionDeleted()
          return
        }
        setError(err instanceof Error ? err.message : 'Could not load conversation.')
      })
      .finally(() => setLoadingThread(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSessionId])

  /* -------- Auto-scroll thread to bottom on new content --------
     `sending` covers the moment a message is sent: the optimistic user
     bubble renders before any stream text arrives, and without this dep
     the thread wouldn't scroll until the reply started. */
  useEffect(() => {
    const el = threadRef.current
    if (!el) return
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ top: el.scrollHeight, behavior: reduceMotion ? 'auto' : 'smooth' })
  }, [activeSession?.messages.length, streamingText, streamingTools.length, sending])

  /* -------- Sending -------- */
  const sendMessage = useCallback(
    async (msg: string) => {
      const trimmed = msg.trim()
      if (!trimmed || sending) return
      setError(null)
      if (activeSession) {
        // Follow-ups use the SESSION's own kind, not the prop kind. This
        // matters when `listAllKinds` is true (e.g. /my-projects shows
        // search + build sessions): a search-kind chat must keep using
        // the search system prompt even though Chat is mounted with
        // kind="build" for new sessions.
        startStream({
          kind: activeSession.kind,
          message: trimmed,
          sessionId: activeSession.id,
        })
      } else {
        // Kickoff path: capture the key so the lookup above can find this
        // stream before session_created lands a real sessionId.
        const key = startStream({ kind, message: trimmed })
        setKickoffStreamKey(key)
      }
    },
    [activeSession, kind, sending],
  )

  // Drop the kickoff key once the stream has either:
  //   - acquired a real sessionId we can resolve via getStreamBySession, OR
  //   - disappeared from the store (dismissed / aborted).
  // After dropping, `activeStream` still resolves through the sessionId
  // path so there's no flicker.
  useEffect(() => {
    if (kickoffStreamKey == null) return
    const s = getStreamByKey(kickoffStreamKey)
    if (s == null || s.sessionId != null) setKickoffStreamKey(null)
  }, [kickoffStreamKey, activeStream])

  /* -------- Stream completion: merge final messages + dismiss entry -------- */
  useEffect(() => {
    if (!activeStream) return
    if (activeStream.status === 'error') {
      setError(activeStream.error ?? 'Stream failed.')
      dismissStream(activeStream.key)
      return
    }
    if (activeStream.status !== 'done') return

    if (activeStream.finalMessages && activeStream.finalMessages.length > 0) {
      const finalMsgs = activeStream.finalMessages
      const newTitle = activeStream.finalSessionTitle
      const newUpdated = activeStream.finalSessionUpdatedAt
      setActiveSession((prev) => {
        if (!prev) return prev
        // Skip the merge if these messages already arrived via a fresh
        // getSession (happens when the stream finishes while the user is
        // viewing a different session, then they come back).
        const existingIds = new Set(prev.messages.map((m) => m.id))
        const toAdd = finalMsgs.filter((m) => !existingIds.has(m.id))
        if (toAdd.length === 0) {
          return {
            ...prev,
            title: newTitle ?? prev.title,
            updated_at: newUpdated ?? prev.updated_at,
          }
        }
        return {
          ...prev,
          title: newTitle ?? prev.title,
          updated_at: newUpdated ?? prev.updated_at,
          messages: [...prev.messages.filter((m) => m.id !== -1), ...toAdd],
        }
      })
      const sid = activeStream.sessionId
      if (sid != null) {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sid
              ? {
                  ...s,
                  title: newTitle ?? s.title,
                  updated_at: newUpdated ?? s.updated_at,
                  message_count: s.message_count + finalMsgs.length,
                }
              : s,
          ),
        )
      }
    }
    dismissStream(activeStream.key)
  }, [activeStream])

  /* -------- Session created from a stream we started while sessionId was
   *           null: surface the new id via the route callback so the URL
   *           reflects the live session, and seed the sidebar. -------- */
  const announcedSessionRef = useRef<number | null>(null)
  useEffect(() => {
    if (!activeStream || activeStream.sessionId == null) return
    if (announcedSessionRef.current === activeStream.sessionId) return
    if (activeSession?.id === activeStream.sessionId) return
    announcedSessionRef.current = activeStream.sessionId
    onSessionCreated(activeStream.sessionId)
  }, [activeStream?.sessionId, activeSession?.id, onSessionCreated])

  const handleComposerSubmit = useCallback(async () => {
    const v = composerValue
    setComposerValue('')
    await sendMessage(v)
  }, [composerValue, sendMessage])

  const handleComposerKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void handleComposerSubmit()
    }
  }

  const handleSelectSession = (s: ChatSessionSummary) => {
    if (s.id === activeSession?.id) return
    onSessionCreated(s.id) // reuses the URL-update callback
  }

  const handleDeleteSession = async (id: number) => {
    setSessions((prev) => prev.filter((s) => s.id !== id))
    if (activeSession?.id === id) {
      setActiveSession(null)
      onSessionDeleted()
    }
    try {
      await apiDeleteSession(id)
    } catch {
      void loadSidebar()
    }
  }

  const handleRenameSession = async (id: number, title: string) => {
    const cleaned = title.trim()
    if (!cleaned) return
    // Optimistic update so the rename feels instant.
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, title: cleaned } : s)))
    setActiveSession((prev) => (prev && prev.id === id ? { ...prev, title: cleaned } : prev))
    try {
      const updated = await apiRenameSession(id, cleaned)
      // Backend may have applied additional cleanup; resync.
      setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, title: updated.title } : s)))
      setActiveSession((prev) =>
        prev && prev.id === id ? { ...prev, title: updated.title } : prev,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename conversation.')
      void loadSidebar()
    }
  }

  const handleNewSession = () => {
    setActiveSession(null)
    onSessionDeleted() // drops ?session= from URL
  }

  /* -------- Derived: messages to render -------- */
  const renderedMessages = useMemo(() => {
    if (!activeSession) return []
    // Hide bare "tool" rows from the user-facing thread; their data renders
    // inside the assistant message that triggered them. Keep assistant rows
    // that have any text content OR a tool_calls payload (so the kickoff
    // BOM cards still render even when the assistant said nothing textual).
    const list = activeSession.messages.filter((m) => {
      if (m.role === 'user') return true
      if (m.role !== 'assistant') return false
      if (m.content) return true
      const calls =
        m.payload && typeof m.payload === 'object'
          ? (m.payload as Record<string, unknown>).tool_calls
          : null
      return Array.isArray(calls) && calls.length > 0
    })
    // Optimistic user message from an in-flight stream — survives
    // re-mounts because the store outlives the component.
    if (
      activeStream &&
      activeStream.sessionId === activeSession.id &&
      activeStream.status === 'pending'
    ) {
      list.push({
        id: -1,
        role: 'user',
        content: activeStream.optimisticUserMessage,
        created_at: new Date().toISOString(),
      } as ChatMessage)
    }
    return list
  }, [activeSession, activeStream])

  /* -------- Tool result cards from PERSISTED tool messages -------- */
  const persistedToolByCallId = useMemo(() => {
    const map = new Map<string, { name: string; result: unknown }>()
    if (!activeSession) return map
    for (const m of activeSession.messages) {
      if (m.role === 'tool' && m.payload && typeof m.payload === 'object') {
        const p = m.payload as Record<string, unknown>
        if (typeof p.tool_call_id === 'string') {
          map.set(p.tool_call_id, { name: (p.name as string) || '', result: p.result })
        }
      }
    }
    return map
  }, [activeSession])

  /* -------- Local patch after a successful find-parts swap -------- */
  const handleFindPartsPatched = useCallback(
    (next: {
      build: Array<Record<string, unknown>>
      compatibility: FindPartsCompatibility | null
    }) => {
      setActiveSession((prev) => {
        if (!prev) return prev
        // Patch the most recent find_parts tool message in place. The swap
        // endpoint mutates the same message server-side; we mirror that here
        // so the next render reads the new build without a getSession call.
        let patched = false
        const newMessages = [...prev.messages]
        for (let i = newMessages.length - 1; i >= 0; i--) {
          const m = newMessages[i]
          if (m.role !== 'tool' || !m.payload || typeof m.payload !== 'object') continue
          const p = m.payload as Record<string, unknown>
          if (p.name !== 'find_parts') continue
          const oldResult = (p.result && typeof p.result === 'object' ? p.result : {}) as Record<
            string,
            unknown
          >
          const newResult = {
            ...oldResult,
            build: next.build,
            compatibility: next.compatibility,
          }
          newMessages[i] = {
            ...m,
            payload: { ...p, result: newResult },
          }
          patched = true
          break
        }
        if (!patched) return prev
        return { ...prev, messages: newMessages }
      })
    },
    [],
  )

  /* -------- Schematic slide-over (My Projects) -------- */
  // A project can show a schematic once it has sourced parts. Reuse the same
  // find_parts tool turns the chat already renders as the data source.
  const sessionHasFindParts = useMemo(() => {
    if (!activeSession) return false
    return activeSession.messages.some((m) => {
      if (m.role !== 'tool' || !m.payload || typeof m.payload !== 'object') return false
      const p = m.payload as Record<string, unknown>
      if (p.name !== 'find_parts') return false
      const r = p.result
      const build = r && typeof r === 'object' ? (r as Record<string, unknown>).build : null
      return Array.isArray(build) && build.length > 0
    })
  }, [activeSession])

  const schematic: SchematicResult | null = activeSession?.schematic ?? null
  const canShowSchematic = enableSchematic && activeSession != null && sessionHasFindParts

  // Reset the panel whenever the active session changes — a stored schematic
  // belongs to one session, never carry it (or an in-flight phase) across.
  useEffect(() => {
    setSchematicOpen(false)
    setSchematicPhase('idle')
    setSchematicError(null)
  }, [activeSession?.id])

  const handleGenerateSchematic = useCallback(async () => {
    if (!activeSession) return
    const sessionId = activeSession.id
    setSchematicPhase('loading')
    setSchematicError(null)
    try {
      const result = await generateSessionSchematic(sessionId)
      setActiveSession((prev) =>
        prev && prev.id === sessionId ? { ...prev, schematic: result } : prev,
      )
      setSchematicPhase('idle')
    } catch (err) {
      setSchematicError(err instanceof Error ? err.message : 'Schematic generation failed.')
      setSchematicPhase('error')
    }
  }, [activeSession])

  const handleOpenSchematic = useCallback(() => {
    setSchematicOpen(true)
    // First open with nothing cached yet → kick off generation immediately.
    if (activeSession && !activeSession.schematic && schematicPhase !== 'loading') {
      void handleGenerateSchematic()
    }
  }, [activeSession, schematicPhase, handleGenerateSchematic])

  /* ---------------------------- Render ---------------------------- */
  return (
    <div className="chat-shell">
      {/* Sidebar */}
      <aside className="chat-sidebar">
        <div className="chat-sidebar-head">
          <h2 className="chat-sidebar-title">
            {sidebarTitle ?? (kind === 'search' ? 'Component Searches' : 'Project Builds')}
          </h2>
          <button type="button" className="chat-new-btn" onClick={handleNewSession}>
            <PlusSVG />
            <span style={{ marginLeft: 4 }}>New</span>
          </button>
        </div>
        {loadingSessions && sessions.length === 0 ? (
          <div className="chat-sidebar-empty">Loading…</div>
        ) : sessions.length === 0 ? (
          <div className="chat-sidebar-empty">No conversations yet.</div>
        ) : (
          <ul className="chat-sidebar-list">
            {sessions.map((s) => (
              <SessionRow
                key={s.id}
                session={s}
                isActive={activeSession?.id === s.id}
                showKind={listAllKinds}
                onSelect={() => handleSelectSession(s)}
                onDelete={() => handleDeleteSession(s.id)}
                onRename={(newTitle) => handleRenameSession(s.id, newTitle)}
              />
            ))}
            {nextCursor ? (
              <button
                type="button"
                className="chat-load-more"
                onClick={() => loadSidebar(nextCursor)}
              >
                Load older
              </button>
            ) : null}
          </ul>
        )}
      </aside>

      {/* Main column */}
      <main className="chat-main">
        {error ? (
          <div className="chat-error-banner" role="alert">
            <span style={{ flex: 1 }}>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss"
              style={{
                background: 'transparent',
                border: 'none',
                color: 'inherit',
                cursor: 'pointer',
                fontSize: '1.1rem',
                lineHeight: 1,
                padding: '0 4px',
              }}
            >
              ×
            </button>
          </div>
        ) : null}

        {activeSession == null ? (
          <div className="chat-kickoff">
            {renderKickoff({
              onSend: sendMessage,
              sending,
            })}
          </div>
        ) : kickoffSummary ? (
          <div className="chat-kickoff-collapsed">
            <span className="chat-kickoff-collapsed-title">{kickoffSummary(activeSession)}</span>
            <div className="chat-kickoff-collapsed-actions">
              {canShowSchematic ? (
                <button type="button" className="chat-schematic-btn" onClick={handleOpenSchematic}>
                  <SchematicSVG />
                  {schematic ? 'View schematic' : 'Generate schematic'}
                </button>
              ) : null}
              <button
                type="button"
                className="chat-kickoff-collapsed-btn"
                onClick={handleNewSession}
              >
                + New
              </button>
            </div>
          </div>
        ) : null}

        {activeSession ? (
          <>
            <div className="chat-thread" ref={threadRef}>
              {loadingThread ? (
                <div style={{ color: 'var(--color-muted)', textAlign: 'center', padding: 24 }}>
                  Loading…
                </div>
              ) : (
                renderedMessages.map((m) => (
                  <MessageRow
                    key={m.id}
                    msg={m}
                    toolByCallId={persistedToolByCallId}
                    onSelectPart={setSelectedPart}
                    sessionId={activeSession.id}
                    onFindPartsPatched={handleFindPartsPatched}
                  />
                ))
              )}

              {/* Streaming-in-progress bubble */}
              {streamingText || streamingTools.length > 0 || sending ? (
                <div className="chat-msg chat-msg-assistant">
                  <div className="chat-bubble">
                    {streamingText ? (
                      <div
                        className="chat-bubble-text chat-bubble-streaming"
                        style={{ marginBottom: streamingTools.length > 0 ? 12 : 0 }}
                      >
                        {/* Markdown also runs on the in-flight stream so
                            the user sees bold / lists rendering as the
                            tokens arrive. The blinking cursor lives on
                            this wrapper via .chat-bubble-streaming::after. */}
                        <Markdown>{streamingText}</Markdown>
                      </div>
                    ) : null}
                    {streamingTools.map((t, i) => {
                      if (t.kind === 'call') {
                        return (
                          <div
                            key={`call-${i}`}
                            className="chat-tool-indicator"
                            style={{ marginBottom: 8 }}
                          >
                            {t.name === 'build_bom'
                              ? 'Generating BOM…'
                              : t.name === 'find_parts'
                                ? 'Sourcing parts…'
                                : t.name === 'finalize_build'
                                  ? 'Finalizing build…'
                                  : 'Searching components…'}
                          </div>
                        )
                      }
                      return (
                        <div key={`res-${i}`} style={{ marginBottom: 12 }}>
                          <ToolResultCards
                            name={t.name}
                            result={t.result}
                            onSelectPart={setSelectedPart}
                            sessionId={activeSession.id}
                            onFindPartsPatched={handleFindPartsPatched}
                          />
                        </div>
                      )
                    })}
                    {!streamingText && streamingTools.length === 0 ? (
                      <span className="chat-thinking" aria-label="Thinking">
                        <span className="chat-thinking-dot" />
                        <span className="chat-thinking-dot" />
                        <span className="chat-thinking-dot" />
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="chat-composer">
              <div className="chat-composer-row">
                <textarea
                  ref={composerRef}
                  className="chat-composer-input"
                  rows={1}
                  value={composerValue}
                  onChange={(e) => setComposerValue(e.target.value)}
                  onKeyDown={handleComposerKey}
                  placeholder={composerPlaceholder ?? 'Ask a follow-up…'}
                  disabled={sending}
                />
                <button
                  type="button"
                  className="chat-composer-send"
                  onClick={handleComposerSubmit}
                  disabled={sending || !composerValue.trim()}
                >
                  {sending ? 'Sending…' : 'Send'}
                </button>
              </div>
              <p className="chat-composer-hint">⏎ to send · Shift+⏎ for newline</p>
            </div>
          </>
        ) : null}
      </main>

      <ComponentDetailModal part={selectedPart} onClose={() => setSelectedPart(null)} />

      {enableSchematic ? (
        <SchematicPanel
          open={schematicOpen}
          onClose={() => setSchematicOpen(false)}
          schematic={schematic}
          phase={schematicPhase}
          error={schematicError}
          onRegenerate={handleGenerateSchematic}
        />
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------------ */
/* Single message row                                                        */
/* ------------------------------------------------------------------------ */
function MessageRow({
  msg,
  toolByCallId,
  onSelectPart,
  sessionId,
  onFindPartsPatched,
}: {
  msg: ChatMessage
  toolByCallId: Map<string, { name: string; result: unknown }>
  onSelectPart: (part: PartDetail) => void
  sessionId?: number | null
  onFindPartsPatched?: (next: {
    build: Array<Record<string, unknown>>
    compatibility: FindPartsCompatibility | null
  }) => void
}) {
  // Render any tool results that this assistant message triggered, inline.
  const triggeredCalls: Array<{ name: string; result: unknown }> = []
  if (msg.role === 'assistant' && msg.payload && typeof msg.payload === 'object') {
    const p = msg.payload as Record<string, unknown>
    const calls = Array.isArray(p.tool_calls) ? p.tool_calls : []
    for (const tc of calls) {
      const tcAny = tc as Record<string, unknown>
      const id = tcAny.id as string | undefined
      if (id && toolByCallId.has(id)) {
        triggeredCalls.push(toolByCallId.get(id)!)
      }
    }
  }

  const hasContent = !!msg.content
  const hasCards = triggeredCalls.length > 0
  const isAssistant = msg.role !== 'user'
  return (
    <div className={`chat-msg chat-msg-${msg.role === 'user' ? 'user' : 'assistant'}`}>
      <div className="chat-bubble">
        {hasContent ? (
          <div className="chat-bubble-text">
            {/* Assistant messages may contain markdown (bold / lists /
                code) — render through our tiny parser. User messages
                are rendered verbatim so a literal "**" the user typed
                doesn't get reinterpreted. */}
            {isAssistant ? <Markdown>{msg.content}</Markdown> : msg.content}
          </div>
        ) : null}
        {!hasContent && !hasCards ? '…' : null}
        {triggeredCalls.map((tc, i) => (
          <div key={i} style={{ marginTop: hasContent || i > 0 ? 12 : 0 }}>
            <ToolResultCards
              name={tc.name}
              result={tc.result}
              onSelectPart={onSelectPart}
              sessionId={sessionId}
              onFindPartsPatched={onFindPartsPatched}
            />
          </div>
        ))}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------------ */
/* Session row — sidebar item with inline rename                             */
/* ------------------------------------------------------------------------ */
function SessionRow({
  session,
  isActive,
  showKind,
  onSelect,
  onDelete,
  onRename,
}: {
  session: ChatSessionSummary
  isActive: boolean
  /** Render a small Search/Build pill next to the meta — used when the
   *  sidebar is mixed-kind (e.g. /my-projects with listAllKinds). */
  showKind: boolean
  onSelect: () => void
  onDelete: () => void
  onRename: (title: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(session.title)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!editing) return
    setDraft(session.title)
    const t = window.setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }, 0)
    return () => window.clearTimeout(t)
  }, [editing, session.title])

  const commit = () => {
    const trimmed = draft.trim()
    if (trimmed && trimmed !== session.title) {
      onRename(trimmed)
    }
    setEditing(false)
  }

  const cancel = () => {
    setDraft(session.title)
    setEditing(false)
  }

  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        className={`chat-session-row${isActive ? ' is-active' : ''}`}
        onClick={editing ? undefined : onSelect}
        onKeyDown={(e) => {
          if (editing) return
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onSelect()
          }
        }}
      >
        {editing ? (
          <input
            ref={inputRef}
            className="chat-session-rename-input"
            value={draft}
            maxLength={200}
            onChange={(e) => setDraft(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                commit()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                cancel()
              }
            }}
            onBlur={commit}
          />
        ) : (
          <div
            className="chat-session-row-title"
            title={session.title}
            onDoubleClick={(e) => {
              e.stopPropagation()
              setEditing(true)
            }}
          >
            {session.title}
          </div>
        )}
        <div className="chat-session-row-meta">
          <span>{session.message_count} msg</span>
          <span>{formatRelative(session.updated_at)}</span>
          {showKind ? (
            <span className={`chat-session-row-kind chat-session-row-kind--${session.kind}`}>
              {session.kind === 'search' ? 'Search' : 'Build'}
            </span>
          ) : null}
        </div>
        <div className="chat-session-row-actions">
          <button
            type="button"
            className="chat-session-row-action"
            onClick={(e) => {
              e.stopPropagation()
              setEditing(true)
            }}
            aria-label="Rename conversation"
            title="Rename"
          >
            <PencilSVG />
          </button>
          <button
            type="button"
            className="chat-session-row-action chat-session-row-action--delete"
            onClick={(e) => {
              e.stopPropagation()
              onDelete()
            }}
            aria-label="Delete conversation"
            title="Delete"
          >
            <TrashSVG />
          </button>
        </div>
      </div>
    </li>
  )
}
