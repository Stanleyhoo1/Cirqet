import { FormEvent, ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useCart } from '../cart/CartContext'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import './builder.css'

/* -------------------------------------------------------------------------- */
/* API shapes                                                                  */
/* -------------------------------------------------------------------------- */
type Urgency = 'urgent' | 'standard' | 'flexible'
type Skill = 'beginner' | 'hobbyist' | 'engineer' | ''

interface ComponentItem {
  type: string
  specs: Record<string, unknown>
  required: boolean
  inferred?: boolean
  role?: string | null
  quantity: number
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

/** Project-idea handoff state. */
export interface BuilderPrefill {
  description?: string
  skill?: Exclude<Skill, ''>
  platform?: string
  voltage?: string
  autoSubmit?: boolean
}

/* -------------------------------------------------------------------------- */
/* Inline icons (ported from legacy app.html)                                  */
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
  { id: 'Arduino',      label: 'Arduino',       icon: <ArduinoIcon /> },
  { id: 'Raspberry Pi', label: 'Raspberry Pi',  icon: <RPiIcon /> },
  { id: 'ESP32',        label: 'ESP32',         icon: <ESP32Icon /> },
  { id: 'STM32',        label: 'STM32',         icon: <STM32Icon /> },
  { id: 'Custom PCB',   label: 'Custom PCB',    icon: <PCBIcon /> },
  { id: '',             label: 'Not sure yet',  icon: <UnsureIcon /> },
]

const POWERS: PickOption[] = [
  { id: 'Battery',      label: 'Battery',       icon: <BatteryIcon /> },
  { id: 'USB',          label: 'USB',           icon: <USBIcon /> },
  { id: 'Wall adapter', label: 'Wall adapter',  icon: <WallIcon /> },
  { id: '',             label: 'Not sure',      icon: <UnsureSmIcon /> },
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
  beginner:
    "User assumption: beginner — assume they need basic tools (breadboard, jumper wires, USB cable) included in the parts list.",
  hobbyist:
    "User assumption: hobbyist — they have a breadboard and basic tools. Skip the obvious basics; include project-specific parts.",
  engineer:
    "User assumption: experienced engineer — full bench setup. Project-specific parts only; assume they own passives, headers, basic tools.",
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */
function fmtPrice(n: number | null | undefined): string {
  return n == null ? '—' : `$${n.toFixed(2)}`
}

function describeSpecs(specs: Record<string, unknown>): string {
  const entries = Object.entries(specs).filter(([, v]) => v != null && v !== '')
  if (!entries.length) return ''
  return entries
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ')
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    let detail = `Request failed (${res.status})`
    try {
      const data = await res.json()
      if (typeof data?.detail === 'string') detail = data.detail
    } catch { /* ignore */ }
    throw new Error(detail)
  }
  return (await res.json()) as T
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */
export default function Builder() {
  useDocumentMeta('Project Builder', 'Describe your hardware project and CirqetAI generates a ready-to-order BOM.')

  const location = useLocation()
  const navigate = useNavigate()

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

  // Workflow state
  const [components, setComponents] = useState<ComponentItem[]>([])
  const [build, setBuild] = useState<ComponentBuild[] | null>(null)
  const [buildErrors, setBuildErrors] = useState<string[]>([])
  const [addedPartKeys, setAddedPartKeys] = useState<Set<string>>(new Set())
  const [revealAlts, setRevealAlts] = useState<Set<number>>(new Set())
  const [newComponentText, setNewComponentText] = useState('')

  // Async / errors
  const [phase, setPhase] = useState<'form' | 'review' | 'build'>('form')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { addItem } = useCart()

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

  /* ------------------------------ Build-components --------------------- */
  const runBuildComponents = async (args: {
    skill: Exclude<Skill, ''>
    description: string
    platform?: string
    voltage?: string
    budget?: string
    urgency: Urgency
    formFactor?: string
    special?: string[]
    bulkPurchase?: boolean
  }) => {
    const augmented = `${SKILL_ASSUMPTIONS[args.skill]}\n\n${args.description.trim()}`
    const payload: Record<string, unknown> = {
      description: augmented,
      urgency: args.urgency,
      bulk_purchase: !!args.bulkPurchase,
    }
    if (args.platform) payload.platform = args.platform
    if (args.voltage) payload.voltage = args.voltage
    if (args.budget?.trim()) payload.budget = args.budget.trim()
    if (args.formFactor?.trim()) payload.form_factor = args.formFactor.trim()
    if (args.special && args.special.length > 0) payload.special_requirements = args.special

    setSubmitting(true)
    setError(null)
    try {
      const data = await postJson<{ components: ComponentItem[] }>('/api/build-components', payload)
      setComponents(Array.isArray(data.components) ? data.components : [])
      setBuild(null)
      setBuildErrors([])
      setAddedPartKeys(new Set())
      setRevealAlts(new Set())
      setPhase('review')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate the components list.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleBuildComponents = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError(null)
    if (!skill) {
      setError('Pick your skill level so we can tailor the parts list.')
      return
    }
    if (description.trim().length < 20) {
      setError('Describe your project in at least 20 characters so we have something to work with.')
      return
    }
    await runBuildComponents({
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
  }

  /* ------------------------------ Project-idea prefill ----------------- */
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

    // Clear the routing state so a refresh doesn't re-prefill.
    navigate(location.pathname, { replace: true, state: null })

    if (prefill.autoSubmit && prefill.description && prefill.skill) {
      void runBuildComponents({
        skill: prefill.skill,
        description: prefill.description,
        platform: prefill.platform,
        voltage: prefill.voltage,
        urgency: 'standard',
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ------------------------------ Edit component list ------------------- */
  const removeComponent = (idx: number) => {
    setComponents((prev) => prev.filter((_, i) => i !== idx))
  }
  const setComponentQty = (idx: number, qty: number) => {
    setComponents((prev) =>
      prev.map((c, i) => (i === idx ? { ...c, quantity: Math.max(1, Math.floor(qty || 1)) } : c)),
    )
  }
  const addComponent = () => {
    const text = newComponentText.trim()
    if (!text) return
    setComponents((prev) => [
      ...prev,
      { type: text, specs: {}, required: true, inferred: false, role: null, quantity: 1 },
    ])
    setNewComponentText('')
  }

  /* ------------------------------ Find-parts --------------------------- */
  const handleFindParts = async () => {
    if (!components.length) return
    setError(null)
    setSubmitting(true)
    try {
      const data = await postJson<{ build: ComponentBuild[]; errors: string[] }>('/api/find-parts', {
        components,
        urgency,
        bulk_purchase: bulkPurchase,
      })
      setBuild(Array.isArray(data.build) ? data.build : [])
      setBuildErrors(Array.isArray(data.errors) ? data.errors : [])
      setPhase('build')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not search suppliers.')
    } finally {
      setSubmitting(false)
    }
  }

  /* ------------------------------ Cart integration ---------------------- */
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
    if (!build) return
    for (const slot of build) {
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

  const startOver = () => {
    setComponents([])
    setBuild(null)
    setBuildErrors([])
    setAddedPartKeys(new Set())
    setRevealAlts(new Set())
    setPhase('form')
    setError(null)
  }

  const totalSelectedPrice = useMemo(() => {
    if (!build) return 0
    return build.reduce((sum, s) => sum + ((s.selected?.unit_price ?? 0) * (s.quantity || 1)), 0)
  }, [build])

  /* ------------------------------ Render -------------------------------- */
  return (
    <div className="builder-page">
      <header className="builder-header">
        <h1 className="builder-title">Project Builder</h1>
        <p className="builder-sub">
          Describe what you want to build. CirqetAI infers the parts list, then searches every
          supplier for in-stock matches you can drop straight into your cart.
        </p>
      </header>

      {/* --------------------------- Form --------------------------- */}
      <form className="builder-form" onSubmit={handleBuildComponents} noValidate>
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
              >
                <span className="builder-pick-emoji" aria-hidden="true">{s.emoji}</span>
                <span className="builder-pick-name">{s.name}</span>
                <span className="builder-pick-desc">{s.desc}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Description */}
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
            rows={5}
            minLength={20}
            required
          />
          <span className="builder-hint">The more specific, the better. Include constraints, environment, and goals.</span>
        </div>

        {/* Platform */}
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
              >
                <span className="builder-pick-icon">{p.icon}</span>
                <span className="builder-pick-name">{p.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Power */}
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
              >
                <span className="builder-pick-icon">{p.icon}</span>
                <span className="builder-pick-name">{p.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Budget + urgency */}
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
            />
          </div>
          <div className="builder-group">
            <label className="builder-label" htmlFor="urgency">How soon do you need it?</label>
            <select
              id="urgency"
              className="builder-select"
              value={urgency}
              onChange={(e) => setUrgency(e.target.value as Urgency)}
            >
              <option value="urgent">Urgent — within days (in-stock only)</option>
              <option value="standard">Standard — within 1–2 weeks</option>
              <option value="flexible">Flexible — happy to wait several weeks</option>
            </select>
          </div>
        </div>

        {/* Hobbyist+ */}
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
                    />
                    {s}
                  </label>
                ))}
              </div>
            </div>
          </>
        ) : null}

        {/* Engineer */}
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
                  />
                  {s}
                </label>
              ))}
              <label className="builder-checkbox">
                <input
                  type="checkbox"
                  checked={bulkPurchase}
                  onChange={(e) => setBulkPurchase(e.target.checked)}
                />
                Buying in bulk (reels / tape OK)
              </label>
            </div>
          </div>
        ) : null}

        {error && phase === 'form' ? <div className="builder-error" role="alert">{error}</div> : null}

        <div className="builder-submit-row">
          <button type="submit" className="builder-submit" disabled={submitting}>
            {submitting && phase === 'form' ? 'Working…' : 'Find my components →'}
          </button>
          {phase !== 'form' ? (
            <button type="button" className="builder-submit builder-submit--ghost" onClick={startOver}>
              Start over
            </button>
          ) : null}
        </div>
      </form>

      {/* --------------------------- Component review --------------------------- */}
      {phase !== 'form' && components.length > 0 ? (
        <section className="builder-section">
          <div className="builder-section-head">
            <h2 className="builder-section-title">Components needed ({components.length})</h2>
            {phase === 'review' ? (
              <button
                type="button"
                className="builder-submit"
                onClick={handleFindParts}
                disabled={submitting}
              >
                {submitting ? 'Searching…' : 'Search suppliers →'}
              </button>
            ) : null}
          </div>

          <ul className="builder-component-list">
            {components.map((c, i) => (
              <li key={`${c.type}-${i}`} className="builder-component">
                <div>
                  <div className="builder-component-type">{c.type}</div>
                  {describeSpecs(c.specs) ? (
                    <div className="builder-component-meta">{describeSpecs(c.specs)}</div>
                  ) : null}
                </div>
                <label className="builder-component-qty">
                  qty
                  <input
                    type="number"
                    min={1}
                    value={c.quantity}
                    onChange={(e) => setComponentQty(i, parseInt(e.target.value, 10))}
                  />
                </label>
                <button
                  type="button"
                  className="builder-component-remove"
                  onClick={() => removeComponent(i)}
                  aria-label={`Remove ${c.type}`}
                  title="Remove"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>

          {phase === 'review' ? (
            <div className="builder-add-row">
              <input
                type="text"
                className="builder-input"
                value={newComponentText}
                onChange={(e) => setNewComponentText(e.target.value)}
                placeholder="Add a component… (e.g. 10kΩ pull-up resistor)"
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addComponent() } }}
              />
              <button type="button" className="builder-submit builder-submit--ghost" onClick={addComponent}>
                + Add
              </button>
            </div>
          ) : null}

          {error && phase === 'review' ? <div className="builder-error" role="alert">{error}</div> : null}
        </section>
      ) : null}

      {/* --------------------------- Build results --------------------------- */}
      {phase === 'build' && build ? (
        <section className="builder-section">
          <div className="builder-section-head">
            <h2 className="builder-section-title">
              Recommended build · est. {fmtPrice(totalSelectedPrice)}
            </h2>
            <button type="button" className="builder-submit" onClick={addAllSelected}>
              Add all to cart
            </button>
          </div>

          {build.map((slot, idx) => {
            const altsOpen = revealAlts.has(idx)
            return (
              <article key={`${slot.component_type}-${idx}`} className="builder-slot">
                <div className="builder-slot-head">
                  <span className="builder-slot-type">{slot.component_type} × {slot.quantity}</span>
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
                      {altsOpen ? 'Hide' : `Show ${slot.alternatives.length} alternative${slot.alternatives.length === 1 ? '' : 's'}`}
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

          {buildErrors.length > 0 ? (
            <div className="builder-build-errors">
              <strong>Some components had issues:</strong>
              <ul>{buildErrors.map((e, i) => <li key={i}>{e}</li>)}</ul>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Part card                                                                   */
/* -------------------------------------------------------------------------- */
function PartCard({ part, isAdded, onAdd }: { part: PartOption; isAdded: boolean; onAdd: () => void }) {
  return (
    <div className="builder-part">
      <div className="builder-part-img">
        {part.image_url ? <img src={part.image_url} alt="" /> : <span className="builder-part-img-placeholder">IC</span>}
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
          <span>{fmtPrice(part.unit_price)}</span>
          {part.in_stock_quantity != null && part.in_stock_quantity > 0 ? (
            <span style={{ color: 'var(--color-blue)' }}>{part.in_stock_quantity.toLocaleString()} in stock</span>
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
      </div>
    </div>
  )
}
