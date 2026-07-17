import { FormEvent, ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  dismissStream,
  getStreamByKey,
  getStreamBySession,
  startStream,
  subscribe as subscribeStreams,
  type ActiveStream,
} from '../lib/chatStreamStore'
import {
  clearFindParts,
  getFindPartsRun,
  hydrateFindParts,
  patchFindPartsAfterSwap,
  startFindParts,
  subscribe as subscribeFindParts,
  type CompatibilityIssue,
  type CompatibilityReport,
  type ComponentBuild,
  type ComponentItem,
  type PartOption,
} from '../lib/findPartsStore'
import { swapFindPartsSelection } from '../lib/chat'
import { safeUrl } from '../lib/safeUrl'
import ComponentDetailModal, { type PartDetail } from '../components/parts/ComponentDetailModal'
import { type BomAgentCompletePayload, type BomAgentSlot } from '../lib/bomAgentV2Client'
import {
  clearV2,
  getV2Run,
  startV2Run,
  subscribe as subscribeV2,
  swapV2Selection,
  type V2LogEntry,
} from '../lib/bomAgentV2Store'
import { useCart } from '../cart/CartContext'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import { callSchematic, type SchematicResult } from '../lib/schematic'
import {
  bomItemsFromBuild,
  createBuild,
  downloadBuildCsv,
  getBuild,
  updateBuild,
  type BomItem,
} from '../lib/builds'
import { sessionUrlToken } from '../lib/chat'
import SchematicViewer from './SchematicViewer'
import SchematicSymbols from './SchematicSymbols'
import './builder.css'
import './schematic.css'

/* When the env flag is on, "Generate parts list" runs the streaming agent
 * end-to-end (plan → source → validate → resolve) and skips the legacy
 * two-step flow entirely. The legacy flow stays in place as the fallback so
 * we can A/B between them. */
const USE_BOM_AGENT_V2 =
  String(import.meta.env.VITE_USE_BOM_AGENT_V2 ?? '').toLowerCase() === 'true'

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */
type Urgency = 'urgent' | 'standard' | 'flexible'
type Skill = 'beginner' | 'hobbyist' | 'engineer' | ''

/** Project-idea handoff state. */
export interface BuilderPrefill {
  description?: string
  skill?: Exclude<Skill, ''>
  platform?: string
  voltage?: string
  autoSubmit?: boolean
}

/* -------------------------------------------------------------------------- */
/* Form constants & icons                                                      */
/* -------------------------------------------------------------------------- */
const stroke = {
  fill: 'none' as const,
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
}

const ArduinoIcon = () => (
  <svg viewBox="0 0 32 32" {...stroke} aria-hidden="true">
    <circle cx="16" cy="16" r="13" />
    <path d="M5 16h6m10 0h6m-3-3v6" />
    <path d="M9 14a2.5 2.5 0 010 4M11 14a2.5 2.5 0 010 4" />
  </svg>
)
const RPiIcon = () => (
  <svg viewBox="0 0 32 32" {...stroke} aria-hidden="true">
    <rect x="6" y="9" width="20" height="14" rx="2" />
    <rect x="11" y="13" width="6" height="6" />
    <path d="M9 9V6m6 3V6m6 3V6m-12 17v3m6-3v3m6-3v3" />
  </svg>
)
const ESP32Icon = () => (
  <svg viewBox="0 0 32 32" {...stroke} aria-hidden="true">
    <rect x="7" y="11" width="18" height="13" rx="1.5" />
    <path d="M16 11V5m-3 6V5m6 6V5" />
    <path d="M12 17l4-3 4 3-4 3z" />
  </svg>
)
const STM32Icon = () => (
  <svg viewBox="0 0 32 32" {...stroke} aria-hidden="true">
    <rect x="9" y="9" width="14" height="14" rx="1" />
    <path d="M9 13H5m4 3H5m4 3H5m18-6h4m-4 3h4m-4 3h4M13 9V5m3 4V5m3 4V5m-6 22v-4m3 4v-4m3 4v-4" />
  </svg>
)
const PCBIcon = () => (
  <svg viewBox="0 0 32 32" {...stroke} aria-hidden="true">
    <rect x="4" y="6" width="24" height="20" rx="1.5" />
    <circle cx="9" cy="11" r="1.2" fill="currentColor" />
    <circle cx="23" cy="11" r="1.2" fill="currentColor" />
    <circle cx="9" cy="21" r="1.2" fill="currentColor" />
    <circle cx="23" cy="21" r="1.2" fill="currentColor" />
    <path d="M9 11h7v10h7M16 11v10" />
  </svg>
)
const UnsureIcon = () => (
  <svg viewBox="0 0 32 32" {...stroke} aria-hidden="true">
    <circle cx="16" cy="16" r="11" />
    <path d="M12.5 13.5a3.5 3.5 0 117 0c0 2-3.5 2.5-3.5 5" />
    <circle cx="16" cy="22.5" r="0.6" fill="currentColor" />
  </svg>
)
const BatteryIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <rect x="3" y="8" width="16" height="8" rx="1" />
    <path d="M19 11v2h2v-2z" fill="currentColor" />
    <path d="M7 12h2m2 0h2" />
  </svg>
)
const USBIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M12 2v15M8 6l4-4 4 4M9 14h6v6H9z" />
  </svg>
)
const WallIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M9 4v4M15 4v4" />
    <rect x="6" y="8" width="12" height="8" rx="1.5" />
    <path d="M12 16v5" />
  </svg>
)
const UnsureSmIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M9.5 9.5a2.5 2.5 0 015 0c0 1.5-2.5 1.8-2.5 3.5" />
    <circle cx="12" cy="17" r="0.5" fill="currentColor" />
  </svg>
)

interface PickOption {
  id: string
  label: string
  icon: ReactNode
}

const PLATFORMS: PickOption[] = [
  { id: 'Arduino', label: 'Arduino', icon: <ArduinoIcon /> },
  { id: 'Raspberry Pi', label: 'Raspberry Pi', icon: <RPiIcon /> },
  { id: 'ESP32', label: 'ESP32', icon: <ESP32Icon /> },
  { id: 'STM32', label: 'STM32', icon: <STM32Icon /> },
  { id: 'Custom PCB', label: 'Custom PCB', icon: <PCBIcon /> },
  { id: '', label: 'Not sure yet', icon: <UnsureIcon /> },
]

const POWERS: PickOption[] = [
  { id: 'Battery', label: 'Battery', icon: <BatteryIcon /> },
  { id: 'USB', label: 'USB', icon: <USBIcon /> },
  { id: 'Wall adapter', label: 'Wall adapter', icon: <WallIcon /> },
  { id: '', label: 'Not sure', icon: <UnsureSmIcon /> },
]

interface SkillOption {
  id: Exclude<Skill, ''>
  icon: ReactNode
  name: string
  desc: string
}
const LedIcon = () => (
  <svg viewBox="0 0 32 32" {...stroke} aria-hidden="true">
    <path d="M16 4v6m0 12v6" />
    <path d="M11 10h10l-5 12z" />
    <path d="M11 22h10" />
    <path d="m22 6 3-3m-1 7 4-2" />
  </svg>
)
const SolderIcon = () => (
  <svg viewBox="0 0 32 32" {...stroke} aria-hidden="true">
    <path d="M5 27 15 17" />
    <path d="m14 10 8 8-4 2-6-6z" />
    <path d="m22 4 6 6-4 2-4-4z" />
    <circle cx="6" cy="26" r="1" fill="currentColor" stroke="none" />
  </svg>
)
const ChipIcon = () => (
  <svg viewBox="0 0 32 32" {...stroke} aria-hidden="true">
    <rect x="9" y="9" width="14" height="14" rx="1.5" />
    <circle cx="13" cy="13" r="1" fill="currentColor" stroke="none" />
    <path d="M12 9V5m8 4V5M12 27v-4m8 4v-4M9 12H5m4 8H5m22-8h-4m4 8h-4" />
  </svg>
)

/** Silkscreen reference designators (R1, C2, U3…) derived from component
 *  types, numbered per prefix in list order. Purely presentational. */
function refDesPrefix(type?: string | null): string {
  const t = (type ?? '').toLowerCase()
  if (/resistor|potentiometer|thermistor/.test(t)) return 'R'
  if (/capacitor/.test(t)) return 'C'
  if (/inductor|ferrite|choke/.test(t)) return 'L'
  if (/\bled\b|diode|rectifier/.test(t)) return 'D'
  if (/transistor|mosfet|\bfet\b|\bbjt\b/.test(t)) return 'Q'
  if (/crystal|oscillator|resonator/.test(t)) return 'Y'
  if (/connector|header|jack|socket|terminal|\busb\b/.test(t)) return 'J'
  if (/switch|button/.test(t)) return 'S'
  if (/battery|cell/.test(t)) return 'BT'
  if (/motor|servo|pump|fan/.test(t)) return 'M'
  if (/fuse/.test(t)) return 'F'
  if (/relay/.test(t)) return 'K'
  if (/antenna/.test(t)) return 'ANT'
  return 'U'
}

function assignRefDes(types: (string | null | undefined)[]): string[] {
  const counts: Record<string, number> = {}
  return types.map((t) => {
    const p = refDesPrefix(t)
    counts[p] = (counts[p] ?? 0) + 1
    return `${p}${counts[p]}`
  })
}

const SKILLS: SkillOption[] = [
  {
    id: 'beginner',
    icon: <LedIcon />,
    name: 'Beginner',
    desc: "New to electronics. We'll include basic tools.",
  },
  {
    id: 'hobbyist',
    icon: <SolderIcon />,
    name: 'Hobbyist',
    desc: "You have a breadboard. We'll skip the basics.",
  },
  {
    id: 'engineer',
    icon: <ChipIcon />,
    name: 'Engineer',
    desc: 'Full bench setup. Project-specific parts only.',
  },
]

const HOBBYIST_SPECIAL = [
  'Low power / deep sleep',
  'Waterproof / IP-rated',
  'High reliability / redundancy',
  'Through-hole preferred',
]
const ENGINEER_SPECIAL = ['RoHS compliant', 'Industrial temperature range']

const SKILL_ASSUMPTIONS: Record<Exclude<Skill, ''>, string> = {
  beginner:
    'I am new to electronics — please include basic tools (breadboard, jumper wires, USB cable).',
  hobbyist:
    'I have a breadboard and basic tools — skip the obvious basics; include project-specific parts.',
  engineer: 'Experienced engineer with full bench setup — project-specific parts only.',
}

/* -------------------------------------------------------------------------- */
/* Compose what the user sees in the chat (their description + readable
/* constraints) and the structured args we hand to the build_bom tool.        */
/* -------------------------------------------------------------------------- */
interface BuildArgs {
  skill: Exclude<Skill, ''>
  description: string
  platform?: string
  voltage?: string
  budget?: string
  urgency: Urgency
  formFactor?: string
  special: string[]
  bulkPurchase: boolean
}

interface ComposedBuild {
  /** What the user sees as their first message in the chat. */
  displayText: string
  /** Structured args the backend hands to chat_tools.build_bom. */
  bomPayload: Record<string, unknown>
}

function composeBuildMessage(args: BuildArgs): ComposedBuild {
  const lines: string[] = []
  lines.push(args.description.trim())

  const meta: string[] = []
  if (args.platform) meta.push(`Platform: ${args.platform}`)
  if (args.voltage) meta.push(`Power: ${args.voltage}`)
  if (args.budget?.trim()) meta.push(`Budget: ${args.budget.trim()}`)
  if (args.urgency !== 'standard') meta.push(`Urgency: ${args.urgency}`)
  if (args.formFactor?.trim()) meta.push(`Form factor: ${args.formFactor.trim()}`)
  if (args.special.length) meta.push(`Special: ${args.special.join(', ')}`)
  if (args.bulkPurchase) meta.push('Buying in bulk')
  meta.push(`Skill level: ${args.skill}`)
  if (meta.length) {
    lines.push('')
    lines.push(meta.join(' · '))
  }
  const displayText = lines.join('\n')

  // The backend's build_bom tool combines the description with the skill
  // assumption so the BOM accounts for it (e.g. include basic tools for a
  // beginner). Keep the user-facing display free of LLM scaffolding.
  const bomDescription = [SKILL_ASSUMPTIONS[args.skill], '', args.description.trim()].join('\n')

  const special = args.special.slice()
  if (args.bulkPurchase) special.push('Buying in bulk')

  const bomPayload: Record<string, unknown> = {
    description: bomDescription,
    urgency: args.urgency,
  }
  if (args.platform) bomPayload.platform = args.platform
  if (args.voltage) bomPayload.voltage = args.voltage
  if (args.budget?.trim()) bomPayload.budget = args.budget.trim()
  if (args.formFactor?.trim()) {
    bomPayload.description = `${bomDescription}\n\nForm factor: ${args.formFactor.trim()}`
  }
  if (special.length) bomPayload.special_requirements = special

  return { displayText, bomPayload }
}

/* -------------------------------------------------------------------------- */
/* Page                                                                        */
/* -------------------------------------------------------------------------- */
interface BomComponent {
  type?: string | null
  specs?: Record<string, unknown>
  quantity?: number
  role?: string | null
  /** Why this part is needed for this specific project. */
  reasoning?: string | null
  required?: boolean
}

// PartOption + ComponentBuild now live in findPartsStore.ts so the in-flight
// fetch can survive a Builder unmount.

type RunPhase = 'idle' | 'streaming' | 'done' | 'error'

/* -------------------------------------------------------------------------- */
/* Cross-tab persistence — survive navigating away and back without losing    */
/* the BOM or supplier results.                                                */
/* -------------------------------------------------------------------------- */
const BUILDER_STATE_KEY = 'cirqet_builder_state'
const BUILDER_STATE_TTL_MS = 60 * 60 * 1000 // 1 hour

interface BuilderCache {
  sessionId: number | null
  /** When non-null, a build is in-flight in chatStreamStore. Used to
   *  re-attach to the live stream after a tab switch. */
  pendingStreamKey: number | null
  bom: BomComponent[] | null
  partsBuild: ComponentBuild[] | null
  partsErrors: string[]
  compatibility: CompatibilityReport | null
  description?: string
  timestamp: number
}

function readBuilderCache(): BuilderCache | null {
  try {
    const raw = sessionStorage.getItem(BUILDER_STATE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as BuilderCache
    if (Date.now() - parsed.timestamp > BUILDER_STATE_TTL_MS) return null
    return parsed
  } catch {
    return null
  }
}

function clearBuilderCache(): void {
  try {
    sessionStorage.removeItem(BUILDER_STATE_KEY)
  } catch {
    /* ignore */
  }
}

/** Reconstruct a Builder slot from a saved BOM line item. Saved builds are a
 *  normalized snapshot (no alternatives), so the loaded slot has the stored
 *  part as its `selected` and an empty alternatives list — enough to re-render
 *  the parts list, re-export CSV, and re-generate a schematic. */
function slotFromBomItem(item: BomItem): ComponentBuild {
  const selected: PartOption = {
    provider: item.supplier ?? '',
    title: item.mpn ?? item.component_type ?? 'Part',
    manufacturer: item.manufacturer ?? null,
    manufacturer_part_number: item.mpn ?? null,
    supplier_part_number: null,
    unit_price: item.unit_price ?? null,
    min_order_qty: null,
    price_currency: item.currency ?? null,
    in_stock_quantity: null,
    product_url: item.product_url ?? null,
    image_url: null,
    datasheet_url: item.datasheet_url ?? null,
  }
  return {
    component_type: item.component_type ?? item.mpn ?? 'Part',
    specs: {},
    required: true,
    role: item.role ?? null,
    quantity: item.quantity ?? 1,
    selected,
    alternatives: [],
    selection_reason: null,
  }
}

export default function Builder() {
  useDocumentMeta('Project Builder')

  const navigate = useNavigate()
  const location = useLocation()

  // Form state
  const [skill, setSkill] = useState<Skill>('')
  const [description, setDescription] = useState('')
  const [platform, setPlatform] = useState('')
  const [voltage, setVoltage] = useState('')
  const [budget, setBudget] = useState('')
  const [urgency, setUrgency] = useState<Urgency>('standard')
  const [formFactor, setFormFactor] = useState('')
  const [special, setSpecial] = useState<Set<string>>(new Set())
  const [bulkPurchase, setBulkPurchase] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  // Run state — `phase`, `sessionId`, `bom` survive remounts via sessionStorage.
  // While a build is in-flight, streaming text / tools come from chatStreamStore
  // so navigating away and back keeps the request alive.
  const [phase, setPhase] = useState<RunPhase>('idle')
  const [sessionId, setSessionId] = useState<number | null>(null)
  const [bom, setBom] = useState<BomComponent[] | null>(null)
  const [runError, setRunError] = useState<string | null>(null)
  const [pendingStreamKey, setPendingStreamKey] = useState<number | null>(null)
  const resultRef = useRef<HTMLDivElement | null>(null)

  // Subscribe to the in-flight build stream (if any). Look up by sessionId
  // first (stable, survives the temp-key window) and fall back to the temp
  // key for the brief moment before session_created arrives.
  const buildStream: ActiveStream | null = useSyncExternalStore(
    subscribeStreams,
    () => {
      if (sessionId != null) {
        const s = getStreamBySession(sessionId)
        if (s) return s
      }
      if (pendingStreamKey != null) return getStreamByKey(pendingStreamKey)
      return null
    },
    () => null,
  )

  const streamingText = buildStream?.streamingText ?? ''

  // BOM editing
  const [newComponentInput, setNewComponentInput] = useState('')

  // Find-parts run lives in a module-level store so that navigating away
  // mid-request doesn't drop the work — the fetch keeps running and the
  // result is waiting when the user comes back.
  const findPartsRun = useSyncExternalStore(subscribeFindParts, getFindPartsRun, getFindPartsRun)
  const findingParts = findPartsRun?.status === 'pending'
  const partsBuild = findPartsRun?.build ?? null
  const partsErrors = findPartsRun?.errors ?? []
  const findError = findPartsRun?.error ?? null
  const compatibility = findPartsRun?.compatibility ?? null

  // Schematic generation state
  type SchematicPhase = 'idle' | 'loading' | 'done' | 'error'
  const [schematicPhase, setSchematicPhase] = useState<SchematicPhase>('idle')
  const [schematic, setSchematic] = useState<SchematicResult | null>(null)
  const [schematicError, setSchematicError] = useState<string | null>(null)
  const [schematicView, setSchematicView] = useState<'block' | 'schematic'>('block')

  // Server-side saved build. Once saved we keep the id so re-saving updates the
  // same row and CSV export has something to point at.
  const [savedBuildId, setSavedBuildId] = useState<number | null>(null)
  type SaveState = 'idle' | 'saving' | 'saved' | 'error'
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [saveError, setSaveError] = useState<string | null>(null)
  /** Forget the persisted snapshot — called when a fresh run starts so the
   *  next save creates a new build instead of patching the previous one. */
  const clearSavedSnapshot = () => {
    setSavedBuildId(null)
    setSaveState('idle')
    setSaveError(null)
  }
  // Guard so opening the same ?build= ref doesn't re-hydrate on every render.
  const loadedBuildRef = useRef<string | null>(null)

  // Load a saved build when arrived at via /build?build=<id> (the "Open"
  // action on the Saved Builds page). Hydrates the find-parts store so the
  // parts list, CSV export, and schematic generation all work on the reload.
  useEffect(() => {
    const raw = new URLSearchParams(location.search).get('build')
    if (!raw) return
    // ?build= carries the build's server-issued public_id (legacy numeric
    // ids still resolve) — the backend accepts either, so pass it through.
    if (loadedBuildRef.current === raw) return
    loadedBuildRef.current = raw
    let cancelled = false
    void (async () => {
      try {
        const b = await getBuild(raw)
        if (cancelled) return
        hydrateFindParts((b.bom_items || []).map(slotFromBomItem), [], null)
        setSavedBuildId(b.id)
        setDescription((prev) => prev || b.name)
        setSaveState('saved')
      } catch {
        // Leave the Builder as-is if the build can't be loaded (deleted, not
        // owned, etc.) — the user still has an empty form to work from.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [location.search])

  const [addedPartKeys, setAddedPartKeys] = useState<Set<string>>(new Set())
  const [swappingSlot, setSwappingSlot] = useState<number | null>(null)
  const [swapError, setSwapError] = useState<string | null>(null)
  const [revealAlts, setRevealAlts] = useState<Set<number>>(new Set())
  const partsRef = useRef<HTMLDivElement | null>(null)
  const { addItem } = useCart()

  /* ------------------------------ BOM agent v2 ------------------------- */
  // The v2 run lives in a module-level store (bomAgentV2Store) so the
  // in-flight SSE fetch survives navigating away and back. Builder is just
  // a view over the store's snapshot.
  const v2Run = useSyncExternalStore(subscribeV2, getV2Run, getV2Run)
  const v2Phase: 'idle' | 'streaming' | 'done' | 'error' = v2Run?.status ?? 'idle'
  const v2Log: V2LogEntry[] = v2Run?.log ?? []
  const v2Result: BomAgentCompletePayload | null = v2Run?.result ?? null
  const v2Error: string | null = v2Run?.error ?? null

  // ---- Cross-tab persistence ----
  // Restore in-flight build state on first mount so navigating to another
  // tab and back doesn't drop the BOM, supplier results, or an in-flight
  // BOM stream.
  const restoredRef = useRef(false)
  useEffect(() => {
    if (restoredRef.current) return
    restoredRef.current = true
    const cached = readBuilderCache()
    if (!cached) return
    if (cached.bom && cached.bom.length > 0) {
      setBom(cached.bom)
      setSessionId(cached.sessionId)
      setPhase('done')
    }
    if (cached.description) {
      setDescription(cached.description)
    }
    if (cached.partsBuild && cached.partsBuild.length > 0) {
      // Push the previous run into the store unless a fresh run is already
      // pending — store wins over a stale cache.
      hydrateFindParts(cached.partsBuild, cached.partsErrors, cached.compatibility ?? null)
    }
    if (cached.pendingStreamKey != null) {
      // Re-attach to a stream that's still running in chatStreamStore.
      const stream =
        getStreamByKey(cached.pendingStreamKey) ??
        (cached.sessionId != null ? getStreamBySession(cached.sessionId) : null)
      if (stream && stream.status === 'pending') {
        setPendingStreamKey(stream.key)
        if (stream.sessionId != null) setSessionId(stream.sessionId)
        setPhase('streaming')
      }
    }
  }, [])

  // Save whenever any persisted bit changes.
  useEffect(() => {
    if (bom == null && partsBuild == null && pendingStreamKey == null) return
    try {
      sessionStorage.setItem(
        BUILDER_STATE_KEY,
        JSON.stringify({
          sessionId,
          pendingStreamKey,
          bom,
          partsBuild,
          partsErrors,
          compatibility,
          description,
          timestamp: Date.now(),
        }),
      )
    } catch {
      /* quota / private mode */
    }
  }, [sessionId, pendingStreamKey, bom, partsBuild, partsErrors, compatibility, description])

  const showHobbyistFields = skill === 'hobbyist' || skill === 'engineer'
  const showEngineerFields = skill === 'engineer'

  const toggleSpecial = (value: string) => {
    setSpecial((prev) => {
      const next = new Set(prev)
      if (next.has(value)) next.delete(value)
      else next.add(value)
      return next
    })
  }

  /* ------------------------------ Submit ------------------------------- */
  const runBuild = (composed: ComposedBuild) => {
    setPhase('streaming')
    setSessionId(null)
    setBom(null)
    setRunError(null)

    const key = startStream({
      kind: 'build',
      message: composed.displayText,
      build_payload: composed.bomPayload,
    })
    setPendingStreamKey(key)
  }

  /* -------- React to stream events: extract BOM, finalize phase -------- */
  useEffect(() => {
    if (!buildStream) return

    // Capture sessionId as soon as session_created assigns one.
    if (buildStream.sessionId != null && sessionId !== buildStream.sessionId) {
      setSessionId(buildStream.sessionId)
    }

    // Pull the BOM out of the build_bom tool result the moment it arrives —
    // we don't have to wait for `persisted`. Only set once.
    if (bom == null) {
      const bomResult = buildStream.streamingTools.find(
        (t) => t.kind === 'result' && t.name === 'build_bom',
      )
      if (bomResult && bomResult.result && typeof bomResult.result === 'object') {
        const r = bomResult.result as { components?: BomComponent[] }
        if (Array.isArray(r.components)) {
          setBom(r.components)
          setPhase('done')
        }
      }
    }

    if (buildStream.status === 'error') {
      setRunError(buildStream.error ?? 'Build failed.')
      setPhase('error')
      dismissStream(buildStream.key)
      setPendingStreamKey(null)
    } else if (buildStream.status === 'done') {
      setPhase('done')
      // Don't dismiss here — the user may click "Continue chatting" and we
      // want the Chat page to consume the same stream entry (its
      // `persisted` event carries the full assistant turn). Just stop
      // tracking the key locally so this Builder doesn't keep re-syncing.
      setPendingStreamKey(null)
    }
  }, [buildStream, bom, sessionId])

  /* The v2 stream runs entirely inside bomAgentV2Store — Builder only kicks
   * it off and reads the snapshot. The fetch survives unmount, so tab nav
   * doesn't drop the run. */
  const runBuildV2 = (composed: ComposedBuild) => {
    // A new run is a new build — don't let "Save build" PATCH the
    // previous run's snapshot.
    clearSavedSnapshot()
    startV2Run({
      description: composed.displayText,
      constraints: composed.bomPayload as Record<string, unknown>,
    })
  }

  const resetV2 = () => {
    clearV2()
    setAddedPartKeys(new Set())
    clearSavedSnapshot()
  }

  const submitForm = async () => {
    setFormError(null)
    if (!skill) {
      setFormError('Pick your skill level so we can tailor the parts list.')
      return
    }
    if (description.trim().length < 20) {
      setFormError('Describe your project in at least 20 characters.')
      return
    }
    const composed = composeBuildMessage({
      skill: skill as Exclude<Skill, ''>,
      description,
      platform,
      voltage,
      budget,
      urgency,
      formFactor,
      special: Array.from(special),
      bulkPurchase,
    })
    if (USE_BOM_AGENT_V2) {
      await runBuildV2(composed)
    } else {
      runBuild(composed)
    }
  }

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    await submitForm()
  }

  const resetRun = () => {
    // Find the live stream entry by either tracker — the user may click
    // "Build another" after the stream finished (pendingStreamKey already
    // cleared), in which case the entry is still findable by sessionId.
    let stream: ActiveStream | null = null
    if (pendingStreamKey != null) stream = getStreamByKey(pendingStreamKey)
    if (!stream && sessionId != null) stream = getStreamBySession(sessionId)
    if (stream) {
      if (stream.status === 'pending') stream.abortController.abort()
      dismissStream(stream.key)
    }
    setPendingStreamKey(null)
    setPhase('idle')
    setSessionId(null)
    setBom(null)
    setRunError(null)
    clearFindParts() // resets the store + aborts any in-flight fetch
    setAddedPartKeys(new Set())
    setRevealAlts(new Set())
    setSchematicPhase('idle')
    setSchematic(null)
    setSchematicError(null)
    clearSavedSnapshot()
    clearBuilderCache()
  }

  /** Jump into the session's chat. The URL carries the session's opaque
   *  public_id (fetched on demand; falls back to the numeric id, which the
   *  reader also accepts). */
  const goToSessionChat = (id: number) => {
    void sessionUrlToken(id).then((t) => navigate(`/my-projects?session=${encodeURIComponent(t)}`))
  }

  const continueChatting = () => {
    if (sessionId == null) return
    goToSessionChat(sessionId)
  }

  /* ------------------------------ BOM editing -------------------------- */
  const updateBomQty = (idx: number, qty: number) => {
    setBom((prev) =>
      prev
        ? prev.map((c, i) =>
            i === idx ? { ...c, quantity: Math.max(1, Math.floor(qty || 1)) } : c,
          )
        : prev,
    )
  }
  const removeBomItem = (idx: number) => {
    setBom((prev) => (prev ? prev.filter((_, i) => i !== idx) : prev))
  }
  const addBomItem = () => {
    const text = newComponentInput.trim()
    if (!text) return
    setBom((prev) => [...(prev ?? []), { type: text, quantity: 1, required: true }])
    setNewComponentInput('')
  }

  /* ------------------------------ Find parts --------------------------- */
  const handleFindParts = () => {
    if (!bom || bom.length === 0) return
    const components: ComponentItem[] = bom.map((c) => ({
      type: c.type ?? '',
      specs: c.specs ?? {},
      required: c.required ?? true,
      quantity: c.quantity ?? 1,
      role: c.role ?? null,
    }))
    startFindParts({
      components,
      urgency,
      bulkPurchase,
      sessionId,
    })
  }

  const handleGenerateSchematic = async () => {
    if (!partsBuild || partsBuild.length === 0) return
    setSchematicPhase('loading')
    setSchematicError(null)
    setSchematic(null)
    const bomItems = partsBuild.map((slot, i) => ({
      id: String(i),
      mpn:
        slot.selected?.manufacturer_part_number ||
        slot.selected?.supplier_part_number ||
        slot.component_type,
      manufacturer: slot.selected?.manufacturer || '',
      role: slot.role || slot.component_type || '',
      category: slot.component_type || '',
    }))
    try {
      const result = await callSchematic(description || 'Custom electronics project', bomItems)
      setSchematic(result)
      setSchematicPhase('done')
    } catch (err) {
      setSchematicError(err instanceof Error ? err.message : 'Schematic generation failed.')
      setSchematicPhase('error')
    }
  }

  /** Derive a human name for the saved build from the project description. */
  const buildName = (): string => {
    const d = description.trim().replace(/\s+/g, ' ')
    return d ? d.slice(0, 80) : 'Untitled build'
  }

  /** Create (or update, if already saved) the server-side snapshot.
   *  Shared by both sourcing flows; only the BOM source and originating
   *  chat session differ. Returns the build id. */
  const persistSnapshot = async (
    bom_items: BomItem[],
    source_session_id: number | null,
  ): Promise<number> => {
    const schematicPayload = (schematic as unknown as Record<string, unknown>) ?? null
    if (savedBuildId != null) {
      await updateBuild(savedBuildId, {
        name: buildName(),
        bom_items,
        schematic: schematicPayload,
      })
      return savedBuildId
    }
    const created = await createBuild({
      name: buildName(),
      bom_items,
      schematic: schematicPayload,
      source_session_id,
    })
    setSavedBuildId(created.id)
    return created.id
  }

  /** Snapshot whichever sourcing run is active (v1 find-parts or v2 agent). */
  const ensureSaved = async (): Promise<number> => {
    if (USE_BOM_AGENT_V2) {
      if (!v2Result || v2Result.bom.length === 0) {
        throw new Error('Generate a parts list before saving a build.')
      }
      return persistSnapshot(bomItemsFromBuild(v2Result.bom), v2Result.session_id ?? null)
    }
    if (!partsBuild || partsBuild.length === 0) {
      throw new Error('Find parts before saving a build.')
    }
    return persistSnapshot(bomItemsFromBuild(partsBuild), sessionId)
  }

  const handleSaveBuild = async () => {
    setSaveState('saving')
    setSaveError(null)
    try {
      await ensureSaved()
      setSaveState('saved')
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save build.')
      setSaveState('error')
    }
  }

  const handleDownloadCsv = async () => {
    setSaveError(null)
    try {
      // CSV renders from the server-side snapshot, so persist first.
      const id = await ensureSaved()
      setSavedBuildId(id)
      setSaveState('saved')
      await downloadBuildCsv(id, buildName())
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not export CSV.')
      setSaveState('error')
    }
  }

  /** Swap a slot's selected pick with one of its alternatives. Hits the
   *  same backend endpoint the chat view uses; the in-place patch keeps the
   *  Builder's part list and the chat session aligned. */
  const handleSwapSlot = async (componentIndex: number, alternativeIndex: number) => {
    if (sessionId == null) {
      setSwapError('Saving was interrupted. Restart the build to swap parts.')
      return
    }
    setSwapError(null)
    setSwappingSlot(componentIndex)
    try {
      const res = await swapFindPartsSelection(sessionId, componentIndex, alternativeIndex)
      patchFindPartsAfterSwap(
        res.build as unknown as ComponentBuild[],
        (res.compatibility as CompatibilityReport | null) ?? null,
      )
    } catch (err) {
      setSwapError(err instanceof Error ? err.message : 'Swap failed.')
    } finally {
      setSwappingSlot(null)
    }
  }

  // When the find-parts run finishes, scroll the result section into view.
  const lastSeenStatusRef = useRef<string | null>(null)
  useEffect(() => {
    const status = findPartsRun?.status ?? null
    if (status === 'done' && lastSeenStatusRef.current !== 'done') {
      window.setTimeout(() => {
        partsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 60)
    }
    lastSeenStatusRef.current = status
  }, [findPartsRun?.status])

  /* ------------------------------ Cart integration --------------------- */
  const partKey = (p: PartOption) =>
    p.supplier_part_number || p.manufacturer_part_number || `${p.provider}:${p.title}`

  const addPartToCart = (slot: ComponentBuild, p: PartOption) => {
    const key = partKey(p)
    addItem({
      partNo: key,
      name: p.title,
      description: p.manufacturer
        ? `${p.manufacturer} · ${slot.component_type}`
        : slot.component_type,
      supplier: p.provider,
      unitPrice: p.unit_price ?? 0,
      quantity: slot.quantity || 1,
      imageUrl: p.image_url ?? undefined,
      manufacturer: p.manufacturer ?? undefined,
      mpn: p.manufacturer_part_number ?? undefined,
      datasheetUrl: p.datasheet_url ?? undefined,
      productUrl: p.product_url ?? undefined,
    })
    setAddedPartKeys((prev) => new Set(prev).add(key))
  }

  const addAllSelected = () => {
    if (!partsBuild) return
    for (const slot of partsBuild) {
      if (slot.selected) addPartToCart(slot, slot.selected)
    }
  }

  const toggleAlts = (idx: number) => {
    setRevealAlts((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
  }

  /* ------------------------- Scroll to result ---------------------------- */
  useEffect(() => {
    if (phase === 'streaming' || phase === 'done') {
      resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [phase])

  /* The build stream lives in chatStreamStore so navigating away mid-build
   * keeps it running. No unmount cleanup needed — `resetRun` is the explicit
   * cancel path. */

  /* ------------------------- Project-idea prefill ------------------------ */
  const prefillConsumed = useRef(false)
  useEffect(() => {
    if (prefillConsumed.current) return
    const prefill = (location.state as { prefill?: BuilderPrefill } | null)?.prefill
    if (!prefill) return
    prefillConsumed.current = true

    if (prefill.description) setDescription(prefill.description)
    if (prefill.skill) setSkill(prefill.skill)
    if (prefill.platform) setPlatform(prefill.platform)
    if (prefill.voltage) setVoltage(prefill.voltage)

    if (prefill.autoSubmit && prefill.description && prefill.skill) {
      const t = window.setTimeout(() => {
        const composed = composeBuildMessage({
          skill: prefill.skill!,
          description: prefill.description!,
          platform: prefill.platform,
          voltage: prefill.voltage,
          urgency: 'standard',
          special: [],
          bulkPurchase: false,
        })
        runBuild(composed)
      }, 30)
      return () => window.clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const isBusy = phase === 'streaming' || v2Phase === 'streaming'

  return (
    <div className="builder-page">
      <header className="builder-header">
        <h1 className="builder-title">Project Builder</h1>
        <p className="builder-sub">
          Tell us what you're building and we'll generate a parts list. You can keep refining it in{' '}
          <strong>My Projects</strong> after.
        </p>
      </header>

      <form className="builder-form" onSubmit={handleSubmit} noValidate>
        {/* Skill */}
        <div className="builder-group">
          <label className="builder-label">
            How experienced are you with electronics? <span className="builder-required">*</span>
          </label>
          <div className="builder-skill-grid">
            {SKILLS.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`builder-pick${skill === s.id ? ' is-selected' : ''}`}
                onClick={() => setSkill(s.id)}
                aria-pressed={skill === s.id}
                disabled={isBusy}
              >
                <span className="builder-pick-icon" aria-hidden="true">
                  {s.icon}
                </span>
                <span className="builder-pick-name">{s.name}</span>
                <span className="builder-pick-desc">{s.desc}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="builder-group">
          <label className="builder-label" htmlFor="description">
            Project description <span className="builder-required">*</span>
          </label>
          <textarea
            id="description"
            className="builder-textarea"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. I want a battery-powered bluetooth temperature sensor that lasts 6 months on a CR2032"
            rows={4}
            minLength={20}
            required
            disabled={isBusy}
          />
          <span className="builder-hint">The more specific, the better.</span>
        </div>

        <div className="builder-group">
          <label className="builder-label">Target platform</label>
          <div className="builder-platform-grid">
            {PLATFORMS.map((p) => (
              <button
                key={p.label}
                type="button"
                className={`builder-pick builder-platform-pick${platform === p.id ? ' is-selected' : ''}`}
                onClick={() => setPlatform(platform === p.id ? '' : p.id)}
                aria-pressed={platform === p.id}
                disabled={isBusy}
              >
                <span className="builder-pick-icon">{p.icon}</span>
                <span className="builder-pick-name">{p.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="builder-group">
          <label className="builder-label">Power source</label>
          <div className="builder-power-grid">
            {POWERS.map((p) => (
              <button
                key={p.label}
                type="button"
                className={`builder-pick builder-power-pick${voltage === p.id ? ' is-selected' : ''}`}
                onClick={() => setVoltage(voltage === p.id ? '' : p.id)}
                aria-pressed={voltage === p.id}
                disabled={isBusy}
              >
                <span className="builder-pick-icon">{p.icon}</span>
                <span className="builder-pick-name">{p.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="builder-row">
          <div className="builder-group">
            <label className="builder-label" htmlFor="budget">
              Budget (optional)
            </label>
            <input
              id="budget"
              type="text"
              className="builder-input"
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              placeholder="e.g. under $30 per unit"
              disabled={isBusy}
            />
          </div>
          <div className="builder-group">
            <label className="builder-label" htmlFor="urgency">
              How soon do you need it?
            </label>
            <select
              id="urgency"
              className="builder-select"
              value={urgency}
              onChange={(e) => setUrgency(e.target.value as Urgency)}
              disabled={isBusy}
            >
              <option value="urgent">Urgent · within days (in-stock only)</option>
              <option value="standard">Standard · within 1-2 weeks</option>
              <option value="flexible">Flexible · happy to wait several weeks</option>
            </select>
          </div>
        </div>

        {showHobbyistFields ? (
          <>
            <div className="builder-group">
              <label className="builder-label" htmlFor="form-factor">
                Size constraints (optional)
              </label>
              <input
                id="form-factor"
                type="text"
                className="builder-input"
                value={formFactor}
                onChange={(e) => setFormFactor(e.target.value)}
                placeholder="e.g. max 40×40mm, must fit Altoids tin"
                disabled={isBusy}
              />
            </div>
            <div className="builder-group">
              <label className="builder-label">Special requirements</label>
              <div className="builder-checkbox-grid">
                {HOBBYIST_SPECIAL.map((s) => (
                  <label key={s} className="builder-checkbox">
                    <input
                      type="checkbox"
                      checked={special.has(s)}
                      onChange={() => toggleSpecial(s)}
                      disabled={isBusy}
                    />
                    {s}
                  </label>
                ))}
              </div>
            </div>
          </>
        ) : null}

        {showEngineerFields ? (
          <div className="builder-group">
            <label className="builder-label">Engineering requirements</label>
            <div className="builder-checkbox-grid">
              {ENGINEER_SPECIAL.map((s) => (
                <label key={s} className="builder-checkbox">
                  <input
                    type="checkbox"
                    checked={special.has(s)}
                    onChange={() => toggleSpecial(s)}
                    disabled={isBusy}
                  />
                  {s}
                </label>
              ))}
              <label className="builder-checkbox">
                <input
                  type="checkbox"
                  checked={bulkPurchase}
                  onChange={(e) => setBulkPurchase(e.target.checked)}
                  disabled={isBusy}
                />
                Buying in bulk (reels / tape OK)
              </label>
            </div>
          </div>
        ) : null}

        {formError ? (
          <div className="builder-error" role="alert">
            {formError}
          </div>
        ) : null}

        <div className="builder-submit-row">
          <button type="submit" className="builder-submit" disabled={isBusy}>
            {isBusy ? 'Working…' : 'Generate parts list →'}
          </button>
          {phase !== 'idle' || v2Phase !== 'idle' ? (
            <button
              type="button"
              className="builder-submit builder-submit--ghost"
              onClick={() => {
                if (USE_BOM_AGENT_V2) resetV2()
                else resetRun()
              }}
              disabled={isBusy}
            >
              Build another
            </button>
          ) : null}
        </div>
      </form>

      {/* ---- v2 (agentic) flow ---- */}
      {USE_BOM_AGENT_V2 && v2Phase !== 'idle' ? (
        <BomAgentV2Section
          phase={v2Phase}
          log={v2Log}
          result={v2Result}
          error={v2Error}
          addedPartKeys={addedPartKeys}
          onAdd={(slot, part) => {
            const key =
              part.supplier_part_number ||
              part.manufacturer_part_number ||
              `${part.provider}:${part.title}`
            addItem({
              partNo: key,
              name: part.title,
              description: part.manufacturer
                ? `${part.manufacturer} · ${slot.component_type}`
                : slot.component_type,
              supplier: part.provider,
              unitPrice: part.unit_price ?? 0,
              quantity: slot.quantity || 1,
              imageUrl: part.image_url ?? undefined,
              manufacturer: part.manufacturer ?? undefined,
              mpn: part.manufacturer_part_number ?? undefined,
              datasheetUrl: part.datasheet_url ?? undefined,
              productUrl: part.product_url ?? undefined,
            })
            setAddedPartKeys((prev) => new Set(prev).add(key))
          }}
          onAddAll={() => {
            // Iterate the BOM and add every slot's `selected` once. Skips
            // slots with no source (selected==null) and parts already in
            // the cart (idempotent — addedPartKeys gets union'd, not reset).
            if (!v2Result) return
            const newKeys = new Set(addedPartKeys)
            for (const slot of v2Result.bom) {
              if (!slot.selected) continue
              const part = slot.selected
              const k =
                part.supplier_part_number ||
                part.manufacturer_part_number ||
                `${part.provider}:${part.title}`
              if (newKeys.has(k)) continue
              addItem({
                partNo: k,
                name: part.title,
                description: part.manufacturer
                  ? `${part.manufacturer} · ${slot.component_type}`
                  : slot.component_type,
                supplier: part.provider,
                unitPrice: part.unit_price ?? 0,
                quantity: slot.quantity || 1,
                imageUrl: part.image_url ?? undefined,
                manufacturer: part.manufacturer ?? undefined,
                mpn: part.manufacturer_part_number ?? undefined,
                datasheetUrl: part.datasheet_url ?? undefined,
                productUrl: part.product_url ?? undefined,
              })
              newKeys.add(k)
            }
            setAddedPartKeys(newKeys)
          }}
          onSwap={(slotIdx, altIdx) => swapV2Selection(slotIdx, altIdx)}
          onContinueChat={goToSessionChat}
          onReset={resetV2}
          saveState={saveState}
          saveError={saveError}
          onSave={() => {
            void handleSaveBuild()
          }}
          onDownloadCsv={() => {
            void handleDownloadCsv()
          }}
        />
      ) : null}

      {/* ---- legacy two-step flow (kept as fallback) ---- */}
      {!USE_BOM_AGENT_V2 && phase !== 'idle' ? (
        <section ref={resultRef} className="builder-section" aria-live="polite">
          <div className="builder-section-head">
            <h2 className="builder-section-title">
              {phase === 'streaming'
                ? 'Generating your parts list…'
                : phase === 'done'
                  ? `Components needed${bom ? ` (${bom.length})` : ''}`
                  : 'Something went wrong'}
            </h2>
            {phase === 'done' && bom && bom.length > 0 ? (
              <button
                type="button"
                className="builder-submit"
                onClick={handleFindParts}
                disabled={findingParts}
              >
                {findingParts ? 'Searching suppliers…' : 'Find parts →'}
              </button>
            ) : null}
          </div>

          {phase === 'streaming' && bom == null ? (
            <div className="builder-tool-indicator" style={{ marginBottom: 12 }}>
              {streamingText ? 'Thinking…' : 'Calling build_bom…'}
            </div>
          ) : null}

          {bom ? (
            <>
              <ul className="builder-component-list">
                {bom.map((c, i) => (
                  <li key={`${c.type}-${i}`} className="builder-component">
                    <div>
                      <div className="builder-component-type">
                        <span className="ui-refdes" aria-hidden="true">
                          {assignRefDes(bom.map((b) => b.type))[i]}
                        </span>
                        {c.type || '-'}
                      </div>
                      {c.role ? <div className="builder-component-meta">{c.role}</div> : null}
                      {c.reasoning ? (
                        <p className="builder-component-reasoning">{c.reasoning}</p>
                      ) : null}
                    </div>
                    <label className="builder-component-qty">
                      qty
                      <input
                        type="number"
                        min={1}
                        value={c.quantity ?? 1}
                        onChange={(e) => updateBomQty(i, parseInt(e.target.value, 10))}
                        disabled={findingParts}
                      />
                    </label>
                    <button
                      type="button"
                      className="builder-component-remove"
                      onClick={() => removeBomItem(i)}
                      aria-label={`Remove ${c.type ?? 'component'}`}
                      title="Remove"
                      disabled={findingParts}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>

              {phase === 'done' ? (
                <div className="builder-add-row">
                  <input
                    type="text"
                    className="builder-input"
                    value={newComponentInput}
                    onChange={(e) => setNewComponentInput(e.target.value)}
                    placeholder="Add a component… (e.g. 10kΩ pull-up resistor)"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addBomItem()
                      }
                    }}
                    disabled={findingParts}
                  />
                  <button
                    type="button"
                    className="builder-submit builder-submit--ghost"
                    onClick={addBomItem}
                    disabled={findingParts || !newComponentInput.trim()}
                  >
                    + Add
                  </button>
                </div>
              ) : null}
            </>
          ) : null}

          {runError ? (
            <div className="builder-error" role="alert">
              {runError}
            </div>
          ) : null}
          {findError ? (
            <div className="builder-error" role="alert">
              {findError}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* ---- Supplier matches (after Proceed → /api/find-parts) ---- */}
      {!USE_BOM_AGENT_V2 && partsBuild ? (
        <section ref={partsRef} className="builder-section" aria-live="polite">
          <div className="builder-section-head">
            <h2 className="builder-section-title">Recommended parts ({partsBuild.length})</h2>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="builder-submit builder-submit--ghost"
                onClick={() => {
                  void handleGenerateSchematic()
                }}
                disabled={schematicPhase === 'loading'}
              >
                {schematicPhase === 'loading' ? 'Generating schematic…' : 'Generate schematic →'}
              </button>
              <button
                type="button"
                className="builder-submit builder-submit--ghost"
                onClick={() => {
                  void handleSaveBuild()
                }}
                disabled={saveState === 'saving'}
              >
                {saveState === 'saving'
                  ? 'Saving…'
                  : saveState === 'saved'
                    ? 'Saved ✓'
                    : 'Save build'}
              </button>
              <button
                type="button"
                className="builder-submit builder-submit--ghost"
                onClick={() => {
                  void handleDownloadCsv()
                }}
              >
                Download CSV
              </button>
              <button type="button" className="builder-submit" onClick={addAllSelected}>
                Add all to cart
              </button>
            </div>
          </div>

          {saveError ? (
            <div className="builder-error" role="alert">
              {saveError}
            </div>
          ) : null}
          {compatibility ? <BuilderCompatBanner report={compatibility} /> : null}
          {swapError ? (
            <div className="builder-error" role="alert">
              {swapError}
            </div>
          ) : null}

          {partsBuild.map((slot, idx) => {
            const altsOpen = revealAlts.has(idx)
            const isSwapping = swappingSlot === idx
            return (
              <article key={`${slot.component_type}-${idx}`} className="builder-slot">
                <div className="builder-slot-head">
                  <span className="ui-refdes ui-refdes--accent" aria-hidden="true">
                    {assignRefDes(partsBuild.map((sl) => sl.component_type))[idx]}
                  </span>
                  <span className="builder-slot-type">
                    {slot.component_type} × {slot.quantity}
                  </span>
                </div>
                {slot.selection_reason ? (
                  <p className="builder-slot-reason">{slot.selection_reason}</p>
                ) : null}

                {slot.selected ? (
                  <PartCard
                    part={slot.selected}
                    isAdded={addedPartKeys.has(partKey(slot.selected))}
                    onAdd={() => addPartToCart(slot, slot.selected!)}
                  />
                ) : (
                  <div className="builder-error">No supplier match found for this component.</div>
                )}

                {slot.alternatives && slot.alternatives.length > 0 ? (
                  <>
                    <button
                      type="button"
                      className="builder-alt-toggle"
                      onClick={() => toggleAlts(idx)}
                    >
                      {altsOpen
                        ? 'Hide alternatives'
                        : `Show ${slot.alternatives.length} alternative${slot.alternatives.length === 1 ? '' : 's'}`}
                    </button>
                    {altsOpen ? (
                      <div className="builder-alt-list">
                        {slot.alternatives.map((alt, aIdx) => (
                          <div key={`${idx}-alt-${aIdx}`} className="builder-alt-row">
                            <PartCard
                              part={alt}
                              isAdded={addedPartKeys.has(partKey(alt))}
                              onAdd={() => addPartToCart(slot, alt)}
                            />
                            {sessionId != null ? (
                              <button
                                type="button"
                                className="builder-alt-swap"
                                onClick={() => {
                                  void handleSwapSlot(idx, aIdx)
                                }}
                                disabled={isSwapping}
                              >
                                {isSwapping ? 'Swapping…' : 'Use this instead'}
                              </button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </>
                ) : null}
              </article>
            )
          })}

          {partsErrors.length > 0 ? (
            <div className="builder-build-errors">
              <strong>Some components had issues:</strong>
              <ul>
                {partsErrors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {sessionId != null ? (
            <div className="builder-cta-row" style={{ marginTop: 18 }}>
              <button
                type="button"
                className="builder-submit builder-submit--ghost"
                onClick={continueChatting}
              >
                Continue refining in chat →
              </button>
              <span className="builder-hint">
                Saved automatically. Find it later in <strong>My Projects</strong>.
              </span>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* ---- Schematic diagram ---- */}
      {schematic != null || schematicPhase === 'error' ? (
        <section className="builder-section">
          <div className="builder-section-head">
            <h2 className="builder-section-title">Schematic</h2>
            {schematic ? (
              <div className="builder-schematic-toggle">
                <button
                  type="button"
                  className={`builder-toggle-btn${schematicView === 'block' ? ' is-active' : ''}`}
                  onClick={() => setSchematicView('block')}
                >
                  Block Diagram
                </button>
                <button
                  type="button"
                  className={`builder-toggle-btn${schematicView === 'schematic' ? ' is-active' : ''}`}
                  onClick={() => setSchematicView('schematic')}
                >
                  Schematic
                </button>
              </div>
            ) : null}
          </div>
          {schematicError ? (
            <div className="builder-error" role="alert">
              {schematicError}
            </div>
          ) : null}
          {schematic ? (
            schematicView === 'block' ? (
              <SchematicViewer netlist={schematic} />
            ) : (
              <SchematicSymbols netlist={schematic} />
            )
          ) : null}
        </section>
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Compatibility report banner (mirrors the chat-side banner styling)         */
/* -------------------------------------------------------------------------- */
function BuilderCompatBanner({ report }: { report: CompatibilityReport }) {
  const issues = report.issues ?? []
  const hasError = issues.some((i: CompatibilityIssue) => i.severity === 'error')
  const hasWarn = issues.some((i: CompatibilityIssue) => i.severity === 'warn')
  const variant = hasError ? 'error' : hasWarn ? 'warn' : 'ok'
  return (
    <div
      className={`builder-compat-banner builder-compat-banner-${variant}${report.stale ? ' is-stale' : ''}`}
    >
      <div className="builder-compat-head">
        <strong>
          {variant === 'ok'
            ? 'Compatibility: looks good'
            : variant === 'warn'
              ? 'Compatibility: review warnings'
              : 'Compatibility: issues found'}
        </strong>
        {report.stale ? (
          <span className="builder-compat-stale">Stale: re-run after swap</span>
        ) : null}
      </div>
      {report.summary ? <p className="builder-compat-summary">{report.summary}</p> : null}
      {issues.length > 0 ? (
        <ul className="builder-compat-issues">
          {issues.map((iss: CompatibilityIssue, i: number) => (
            <li key={i} className={`builder-compat-issue builder-compat-issue-${iss.severity}`}>
              <span className="builder-compat-issue-tag">{iss.severity}</span>
              {iss.components && iss.components.length > 0 ? (
                <span className="builder-compat-issue-slots">
                  [{iss.components.map((c: number) => `#${c + 1}`).join(', ')}]
                </span>
              ) : null}
              <span>{iss.message}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Part card (used in find-parts results)                                      */
/* -------------------------------------------------------------------------- */
/* -------------------------------------------------------------------------- */
/* BOM Agent v2 — live progress log + final BOM table                          */
/* -------------------------------------------------------------------------- */
interface BomAgentV2SectionProps {
  phase: 'streaming' | 'idle' | 'done' | 'error'
  log: { kind: string; text: string; severity?: 'info' | 'warn' | 'ok' }[]
  result: BomAgentCompletePayload | null
  error: string | null
  addedPartKeys: Set<string>
  onAdd: (slot: BomAgentSlot, part: PartOption) => void
  onAddAll: () => void
  onSwap: (slotIndex: number, alternativeIndex: number) => void
  /** Called when the user clicks "Continue refining in chat →". Only
   *  invoked when `result.session_id` is present. */
  onContinueChat: (sessionId: number) => void
  onReset: () => void
  /* Saved-build snapshot — state and handlers live in Builder so the same
   * ensureSaved path serves both sourcing flows. */
  saveState: 'idle' | 'saving' | 'saved' | 'error'
  saveError: string | null
  onSave: () => void
  onDownloadCsv: () => void
}

/** Map a Builder PartOption (one supplier listing) into the PartDetail
 *  shape ComponentDetailModal expects. The modal was built for the
 *  Explore-page search, where a part has many supplier listings + specs;
 *  here we only have the one selected listing, so we wrap it as a single-
 *  entry `listings` array and leave specs empty. */
function partOptionToDetail(part: PartOption, slotRole: string): PartDetail {
  return {
    id: part.manufacturer_part_number ?? part.supplier_part_number ?? null,
    mpn: part.manufacturer_part_number ?? null,
    manufacturer: part.manufacturer ?? null,
    category: slotRole,
    description: part.title ?? null,
    datasheet_url: part.datasheet_url ?? null,
    image_url: part.image_url ?? null,
    listings: [
      {
        supplier: part.provider,
        supplier_pn: part.supplier_part_number ?? null,
        price: part.unit_price ?? null,
        stock: part.in_stock_quantity ?? null,
        product_url: part.product_url ?? null,
      },
    ],
    specs: {},
  }
}

function BomAgentV2Section({
  phase,
  log,
  result,
  error,
  addedPartKeys,
  onAdd,
  onAddAll,
  onSwap,
  onContinueChat,
  onReset,
  saveState,
  saveError,
  onSave,
  onDownloadCsv,
}: BomAgentV2SectionProps) {
  const partKey = (p: PartOption) =>
    p.supplier_part_number || p.manufacturer_part_number || `${p.provider}:${p.title}`

  // Detail modal — same component the Explore page uses on search-result
  // cards. Each card click sets selectedPart; the modal renders via
  // portal so it overlays the whole page. ESC + backdrop-click close it.
  const [selectedPart, setSelectedPart] = useState<PartDetail | null>(null)

  // Auto-scroll the log to the latest entry whenever a new line lands.
  // Local ref keeps the section self-contained.
  const logRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [log.length])

  // Per-slot "show alternatives" toggle, scoped to the section so it
  // resets cleanly across reset → new-build cycles.
  const [openAlts, setOpenAlts] = useState<Set<number>>(new Set())
  const toggleAlts = (i: number) => {
    setOpenAlts((prev) => {
      const next = new Set(prev)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      return next
    })
  }

  // Spec from the original task: "The final BOM table only renders after
  // the `complete` event fires." Computed once, used by the header buttons
  // (gates Add-all) and the body (gates BOM + banners).
  const showBom = phase === 'done' && result != null
  const compatibleBanner = result && !result.compatible

  return (
    <section className="builder-section" aria-live="polite">
      <div className="builder-section-head">
        <h2 className="builder-section-title">
          {phase === 'streaming'
            ? 'Building your parts list…'
            : phase === 'done'
              ? `Recommended parts (${result?.bom.length ?? 0})`
              : 'Build failed'}
        </h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {showBom ? (
            <>
              <button
                type="button"
                className="builder-submit builder-submit--ghost"
                onClick={onSave}
                disabled={saveState === 'saving'}
              >
                {saveState === 'saving'
                  ? 'Saving…'
                  : saveState === 'saved'
                    ? 'Saved ✓'
                    : 'Save build'}
              </button>
              <button
                type="button"
                className="builder-submit builder-submit--ghost"
                onClick={onDownloadCsv}
              >
                Download CSV
              </button>
            </>
          ) : null}
          {/* Add all only after the BOM lands and at least one slot has a
              source — otherwise the button does nothing useful. */}
          {showBom && result!.bom.some((s) => s.selected) ? (
            <button type="button" className="builder-submit" onClick={onAddAll}>
              Add all to cart
            </button>
          ) : null}
          {phase !== 'streaming' ? (
            <button
              type="button"
              className="builder-submit builder-submit--ghost"
              onClick={onReset}
            >
              Start over
            </button>
          ) : null}
        </div>
      </div>

      {/* Live progress log — visible during streaming and stays as a record
          while the BOM is shown so the user can scroll back through what the
          agent did. The most recent entry is the "active" step (pulsing dot
          in the icon slot) until either the `complete` event lands or the
          stream ends, at which point every entry shows its final icon. */}
      {(() => {
        // Active = last entry, only while still streaming and not yet at
        // the `complete` frame. After that everything is finalized.
        const activeIndex =
          phase === 'streaming' && log.length > 0 && log[log.length - 1].kind !== 'complete'
            ? log.length - 1
            : -1
        return (
          <div ref={logRef} className="builder-v2-log" role="log">
            {log.length === 0 ? (
              <div className="builder-v2-log-line builder-v2-log-status">
                <span className="builder-v2-log-icon" aria-hidden="true">
                  <span className="builder-v2-pulse-dot" />
                </span>
                <span>Connecting…</span>
              </div>
            ) : (
              log.map((entry, i) => {
                const cls =
                  entry.kind === 'component_selected'
                    ? 'builder-v2-log-line builder-v2-log-ok'
                    : entry.kind === 'component_added'
                      ? 'builder-v2-log-line builder-v2-log-info'
                      : entry.kind === 'conflict_found'
                        ? 'builder-v2-log-line builder-v2-log-warn'
                        : entry.kind === 'conflict_resolved'
                          ? 'builder-v2-log-line builder-v2-log-ok'
                          : entry.kind === 'complete'
                            ? 'builder-v2-log-line builder-v2-log-ok'
                            : 'builder-v2-log-line builder-v2-log-status'
                // status events render no icon (just grey text), but the slot
                // stays a fixed width via .builder-v2-log-icon so the text
                // column lines up with iconned rows.
                const finalIcon =
                  entry.kind === 'component_selected' ||
                  entry.kind === 'conflict_resolved' ||
                  entry.kind === 'complete'
                    ? '✓'
                    : entry.kind === 'component_added'
                      ? 'ⓘ'
                      : entry.kind === 'conflict_found'
                        ? '⚠'
                        : ''
                const isActive = i === activeIndex
                return (
                  <div key={i} className={cls}>
                    <span className="builder-v2-log-icon" aria-hidden="true">
                      {isActive ? <span className="builder-v2-pulse-dot" /> : finalIcon}
                    </span>
                    <span>{entry.text}</span>
                  </div>
                )
              })
            )}
          </div>
        )
      })()}

      {error ? (
        <div className="builder-error" role="alert">
          {error}
        </div>
      ) : null}
      {saveError ? (
        <div className="builder-error" role="alert">
          {saveError}
        </div>
      ) : null}

      {/* Compatibility banner: red & loud when the agent couldn't fully
          resolve every conflict. The warning list comes straight from the
          `complete` payload's `warnings` field. */}
      {showBom && compatibleBanner ? (
        <div className="builder-v2-compat-banner">
          <strong>Some compatibility issues could not be fully resolved.</strong>
          <p>Review the warnings below before ordering.</p>
          {result!.warnings.length > 0 ? (
            <ul>
              {result!.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {/* If compatible but warnings exist (e.g. partial sourcing), show a
          softer banner. */}
      {showBom && !compatibleBanner && result!.warnings.length > 0 ? (
        <div className="builder-v2-warn-banner">
          <strong>Notes:</strong>
          <ul>
            {result!.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {showBom ? (
        <>
          {result!.bom.map((slot, idx) => {
            const alts = slot.alternatives ?? []
            const altsOpen = openAlts.has(idx)
            return (
              <article key={`${slot.component_type}-${idx}`} className="builder-slot">
                <div className="builder-slot-head">
                  <span className="ui-refdes ui-refdes--accent" aria-hidden="true">
                    {assignRefDes(result!.bom.map((sl) => sl.component_type))[idx]}
                  </span>
                  <span className="builder-slot-type">
                    {slot.component_type}
                    {slot.quantity > 1 ? ` × ${slot.quantity}` : ''}
                  </span>
                  {slot.auto_added ? (
                    <span
                      className="builder-v2-badge"
                      title={slot.auto_added_reason ?? 'Inserted by the agent'}
                    >
                      Auto-added
                    </span>
                  ) : null}
                </div>
                {slot.selection_reason ? (
                  <p className="builder-slot-reason">{slot.selection_reason}</p>
                ) : null}
                {slot.auto_added && slot.auto_added_reason ? (
                  <p className="builder-v2-auto-reason">Why: {slot.auto_added_reason}</p>
                ) : null}

                {slot.selected ? (
                  <PartCard
                    part={slot.selected}
                    isAdded={addedPartKeys.has(partKey(slot.selected))}
                    onAdd={() => onAdd(slot, slot.selected!)}
                    onCardClick={() =>
                      setSelectedPart(partOptionToDetail(slot.selected!, slot.component_type))
                    }
                  />
                ) : (
                  <div className="builder-error">No supplier match found for this slot.</div>
                )}

                {alts.length > 0 ? (
                  <>
                    <button
                      type="button"
                      className="builder-alt-toggle"
                      onClick={() => toggleAlts(idx)}
                    >
                      {altsOpen
                        ? 'Hide alternatives'
                        : `Show ${alts.length} alternative${alts.length === 1 ? '' : 's'}`}
                    </button>
                    {altsOpen ? (
                      <div className="builder-alt-list">
                        {alts.map((alt, aIdx) => (
                          <div key={`${idx}-alt-${aIdx}`} className="builder-alt-row">
                            <PartCard
                              part={alt}
                              isAdded={addedPartKeys.has(partKey(alt))}
                              onAdd={() => onAdd(slot, alt)}
                              onCardClick={() =>
                                setSelectedPart(partOptionToDetail(alt, slot.component_type))
                              }
                            />
                            <button
                              type="button"
                              className="builder-alt-swap"
                              onClick={() => onSwap(idx, aIdx)}
                            >
                              Use this instead
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </>
                ) : null}
              </article>
            )
          })}

          {/* Continue refining → only shows once the backend has
              persisted this run as a chat session (session_id arrives in
              the `complete` event payload). Mirrors the legacy section's
              CTA so the user can keep iterating with the LLM. */}
          {result!.session_id != null ? (
            <div className="builder-cta-row" style={{ marginTop: 18 }}>
              <button
                type="button"
                className="builder-submit builder-submit--ghost"
                onClick={() => onContinueChat(result!.session_id as number)}
              >
                Continue refining in chat →
              </button>
              <span className="builder-hint">
                Saved automatically. Find it later in <strong>My Projects</strong>.
              </span>
            </div>
          ) : null}
        </>
      ) : null}

      {/* Detail modal portal — rendered last so it overlays the section.
          `selectedPart=null` means the modal is closed (the modal itself
          short-circuits and returns null). */}
      <ComponentDetailModal part={selectedPart} onClose={() => setSelectedPart(null)} />
    </section>
  )
}

function PartCard({
  part,
  isAdded,
  onAdd,
  onCardClick,
}: {
  part: PartOption
  isAdded: boolean
  onAdd: () => void
  /** When provided, clicking the card body opens a detail modal instead
   *  of going directly to the supplier listing. The Add-to-cart button
   *  always opts out of this (it's outside the click target). */
  onCardClick?: () => void
}) {
  const fmt = (n: number | null | undefined) => (n == null ? '-' : `$${n.toFixed(2)}`)

  // Body cluster shared by all three render paths (modal-trigger button,
  // direct supplier-link anchor, and the no-action div fallback).
  const cardBody = (
    <>
      <div className="builder-part-img">
        {part.image_url ? (
          <img src={part.image_url} alt="" />
        ) : (
          <span className="builder-part-img-placeholder">IC</span>
        )}
      </div>
      <div className="builder-part-body">
        <div className="builder-part-row1">
          <span className="builder-part-mpn">
            {part.manufacturer_part_number || part.supplier_part_number || part.title}
          </span>
          <span className="builder-part-supplier">{part.provider}</span>
        </div>
        <p className="builder-part-title">{part.title}</p>
        <div className="builder-part-meta">
          <span>{fmt(part.unit_price)}</span>
          {part.in_stock_quantity != null && part.in_stock_quantity > 0 ? (
            <span style={{ color: 'var(--color-accent)' }}>
              {part.in_stock_quantity.toLocaleString()} in stock
            </span>
          ) : (
            <span style={{ color: 'var(--color-orange)' }}>stock unknown</span>
          )}
        </div>
      </div>
    </>
  )

  // Three rendering modes for the wrapper:
  //   1. onCardClick provided → click opens detail modal (button)
  //   2. no onCardClick + product_url → direct supplier link (anchor)
  //   3. neither → static, non-interactive (div)
  // Add-to-cart sits outside any of these so its click never bubbles.
  const wrapper = onCardClick ? (
    <button
      type="button"
      className="builder-part-link builder-part-link--button"
      onClick={onCardClick}
      title="View component details"
    >
      {cardBody}
    </button>
  ) : safeUrl(part.product_url) ? (
    <a
      className="builder-part-link"
      href={safeUrl(part.product_url)}
      target="_blank"
      rel="noreferrer"
      title={`Open ${part.provider} listing in a new tab`}
    >
      {cardBody}
    </a>
  ) : (
    <div className="builder-part-link builder-part-link--disabled">{cardBody}</div>
  )

  return (
    <div className="builder-part">
      {wrapper}
      <div className="builder-part-actions">
        <button
          type="button"
          className={`builder-part-add${isAdded ? ' is-added' : ''}`}
          onClick={onAdd}
        >
          {isAdded ? 'Added ✓' : 'Add to cart'}
        </button>
        {safeUrl(part.product_url) ? (
          <a
            href={safeUrl(part.product_url)}
            target="_blank"
            rel="noreferrer"
            className="builder-alt-toggle"
            style={{ marginTop: 0, textAlign: 'center' }}
          >
            View on supplier ↗
          </a>
        ) : null}
      </div>
    </div>
  )
}
