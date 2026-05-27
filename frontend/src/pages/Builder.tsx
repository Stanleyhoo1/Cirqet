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
import { useCart } from '../cart/CartContext'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import { callSchematic, type SchematicResult } from '../lib/schematic'
import SchematicViewer from './SchematicViewer'
import './builder.css'
import './schematic.css'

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

interface PickOption { id: string; label: string; icon: ReactNode }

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
  emoji: string
  name: string
  desc: string
}
const SKILLS: SkillOption[] = [
  { id: 'beginner', emoji: '🌱', name: 'Beginner', desc: "New to electronics. We'll include basic tools." },
  { id: 'hobbyist', emoji: '🔧', name: 'Hobbyist', desc: "You have a breadboard. We'll skip the basics." },
  { id: 'engineer', emoji: '⚙️', name: 'Engineer', desc: 'Full bench setup. Project-specific parts only.' },
]

const HOBBYIST_SPECIAL = [
  'Low power / deep sleep',
  'Waterproof / IP-rated',
  'High reliability / redundancy',
  'Through-hole preferred',
]
const ENGINEER_SPECIAL = ['RoHS compliant', 'Industrial temperature range']

const SKILL_ASSUMPTIONS: Record<Exclude<Skill, ''>, string> = {
  beginner: 'I am new to electronics — please include basic tools (breadboard, jumper wires, USB cable).',
  hobbyist: 'I have a breadboard and basic tools — skip the obvious basics; include project-specific parts.',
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
  const bomDescription = [SKILL_ASSUMPTIONS[args.skill], '', args.description.trim()]
    .join('\n')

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
const BUILDER_STATE_TTL_MS = 60 * 60 * 1000  // 1 hour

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
  } catch { return null }
}

function clearBuilderCache(): void {
  try { sessionStorage.removeItem(BUILDER_STATE_KEY) } catch { /* ignore */ }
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

  const [addedPartKeys, setAddedPartKeys] = useState<Set<string>>(new Set())
  const [swappingSlot, setSwappingSlot] = useState<number | null>(null)
  const [swapError, setSwapError] = useState<string | null>(null)
  const [revealAlts, setRevealAlts] = useState<Set<number>>(new Set())
  const partsRef = useRef<HTMLDivElement | null>(null)
  const { addItem } = useCart()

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
      hydrateFindParts(
        cached.partsBuild,
        cached.partsErrors,
        cached.compatibility ?? null,
      )
    }
    if (cached.pendingStreamKey != null) {
      // Re-attach to a stream that's still running in chatStreamStore.
      const stream = getStreamByKey(cached.pendingStreamKey)
        ?? (cached.sessionId != null ? getStreamBySession(cached.sessionId) : null)
      if (stream && stream.status === 'pending') {
        setPendingStreamKey(stream.key)
        if (stream.sessionId != null) setSessionId(stream.sessionId)
        setPhase('streaming')
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Save whenever any persisted bit changes.
  useEffect(() => {
    if (bom == null && partsBuild == null && pendingStreamKey == null) return
    try {
      sessionStorage.setItem(BUILDER_STATE_KEY, JSON.stringify({
        sessionId,
        pendingStreamKey,
        bom,
        partsBuild,
        partsErrors,
        compatibility,
        description,
        timestamp: Date.now(),
      }))
    } catch { /* quota / private mode */ }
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
      description, platform, voltage, budget, urgency, formFactor,
      special: Array.from(special),
      bulkPurchase,
    })
    runBuild(composed)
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
    clearFindParts()                  // resets the store + aborts any in-flight fetch
    setAddedPartKeys(new Set())
    setRevealAlts(new Set())
    setSchematicPhase('idle')
    setSchematic(null)
    setSchematicError(null)
    clearBuilderCache()
  }

  const continueChatting = () => {
    if (sessionId == null) return
    navigate(`/app/my-projects?session=${sessionId}`)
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
      mpn: slot.selected?.manufacturer_part_number
        || slot.selected?.supplier_part_number
        || slot.component_type,
      manufacturer: slot.selected?.manufacturer || '',
      role: slot.role || slot.component_type || '',
      category: slot.component_type || '',
    }))
    try {
      const result = await callSchematic(
        description || 'Custom electronics project',
        bomItems,
      )
      setSchematic(result)
      setSchematicPhase('done')
    } catch (err) {
      setSchematicError(err instanceof Error ? err.message : 'Schematic generation failed.')
      setSchematicPhase('error')
    }
  }

  /** Swap a slot's selected pick with one of its alternatives. Hits the
   *  same backend endpoint the chat view uses; the in-place patch keeps the
   *  Builder's part list and the chat session aligned. */
  const handleSwapSlot = async (componentIndex: number, alternativeIndex: number) => {
    if (sessionId == null) {
      setSwapError('Saving was interrupted — restart the build to swap parts.')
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
      description: p.manufacturer ? `${p.manufacturer} · ${slot.component_type}` : slot.component_type,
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

  const isBusy = phase === 'streaming'

  return (
    <div className="builder-page">
      <header className="builder-header">
        <h1 className="builder-title">Project Builder</h1>
        <p className="builder-sub">
          Tell us what you're building and we'll generate a parts list.
          You can keep refining it in <strong>My Projects</strong> after.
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
                <span className="builder-pick-emoji" aria-hidden="true">{s.emoji}</span>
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
            <label className="builder-label" htmlFor="budget">Budget (optional)</label>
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
            <label className="builder-label" htmlFor="urgency">How soon do you need it?</label>
            <select
              id="urgency"
              className="builder-select"
              value={urgency}
              onChange={(e) => setUrgency(e.target.value as Urgency)}
              disabled={isBusy}
            >
              <option value="urgent">Urgent — within days (in-stock only)</option>
              <option value="standard">Standard — within 1–2 weeks</option>
              <option value="flexible">Flexible — happy to wait several weeks</option>
            </select>
          </div>
        </div>

        {showHobbyistFields ? (
          <>
            <div className="builder-group">
              <label className="builder-label" htmlFor="form-factor">Size constraints (optional)</label>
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
                    <input type="checkbox" checked={special.has(s)} onChange={() => toggleSpecial(s)} disabled={isBusy} />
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
                  <input type="checkbox" checked={special.has(s)} onChange={() => toggleSpecial(s)} disabled={isBusy} />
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

        {formError ? <div className="builder-error" role="alert">{formError}</div> : null}

        <div className="builder-submit-row">
          <button type="submit" className="builder-submit" disabled={isBusy}>
            {isBusy ? 'Working…' : 'Generate parts list →'}
          </button>
          {phase !== 'idle' ? (
            <button type="button" className="builder-submit builder-submit--ghost" onClick={resetRun} disabled={isBusy}>
              Build another
            </button>
          ) : null}
        </div>
      </form>

      {phase !== 'idle' ? (
        <section ref={resultRef} className="builder-section" aria-live="polite">
          <div className="builder-section-head">
            <h2 className="builder-section-title">
              {phase === 'streaming' ? 'Generating your parts list…'
                : phase === 'done' ? `Components needed${bom ? ` (${bom.length})` : ''}`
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
                      <div className="builder-component-type">{c.type || '—'}</div>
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

          {runError ? <div className="builder-error" role="alert">{runError}</div> : null}
          {findError ? <div className="builder-error" role="alert">{findError}</div> : null}
        </section>
      ) : null}

      {/* ---- Supplier matches (after Proceed → /api/find-parts) ---- */}
      {partsBuild ? (
        <section ref={partsRef} className="builder-section" aria-live="polite">
          <div className="builder-section-head">
            <h2 className="builder-section-title">Recommended parts ({partsBuild.length})</h2>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="builder-submit builder-submit--ghost"
                onClick={() => { void handleGenerateSchematic() }}
                disabled={schematicPhase === 'loading'}
              >
                {schematicPhase === 'loading' ? 'Generating schematic…' : 'Generate schematic →'}
              </button>
              <button type="button" className="builder-submit" onClick={addAllSelected}>
                Add all to cart
              </button>
            </div>
          </div>

          {compatibility ? <BuilderCompatBanner report={compatibility} /> : null}
          {swapError ? <div className="builder-error" role="alert">{swapError}</div> : null}

          {partsBuild.map((slot, idx) => {
            const altsOpen = revealAlts.has(idx)
            const isSwapping = swappingSlot === idx
            return (
              <article key={`${slot.component_type}-${idx}`} className="builder-slot">
                <div className="builder-slot-head">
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
                                onClick={() => { void handleSwapSlot(idx, aIdx) }}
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
              <ul>{partsErrors.map((e, i) => <li key={i}>{e}</li>)}</ul>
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
      {(schematic != null || schematicPhase === 'error') ? (
        <section className="builder-section">
          <div className="builder-section-head">
            <h2 className="builder-section-title">Schematic</h2>
          </div>
          {schematicError ? (
            <div className="builder-error" role="alert">{schematicError}</div>
          ) : null}
          {schematic ? <SchematicViewer netlist={schematic} /> : null}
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
    <div className={`builder-compat-banner builder-compat-banner-${variant}${report.stale ? ' is-stale' : ''}`}>
      <div className="builder-compat-head">
        <strong>
          {variant === 'ok'
            ? 'Compatibility: looks good'
            : variant === 'warn'
              ? 'Compatibility: review warnings'
              : 'Compatibility: issues found'}
        </strong>
        {report.stale ? <span className="builder-compat-stale">Stale — re-run after swap</span> : null}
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
function PartCard({
  part,
  isAdded,
  onAdd,
}: {
  part: PartOption
  isAdded: boolean
  onAdd: () => void
}) {
  const fmt = (n: number | null | undefined) => (n == null ? '—' : `$${n.toFixed(2)}`)
  return (
    <div className="builder-part">
      <div className="builder-part-img">
        {part.image_url
          ? <img src={part.image_url} alt="" />
          : <span className="builder-part-img-placeholder">IC</span>}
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
            <span style={{ color: 'var(--color-blue)' }}>
              {part.in_stock_quantity.toLocaleString()} in stock
            </span>
          ) : (
            <span style={{ color: 'var(--color-orange)' }}>stock unknown</span>
          )}
        </div>
      </div>
      <div className="builder-part-actions">
        <button
          type="button"
          className={`builder-part-add${isAdded ? ' is-added' : ''}`}
          onClick={onAdd}
        >
          {isAdded ? 'Added ✓' : 'Add to cart'}
        </button>
        {part.product_url ? (
          <a
            href={part.product_url}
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
