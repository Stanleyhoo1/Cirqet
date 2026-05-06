import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { streamCreateSession, type StreamEvent } from '../lib/chatStream'
import { useCart } from '../cart/CartContext'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import './builder.css'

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
/* Build a structured user message from the form state.                        */
/* -------------------------------------------------------------------------- */
function composeBuildMessage(args: {
  skill: Exclude<Skill, ''>
  description: string
  platform?: string
  voltage?: string
  budget?: string
  urgency: Urgency
  formFactor?: string
  special: string[]
  bulkPurchase: boolean
}): string {
  const lines: string[] = []
  lines.push(SKILL_ASSUMPTIONS[args.skill])
  lines.push('')
  lines.push(args.description.trim())
  const meta: string[] = []
  if (args.platform) meta.push(`Platform: ${args.platform}`)
  if (args.voltage) meta.push(`Power: ${args.voltage}`)
  if (args.budget?.trim()) meta.push(`Budget: ${args.budget.trim()}`)
  if (args.urgency !== 'standard') meta.push(`Urgency: ${args.urgency}`)
  if (args.formFactor?.trim()) meta.push(`Form factor: ${args.formFactor.trim()}`)
  if (args.special.length) meta.push(`Special: ${args.special.join(', ')}`)
  if (args.bulkPurchase) meta.push('Buying in bulk')
  if (meta.length) {
    lines.push('')
    lines.push(meta.join(' · '))
  }
  lines.push('')
  lines.push('Please use the build_bom tool to generate the parts list.')
  return lines.join('\n')
}

/* -------------------------------------------------------------------------- */
/* Page                                                                        */
/* -------------------------------------------------------------------------- */
interface BomComponent {
  type?: string | null
  specs?: Record<string, unknown>
  quantity?: number
  role?: string | null
  required?: boolean
}

interface PartOption {
  provider: string
  title: string
  manufacturer?: string | null
  manufacturer_part_number?: string | null
  supplier_part_number?: string | null
  unit_price?: number | null
  min_order_qty?: number | null
  price_currency?: string | null
  in_stock_quantity?: number | null
  product_url?: string | null
  image_url?: string | null
}

interface ComponentBuild {
  component_type: string
  specs: Record<string, unknown>
  required: boolean
  role?: string | null
  quantity: number
  selected: PartOption | null
  alternatives: PartOption[]
  selection_reason?: string | null
}

type RunPhase = 'idle' | 'streaming' | 'done' | 'error'

/* -------------------------------------------------------------------------- */
/* Cross-tab persistence — survive navigating away and back without losing    */
/* the BOM or supplier results.                                                */
/* -------------------------------------------------------------------------- */
const BUILDER_STATE_KEY = 'cirqet_builder_state'
const BUILDER_STATE_TTL_MS = 60 * 60 * 1000  // 1 hour

interface BuilderCache {
  sessionId: number | null
  bom: BomComponent[] | null
  partsBuild: ComponentBuild[] | null
  partsErrors: string[]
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

  // Run state
  const [phase, setPhase] = useState<RunPhase>('idle')
  const [sessionId, setSessionId] = useState<number | null>(null)
  const [streamingText, setStreamingText] = useState('')
  const [bom, setBom] = useState<BomComponent[] | null>(null)
  const [runError, setRunError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const resultRef = useRef<HTMLDivElement | null>(null)

  // BOM editing
  const [newComponentInput, setNewComponentInput] = useState('')

  // Find-parts state
  const [findingParts, setFindingParts] = useState(false)
  const [partsBuild, setPartsBuild] = useState<ComponentBuild[] | null>(null)
  const [partsErrors, setPartsErrors] = useState<string[]>([])
  const [findError, setFindError] = useState<string | null>(null)
  const [addedPartKeys, setAddedPartKeys] = useState<Set<string>>(new Set())
  const [revealAlts, setRevealAlts] = useState<Set<number>>(new Set())
  const partsRef = useRef<HTMLDivElement | null>(null)
  const { addItem } = useCart()

  // ---- Cross-tab persistence ----
  // Restore in-flight build state on first mount so navigating to another
  // tab and back doesn't drop the BOM or supplier results.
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
    if (cached.partsBuild && cached.partsBuild.length > 0) {
      setPartsBuild(cached.partsBuild)
      setPartsErrors(cached.partsErrors)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Save whenever the BOM, find-parts results, or session id change.
  useEffect(() => {
    if (bom == null && partsBuild == null) return
    try {
      sessionStorage.setItem(BUILDER_STATE_KEY, JSON.stringify({
        sessionId,
        bom,
        partsBuild,
        partsErrors,
        timestamp: Date.now(),
      }))
    } catch { /* quota / private mode */ }
  }, [sessionId, bom, partsBuild, partsErrors])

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
  const runBuild = async (msg: string) => {
    setPhase('streaming')
    setSessionId(null)
    setStreamingText('')
    setBom(null)
    setRunError(null)

    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl

    try {
      await streamCreateSession({
        kind: 'build',
        message: msg,
        signal: ctrl.signal,
        onEvent: (evt: StreamEvent) => {
          switch (evt.type) {
            case 'session_created':
              setSessionId(evt.session.id)
              break
            case 'text':
              setStreamingText((prev) => prev + evt.delta)
              break
            case 'tool_result':
              if (
                evt.name === 'build_bom' &&
                evt.result &&
                typeof evt.result === 'object'
              ) {
                const r = evt.result as { components?: BomComponent[] }
                if (Array.isArray(r.components)) {
                  setBom(r.components)
                  // Unblock the UI as soon as the BOM is in hand. The backend
                  // can keep persisting and streaming closing chatter; the user
                  // doesn't have to wait for the `persisted` event to edit and
                  // proceed.
                  setPhase('done')
                }
              }
              break
            case 'persisted':
              setPhase('done')
              break
            case 'error':
              setRunError(evt.message)
              setPhase('error')
              break
          }
        },
      })
      setPhase((p) => (p === 'streaming' ? 'done' : p))
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      setRunError(err instanceof Error ? err.message : 'Build failed.')
      setPhase('error')
    }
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
    const msg = composeBuildMessage({
      skill: skill as Exclude<Skill, ''>,
      description, platform, voltage, budget, urgency, formFactor,
      special: Array.from(special),
      bulkPurchase,
    })
    await runBuild(msg)
  }

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    await submitForm()
  }

  const resetRun = () => {
    abortRef.current?.abort()
    setPhase('idle')
    setSessionId(null)
    setStreamingText('')
    setBom(null)
    setRunError(null)
    setPartsBuild(null)
    setPartsErrors([])
    setFindError(null)
    setAddedPartKeys(new Set())
    setRevealAlts(new Set())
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
  const handleFindParts = async () => {
    if (!bom || bom.length === 0) return
    setFindingParts(true)
    setFindError(null)
    setPartsBuild(null)
    setPartsErrors([])
    try {
      const components = bom.map((c) => ({
        type: c.type ?? '',
        specs: c.specs ?? {},
        required: c.required ?? true,
        quantity: c.quantity ?? 1,
        role: c.role ?? null,
      }))
      const res = await fetch('/api/find-parts', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          components,
          urgency,
          bulk_purchase: bulkPurchase,
        }),
      })
      if (!res.ok) {
        let detail = `Find parts failed (${res.status})`
        try {
          const body = await res.json()
          if (typeof body?.detail === 'string') detail = body.detail
        } catch { /* ignore */ }
        throw new Error(detail)
      }
      const data = (await res.json()) as { build: ComponentBuild[]; errors: string[] }
      setPartsBuild(Array.isArray(data.build) ? data.build : [])
      setPartsErrors(Array.isArray(data.errors) ? data.errors : [])
      // Scroll to the parts section so the user sees the results.
      window.setTimeout(() => {
        partsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 60)
    } catch (err) {
      setFindError(err instanceof Error ? err.message : 'Could not find parts.')
    } finally {
      setFindingParts(false)
    }
  }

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

  /* ------------------------- Cleanup on unmount -------------------------- */
  useEffect(() => () => abortRef.current?.abort(), [])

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
        const msg = composeBuildMessage({
          skill: prefill.skill!,
          description: prefill.description!,
          platform: prefill.platform,
          voltage: prefill.voltage,
          urgency: 'standard',
          special: [],
          bulkPurchase: false,
        })
        void runBuild(msg)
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
            <button type="button" className="builder-submit" onClick={addAllSelected}>
              Add all to cart
            </button>
          </div>

          {partsBuild.map((slot, idx) => {
            const altsOpen = revealAlts.has(idx)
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
                          <PartCard
                            key={`${idx}-alt-${aIdx}`}
                            part={alt}
                            isAdded={addedPartKeys.has(partKey(alt))}
                            onAdd={() => addPartToCart(slot, alt)}
                          />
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
