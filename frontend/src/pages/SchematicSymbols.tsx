import { useMemo, useState, useCallback } from 'react'
import type { SchematicResult, SchematicNode, SchematicNet, SchematicPin } from '../lib/schematic'
import { useSvgPanZoom } from '../lib/useSvgPanZoom'
import './schematic.css'

// ─── Types ────────────────────────────────────────────────────────────────────

type Zone = 'power' | 'mcu' | 'sensors' | 'actuators'
type ComponentKind =
  | 'mcu'
  | 'resistor'
  | 'capacitor'
  | 'led'
  | 'diode'
  | 'mosfet_n'
  | 'mosfet_p'
  | 'crystal'
  | 'button'
  | 'voltage_regulator'
  | 'sensor'
  | 'connector'
  | 'vcc'
  | 'gnd'
  | 'power_flag'
type PassiveRole = 'decoupling' | 'crystal-load' | 'pull-up' | 'pull-down' | 'series' | 'unknown'

interface Point {
  x: number
  y: number
}
interface Seg {
  x1: number
  y1: number
  x2: number
  y2: number
}

interface PlacedNode {
  node: SchematicNode
  kind: ComponentKind
  zone: Zone
  cx: number
  cy: number
  w: number
  h: number
  rot?: number // draw rotated (deg, around cx/cy) — vertical flyback diodes
}

interface InlinePassive {
  node: SchematicNode
  kind: ComponentKind
  cx: number
  cy: number
  vertical: boolean
  powerEnd: 'pin1' | 'pin2' | null
  powerType: 'vcc' | 'gnd' | null
  powerLabel: string
  color: string
}

interface WireRoute {
  net: SchematicNet
  segments: Seg[]
  junctions: Point[]
  labelPos: Point
  color: string
  hideLabel?: boolean // true when no on-wire pill spot clears bodies/glyphs
}

interface PowerStub {
  x: number
  y: number
  type: 'vcc' | 'gnd'
  label: string
  color: string
}

// A clustered power symbol (Rule 6): one glyph feeding 1+ nearby same-rail pins.
// Clustering and the rail-name label position are computed in computeLayout (not
// at render) so the label participates in collision avoidance and bounds.
interface PowerSymbol {
  type: 'vcc' | 'gnd'
  color: string
  label: string
  members: Point[] // pin points this symbol feeds
  glyphX: number
  glyphY: number // where the VCC arrow / GND glyph is drawn
  railY: number // y of the horizontal rail line (cluster only)
  railMinX: number
  railMaxX: number
  single: boolean
  labelPos: Point // (possibly nudged) anchor for the rail-name text
}

interface Label {
  key: string
  text: string
  x: number
  y: number
  anchor: 'start' | 'middle' | 'end'
  fontSize: number
  fill: string
  fontFamily: string
  fontWeight?: number
  priority: number
  bx: number
  by: number
  bw: number
  bh: number
  title?: string // full untruncated text for the <title> tooltip
  orig?: string // display text before the truncation lever shrank it
  cands?: Point[] // pills: allowed positions ALONG the wire (Rule 7)
  weight?: number // collision cost when this is an obstacle (default 10 for
  // fontSize-0 symbol blockers, 1 for text; wires use ~3)
}

interface LayoutData {
  components: PlacedNode[]
  inlinePassives: InlinePassive[]
  pinPos: Map<string, Point>
  wires: WireRoute[]
  powerStubs: PowerStub[]
  powerSymbols: PowerSymbol[]
  junctions: Point[]
  labels: Label[]
  bounds: { minX: number; minY: number; maxX: number; maxY: number }
}

// ─── Constants ────────────────────────────────────────────────────────────────

const BG = '#0c1210'
const COMP_BODY = '#16201c'
const COMP_STROKE = '#9aa8a0'
const WIRE_SIG = '#d08850'
const WIRE_PWR = '#e8b23c'
const WIRE_GND = '#7c8a82'
const REF_CLR = '#e4eae4'
const PIN_CLR = '#9aa8a0'
const HIGHLIGHT = '#4fd6b0'
const LED_EMIT = '#e8b23c'
const MONO = 'ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace'
const SANS = 'system-ui,sans-serif'

const ZONE_CLR: Record<Zone, string> = {
  power: '#e8b23c',
  mcu: '#d08850',
  sensors: '#4fbf8b',
  actuators: '#e8933c',
}
const POWER_TYPES = new Set(['power', 'ground', 'gnd'])
const MCU_X = 250
const MCU_TOP_Y = 60
// Channel between the MCU's right edge and the right component column. Must
// clear an inline LED chain (resistor + LED ≈ 175px past the edge) plus room
// for pull-ups/decoupling caps, or the de-overlap phase shoves the column's
// ICs below everything and wires end up crossing them.
const WIRE_GAP = 240
const POWER_X = 20
const MIN_VERT_MARGIN = 20
const SPACING = 80
const STUB = 15
const PIN_PITCH = 24
const PIN_PAD = 20
const PIN_DOT_R = 2.5
const JUNC_DOT_R = 3.5
const PILL_RX = 4

function wireColor(netType: string): string {
  const t = netType.toLowerCase()
  if (t === 'power') return WIRE_PWR
  if (t === 'ground' || t === 'gnd') return WIRE_GND
  return WIRE_SIG
}

function vccColor(label: string): string {
  const u = label.toUpperCase()
  if (u.includes('3V3') || u.includes('3.3')) return '#3fb96a'
  if (u.includes('12')) return '#e25563'
  return WIRE_PWR
}

// ─── Display-text rules (one source so they can't be applied inconsistently) ───
// Rule 2: strip parenthetical detail from every inline label; the full text
// lives in a <title> tooltip. Rule 10: per-kind truncation budgets, always with
// a tooltip. Use displayName() for EVERY label type — pins, nets, descriptions.
const LBL_MAX = { net: 20, desc: 26, pin: 12 } as const
function stripDetail(raw: string): string {
  return (raw || '')
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
export function displayName(raw: string, max: number): string {
  const s = stripDetail(raw)
  if (s.length <= max) return s
  return s.slice(0, max - 1).trimEnd() + '…'
}
// Pin-label display: in addition to parenthetical detail, collapse slash- and
// space-delimited alternate names down to the first clean token so a label like
// "GATE/IN logic+/load+" renders as "GATE" and "PB6/XTAL1" as "PB6". The full
// original text is always preserved in the <title> tooltip by the caller.
export function pinName(raw: string, max: number = LBL_MAX.pin): string {
  const first = stripDetail(raw).split(/[\s/]+/)[0] || stripDetail(raw)
  return displayName(first, max)
}
// Disambiguate same-name pins on a single component: two pins that both clean up
// to e.g. "GND" would otherwise render identical text. Append a +/- (when the
// originals hint polarity) or a 1-based index so the two are distinguishable.
// Keyed by the pin OBJECT (not pin.id): two pins can legitimately share an id in
// a netlist, in which case an id-keyed map would collapse them and re-emit the
// same disambiguated text for both. The map value is display text only; callers
// keep the full original in <title>. dupPinLabels() logs the raw collisions so a
// netlist with genuinely duplicate pin labels can be spotted.
export function pinDisplayMap(node: SchematicNode): Map<SchematicPin, string> {
  const base = node.pins.map((p) => pinName(p.label || p.id))
  const total = new Map<string, number>()
  for (const t of base) total.set(t, (total.get(t) || 0) + 1)
  const seen = new Map<string, number>()
  const used = new Set<string>()
  const out = new Map<SchematicPin, string>()
  node.pins.forEach((p, i) => {
    let t = base[i]
    if ((total.get(t) || 0) > 1) {
      // The distinguishing info the collapsed label dropped usually lives in the
      // pin id: "Normally Open"/"Normally Closed" → both "Normally", but ids
      // NO/NC say it plainly; likewise GND In/GND Out → GND_IN/GND_OUT. Prefer a
      // clean, distinct, non-numeric id (unique among the colliding siblings)
      // over a "…1/…2" index or a lone "+" — it reads better AND consistently.
      const idText = displayName(pinName(p.id), LBL_MAX.pin)
      const siblings = node.pins.filter((_, j) => j !== i && base[j] === base[i])
      const idUsable =
        !!idText &&
        idText !== base[i] &&
        !/^\d+$/.test(idText) &&
        siblings.every((q) => displayName(pinName(q.id), LBL_MAX.pin) !== idText) &&
        !used.has(idText)
      if (idUsable) {
        t = idText
      } else {
        const orig = `${p.label || ''} ${p.id}`
        const n = (seen.get(base[i]) || 0) + 1
        seen.set(base[i], n)
        // Polarity hint (+/-), else a numeric index.
        const pol = /\+|\bpos|anode/i.test(orig) ? '+' : /-|\bneg|cathode/i.test(orig) ? '-' : ''
        let suffix = pol || String(n)
        t = displayName(base[i], LBL_MAX.pin - suffix.length) + suffix
        // A polarity hint can still collide (two pins both "+"); fall back to an
        // index, and keep bumping it until the displayed text is unique.
        let k = n
        while (used.has(t)) {
          suffix = String(k++)
          t = displayName(base[i], LBL_MAX.pin - suffix.length) + suffix
        }
      }
    }
    used.add(t)
    out.set(p, t)
  })
  return out
}

// A net pill is only worth its pixels when the name is human-readable or the
// wire is genuinely hard to trace. Id-like ALL_CAPS underscore tokens
// (RELAY_DRV, RELAY_GATE) are synthesis artifacts: on a short gate wire
// between two visible pins they're pure noise, so they need a much longer
// wire to earn a pill. Short mnemonic names without an underscore (SDA, SCL)
// stay at the normal gate. Used by BOTH the layout pass and the render.
export function pillMinLen(net: SchematicNet): number {
  const lbl = (net.label || '').trim()
  const idLike = !lbl || lbl === net.id || (/^[A-Z0-9_]+$/.test(lbl) && lbl.includes('_'))
  return idLike ? 160 : 50
}

// Report nodes whose pins resolve to duplicate displayed labels (before the
// disambiguation above), so a netlist that itself carries duplicate pin labels
// is visible. Called once per layout (not per render).
function logDuplicatePinLabels(nodes: SchematicNode[]): void {
  for (const node of nodes) {
    const counts = new Map<string, string[]>()
    for (const p of node.pins) {
      const t = pinName(p.label || p.id)
      const arr = counts.get(t) ?? []
      arr.push(p.id)
      counts.set(t, arr)
    }
    for (const [label, ids] of counts) {
      if (ids.length > 1)
        console.warn(
          `[schematic] ${node.id}: ${ids.length} pins share label "${label}" (ids: ${ids.join(', ')}) — disambiguated for display`,
        )
    }
  }
}

// ─── Demo Netlist ─────────────────────────────────────────────────────────────

const DEMO: SchematicResult = {
  nodes: [
    {
      id: 'U1',
      label: 'ATmega328P',
      type: 'mcu',
      pins: [
        { id: 'VCC', label: 'VCC', side: 'left' },
        { id: 'GND', label: 'GND', side: 'left' },
        { id: 'RESET', label: 'RESET', side: 'left' },
        { id: 'PB0', label: 'PB0', side: 'left' },
        { id: 'PB1', label: 'PB1', side: 'left' },
        { id: 'PB2', label: 'PB2(SS)', side: 'left' },
        { id: 'PB3', label: 'PB3(MOSI)', side: 'left' },
        { id: 'PB4', label: 'PB4(MISO)', side: 'left' },
        { id: 'PD2', label: 'PD2(INT0)', side: 'left' },
        { id: 'PD3', label: 'PD3', side: 'left' },
        { id: 'XTAL1', label: 'XTAL1', side: 'right' },
        { id: 'XTAL2', label: 'XTAL2', side: 'right' },
        { id: 'PD0', label: 'PD0(RX)', side: 'right' },
        { id: 'PD1', label: 'PD1(TX)', side: 'right' },
        { id: 'PD4', label: 'PD4', side: 'right' },
        { id: 'PD5', label: 'PD5(OC0B)', side: 'right' },
        { id: 'PD6', label: 'PD6', side: 'right' },
        { id: 'PD7', label: 'PD7', side: 'right' },
        { id: 'PC4', label: 'PC4(SDA)', side: 'right' },
        { id: 'PC5', label: 'PC5(SCL)', side: 'right' },
      ],
    },
    {
      id: 'U2',
      label: 'AMS1117-3.3',
      type: 'voltage_regulator',
      pins: [
        { id: 'IN', label: 'IN', side: 'left' },
        { id: 'OUT', label: 'OUT', side: 'right' },
        { id: 'GND', label: 'GND', side: 'left' },
      ],
    },
    { id: 'C1', label: '100nF', type: 'capacitor', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'C2', label: '100nF', type: 'capacitor', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'Y1', label: '16MHz', type: 'crystal', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'C3', label: '22pF', type: 'capacitor', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'C4', label: '22pF', type: 'capacitor', pins: [{ id: '1' }, { id: '2' }] },
    {
      id: 'D1',
      label: 'Red LED',
      type: 'led',
      pins: [
        { id: 'anode', label: 'A' },
        { id: 'cathode', label: 'K' },
      ],
    },
    { id: 'R1', label: '330Ω', type: 'resistor', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'SW1', label: 'Reset', type: 'button', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'R2', label: '10kΩ', type: 'resistor', pins: [{ id: '1' }, { id: '2' }] },
    {
      id: 'U3',
      label: 'BME280',
      type: 'sensor',
      pins: [
        { id: 'VCC', label: 'VCC', side: 'left' },
        { id: 'GND', label: 'GND', side: 'left' },
        { id: 'SDA', label: 'SDA', side: 'right' },
        { id: 'SCL', label: 'SCL', side: 'right' },
      ],
    },
    { id: 'R3', label: '4.7kΩ', type: 'resistor', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'R4', label: '4.7kΩ', type: 'resistor', pins: [{ id: '1' }, { id: '2' }] },
    {
      id: 'J1',
      label: 'Power In',
      type: 'connector',
      pins: [
        { id: 'VIN', label: 'VIN' },
        { id: 'GND', label: 'GND' },
      ],
    },
  ],
  nets: [
    {
      id: 'VCC',
      label: 'VCC',
      type: 'power',
      connections: ['U1.VCC', 'U2.OUT', 'C1.1', 'C2.1', 'R2.1', 'R3.1', 'R4.1', 'U3.VCC'],
    },
    {
      id: 'GND',
      label: 'GND',
      type: 'ground',
      connections: [
        'U1.GND',
        'U2.GND',
        'C1.2',
        'C2.2',
        'C3.2',
        'C4.2',
        'D1.cathode',
        'SW1.2',
        'U3.GND',
        'J1.GND',
      ],
    },
    { id: 'VIN', label: 'VIN', type: 'power', connections: ['J1.VIN', 'U2.IN'] },
    { id: 'XTAL1', label: 'XTAL1', type: 'signal', connections: ['U1.XTAL1', 'Y1.1', 'C3.1'] },
    { id: 'XTAL2', label: 'XTAL2', type: 'signal', connections: ['U1.XTAL2', 'Y1.2', 'C4.1'] },
    { id: 'LED', label: 'LED', type: 'signal', connections: ['U1.PD5', 'R1.1'] },
    { id: 'LED_A', label: 'LED_A', type: 'signal', connections: ['R1.2', 'D1.anode'] },
    { id: 'RESET', label: 'RESET', type: 'signal', connections: ['U1.RESET', 'SW1.1', 'R2.2'] },
    { id: 'SDA', label: 'SDA', type: 'signal', connections: ['U1.PC4', 'U3.SDA', 'R3.2'] },
    { id: 'SCL', label: 'SCL', type: 'signal', connections: ['U1.PC5', 'U3.SCL', 'R4.2'] },
  ],
  warnings: [],
  validation_errors: [],
}

// ─── Classification ───────────────────────────────────────────────────────────

function detectKind(node: SchematicNode): ComponentKind {
  const t = node.type.toLowerCase()
  if (t === 'mcu' || t === 'microcontroller') return 'mcu'
  if (t === 'resistor') return 'resistor'
  if (t === 'capacitor') return 'capacitor'
  if (t === 'led') return 'led'
  if (t === 'diode') return 'diode'
  if (t === 'mosfet_n') return 'mosfet_n'
  if (t === 'mosfet_p') return 'mosfet_p'
  if (t === 'crystal' || t === 'oscillator') return 'crystal'
  if (t === 'button' || t === 'switch') return 'button'
  if (t === 'voltage_regulator' || t === 'regulator') return 'voltage_regulator'
  if (t === 'sensor' || t === 'display') return 'sensor'
  if (t === 'connector') return 'connector'
  if (t === 'power_supply') return 'voltage_regulator'
  // Multi-pin "power" nodes are power MODULES (buck/boost bricks, supply
  // boards): send them down the regulator path so they land in the POWER zone
  // beside the input connector. A bare 1-pin 'power' node stays a rail flag
  // (handled below).
  if (t === 'power' && node.pins.length > 1) return 'voltage_regulator'
  if (['motor', 'pump', 'relay', 'actuator', 'speaker'].includes(t)) return 'sensor'
  if (['header', 'terminal', 'barrel_jack'].includes(t)) return 'connector'
  if (t === 'vcc' || (t === 'power' && node.pins.length <= 1)) return 'vcc'
  if (t === 'gnd' || t === 'ground') return 'gnd'
  if (t === 'power_flag') return 'power_flag'
  // Batteries and regulators often arrive typed "power" with multiple pins.
  if (t === 'battery' || /battery|coin\s*cell|cr2032|lipo/i.test(node.label)) return 'connector'
  if (/regulator|\bldo\b/i.test(node.label)) return 'voltage_regulator'
  // ID prefixes: allow both numbered (R1) and completion-rule (R_I2C_SCL) forms —
  // requiring a digit after the letter sent every backend-added passive down the
  // generic 'sensor' path, rendering pull-ups and caps as giant IC boxes.
  const id = node.id
  if (/^R[\d_]/i.test(id)) return 'resistor'
  if (/^C[\d_]/i.test(id)) return 'capacitor'
  if (/^D[\d_]/i.test(id)) return /led/i.test(node.label) ? 'led' : 'diode'
  if (/^Q[\d_]/i.test(id)) return 'mosfet_n'
  if (/^Y[\d_]/i.test(id) || /^X[\d_]/i.test(id)) return 'crystal'
  if (/^SW/i.test(id) || /^S\d/i.test(id)) return 'button'
  if (/^BT/i.test(id)) return 'connector'
  if (/^U\d/i.test(id) && node.pins.length > 6) return 'mcu'
  if (/^U\d/i.test(id)) return 'sensor'
  if (/^J\d/i.test(id)) return 'connector'
  if (/crystal|xtal|osc/i.test(node.label)) return 'crystal'
  if (/mosfet/i.test(node.label)) return 'mosfet_n'
  if (/motor|pump/i.test(node.label)) return 'sensor'
  // Generic "passive" type: infer from the label rather than defaulting to a box.
  if (t === 'passive') {
    if (/led/i.test(node.label)) return 'led'
    if (/\d\s*[npu]f\b|cap|farad/i.test(node.label)) return 'capacitor'
    if (/resistor|ohm|pull[- ]?(up|down)/i.test(node.label)) return 'resistor'
    if (/crystal|xtal|mhz/i.test(node.label)) return 'crystal'
    return 'resistor'
  }
  return 'sensor'
}

const INLINE_KINDS = new Set<ComponentKind>(['resistor', 'capacitor'])

// Rule 5: programming/debug interfaces (ICSP/ISP, JTAG, SWD, USB-programming,
// debug headers) are not on the functional signal path. They are omitted from
// the schematic (flip this predicate's use in computeLayout to de-emphasise
// instead). Detected by type or label so it generalises to any such node.
export function isProgrammingInterface(node: SchematicNode): boolean {
  const t = (node.type || '').toLowerCase()
  const l = (node.label || '').toLowerCase()
  if (
    /program|icsp|\bisp\b|jtag|swd|debugwire|debug[_ -]?(header|port|connector)|programmer/.test(t)
  )
    return true
  if (
    /\bicsp\b|\bisp\b|jtag|swd|debugwire|programming (header|connector|port)|programmer|debug (header|port)/.test(
      l,
    )
  )
    return true
  if (/usb/.test(l) && /program|bootload|flash/.test(l)) return true
  return false
}

// Rule 1: only real electrical components are rendered. A node qualifies when its
// declared type is a known electrical type, when its reference designator carries
// a standard electrical prefix, or when its label clearly names an electrical
// part. Mechanical / structural items (enclosures, tubing, breadboards, mounts,
// brackets, fasteners, panels, …) match none of these and are dropped before
// layout so they never render as boxes. This is an allowlist, not a blocklist:
// an unknown-but-electrical-looking node is kept; an unknown mechanical one is
// cut. A mechanical keyword on the type/label overrides an ambiguous designator
// (e.g. a "tubing" typed node called "T1" is dropped, not treated as T=transformer).
const ELECTRICAL_TYPES = new Set<string>([
  'mcu',
  'microcontroller',
  'ic',
  'soc',
  'cpu',
  'fpga',
  'mpu',
  'resistor',
  'capacitor',
  'inductor',
  'ferrite',
  'ferrite_bead',
  'choke',
  'led',
  'diode',
  'zener',
  'rectifier',
  'tvs',
  'photodiode',
  'optocoupler',
  'transistor',
  'mosfet',
  'mosfet_n',
  'mosfet_p',
  'bjt',
  'npn',
  'pnp',
  'igbt',
  'crystal',
  'oscillator',
  'resonator',
  'button',
  'switch',
  'relay',
  'encoder',
  'voltage_regulator',
  'regulator',
  'ldo',
  'power_supply',
  'dcdc',
  'buck',
  'boost',
  'sensor',
  'display',
  'transducer',
  'thermistor',
  'connector',
  'header',
  'terminal',
  'barrel_jack',
  'jack',
  'socket',
  'jumper',
  'usb',
  'battery',
  'power',
  'vcc',
  'gnd',
  'ground',
  'power_flag',
  'motor',
  'pump',
  'actuator',
  'speaker',
  'buzzer',
  'solenoid',
  'fan',
  'servo',
  'driver',
  'transformer',
  'potentiometer',
  'pot',
  'fuse',
  'antenna',
  'opamp',
  'op_amp',
  'passive',
  'test_point',
  'testpoint',
  'net_tie',
  'module',
])
const NON_ELECTRICAL_RX =
  /\b(tubing|tube|hose|enclosure|case|housing|chassis|breadboard|protoboard|perfboard|mount|mounting|bracket|standoff|spacer|screw|nut|bolt|washer|fastener|panel|knob|sticker|cable|sleeve|heat[-\s]?shrink|gasket|o-?ring|bearing|gear|coupler|shaft|frame|clip|magnet|adhesive|tape|velcro|foam|grommet|chamber|reservoir|nozzle|funnel|tray|lid|cover|plate)\b/i

export function isElectrical(node: SchematicNode): boolean {
  const t = (node.type || '').toLowerCase().trim()
  const label = node.label || ''
  const id = node.id || ''
  // 1. Authoritative: a recognised electrical type is always kept.
  if (ELECTRICAL_TYPES.has(t)) return true
  // 2. A mechanical/structural keyword on type or label drops it (overrides any
  //    ambiguous designator below).
  if (NON_ELECTRICAL_RX.test(t) || NON_ELECTRICAL_RX.test(label)) return false
  // 3. Standard electrical reference-designator prefixes (numbered or _-suffixed).
  if (/^(R|C|L|D|Q|U|J|Y|X|SW|BT|F|FB|TP|RV|RN|VR|LED|IC|T|K|SP|M)[\d_]/i.test(id)) return true
  // 4. Label clearly names an electrical part.
  if (
    /resistor|capacitor|inductor|diode|transistor|mosfet|crystal|oscillator|sensor|regulator|microcontroller|\bmcu\b|\bled\b|\bic\b|connector|header|battery|\bmotor\b|relay|switch|button|amplifier|potentiometer|\bfuse\b|antenna|speaker|buzzer|module/i.test(
      label,
    )
  )
    return true
  return false
}

function assignZone(
  kind: ComponentKind,
  node: SchematicNode,
  nets: SchematicNet[],
  zoneMap: Map<string, Zone>,
): Zone {
  const t = node.type.toLowerCase()
  const label = node.label.toLowerCase()

  if (
    ['vcc', 'gnd', 'power_flag', 'voltage_regulator', 'power_supply', 'regulator'].includes(t) ||
    label.includes('regulator') ||
    label.includes('power supply')
  )
    return 'power'

  if (
    t === 'mcu' ||
    t === 'microcontroller' ||
    label.includes('arduino') ||
    label.includes('atmega') ||
    label.includes('esp')
  )
    return 'mcu'

  if (
    ['motor', 'pump', 'relay', 'speaker', 'actuator', 'mosfet_n', 'mosfet_p'].includes(t) ||
    label.includes('motor') ||
    label.includes('pump') ||
    label.includes('driver') ||
    label.includes('mosfet')
  )
    return 'actuators'

  if (
    ['sensor', 'crystal', 'oscillator'].includes(t) ||
    label.includes('sensor') ||
    label.includes('moisture') ||
    label.includes('temp')
  )
    return 'sensors'

  if (
    kind === 'led' ||
    kind === 'diode' ||
    t === 'led' ||
    t === 'diode' ||
    label.includes('led') ||
    label.includes('diode')
  )
    return 'actuators'

  if (kind === 'vcc' || kind === 'gnd' || kind === 'power_flag' || kind === 'voltage_regulator')
    return 'power'
  if (kind === 'mcu') return 'mcu'
  if (kind === 'sensor' || kind === 'button') return 'sensors'
  if (kind === 'crystal') return 'sensors'
  if (kind === 'mosfet_n' || kind === 'mosfet_p') return 'actuators'

  if (kind === 'connector' || ['connector', 'barrel_jack', 'header', 'terminal'].includes(t)) {
    const allPower = node.pins.every((p) => {
      const conn = `${node.id}.${p.id}`
      return nets.some((n) => POWER_TYPES.has(n.type.toLowerCase()) && n.connections.includes(conn))
    })
    return allPower ? 'power' : 'actuators'
  }

  for (const net of nets) {
    if (!net.connections.some((c) => c.startsWith(node.id + '.'))) continue
    for (const c of net.connections) {
      const nid = c.split('.')[0]
      if (nid !== node.id && zoneMap.has(nid)) return zoneMap.get(nid)!
    }
  }
  return 'sensors'
}

function getPinSide(pin: SchematicPin): 'left' | 'right' {
  const s = (pin.side || '').toLowerCase()
  if (s === 'left' || s === 'bottom') return 'left'
  if (s === 'right' || s === 'top') return 'right'
  const id = (pin.id || '').toLowerCase()
  const lbl = (pin.label || '').toLowerCase()
  const t = (pin.type || '').toLowerCase()
  if (id === 'anode' || lbl === 'anode' || id === 'in' || lbl === 'in') return 'left'
  if (id === 'cathode' || lbl === 'cathode' || id === 'out' || lbl === 'out') return 'right'
  if (['power_in', 'ground', 'reset', 'enable'].includes(t)) return 'left'
  return 'right'
}

// Classify a regulator pin by id/label/type. Broad on purpose: real netlists say
// VIN / VOUT / "5V OUT" / GND_IN rather than the bare IN/OUT/GND the classic
// 3-terminal drawing assumes. Ground is checked first so GND_IN reads as ground,
// not input.
function vregPinClass(pin: SchematicPin): 'in' | 'out' | 'gnd' | 'other' {
  const t = (pin.type || '').toLowerCase()
  const s = `${pin.id} ${pin.label || ''}`.replace(/[_-]/g, ' ').toLowerCase()
  if (t === 'ground' || /\b(a?gnd|vss|ground)\b/.test(s)) return 'gnd'
  if (t === 'power_out' || /\bv?out(put)?\b/.test(s)) return 'out'
  if (t === 'power_in' || /\b(v?in(put)?|vcc|vbat)\b/.test(s)) return 'in'
  return 'other'
}

// The classic 3-terminal regulator drawing fits exactly one input, one output
// and at most one ground. Anything richer (dual grounds, enable/feedback pins,
// unrecognized names) must render as a generic IC box instead — the specialized
// shape would stack the extra pins on one point and the layout would have no
// position to route their wires to.
function classicVRegPins(
  node: SchematicNode,
): { inp: SchematicPin; outp: SchematicPin; gndp?: SchematicPin } | null {
  const ins = node.pins.filter((p) => vregPinClass(p) === 'in')
  const outs = node.pins.filter((p) => vregPinClass(p) === 'out')
  const gnds = node.pins.filter((p) => vregPinClass(p) === 'gnd')
  if (ins.length !== 1 || outs.length !== 1 || gnds.length > 1) return null
  if (ins.length + outs.length + gnds.length !== node.pins.length) return null
  return { inp: ins[0], outp: outs[0], gndp: gnds[0] }
}

// ─── Component Geometry ───────────────────────────────────────────────────────

function compDims(node: SchematicNode, kind: ComponentKind): { w: number; h: number } {
  switch (kind) {
    case 'mcu': {
      const lp = node.pins.filter((p) => getPinSide(p) === 'left').length
      const rp = node.pins.filter((p) => getPinSide(p) === 'right').length
      const maxP = Math.max(lp, rp)
      const maxLbl = Math.max(...node.pins.map((p) => (p.label || p.id).length), 0)
      return { w: Math.max(150, maxLbl * 7 + 60), h: maxP * PIN_PITCH + PIN_PAD * 2 }
    }
    case 'voltage_regulator': {
      if (classicVRegPins(node)) return { w: 100, h: 60 }
      // Non-classic pinout falls back to the generic IC box (see classicVRegPins).
      const lp = node.pins.filter((p) => getPinSide(p) === 'left').length
      const rp = node.pins.filter((p) => getPinSide(p) === 'right').length
      return { w: 100, h: Math.max(lp, rp) * PIN_PITCH + PIN_PAD * 2 }
    }
    case 'sensor': {
      const lp = node.pins.filter((p) => getPinSide(p) === 'left').length
      const rp = node.pins.filter((p) => getPinSide(p) === 'right').length
      return { w: 100, h: Math.max(lp, rp) * PIN_PITCH + PIN_PAD * 2 }
    }
    case 'connector':
      return { w: 60, h: node.pins.length * PIN_PITCH + 20 }
    case 'mosfet_n':
    case 'mosfet_p':
      return { w: 60, h: 70 }
    case 'crystal':
      return { w: 50, h: 24 }
    case 'button':
      return { w: 40, h: 24 }
    case 'led':
    case 'diode':
      return { w: 50, h: 24 }
    case 'resistor':
      return { w: 70, h: 20 }
    case 'capacitor':
      return { w: 34, h: 20 }
    default:
      return { w: 80, h: 60 }
  }
}

const HALF_SPAN: Partial<Record<ComponentKind, number>> = {
  resistor: 35,
  capacitor: 17,
  led: 25,
  diode: 25,
  crystal: 25,
  button: 20,
}

// Pins of a generic IC box on one side, in DRAWN top-to-bottom order: power
// pins at the TOP and ground pins at the BOTTOM (EDA convention) — a power
// pin's rail flag is an up-arrow from its stub, so a power pin mid-stack
// prints its arrow across the pin row above it (U1's 3.3V arrow sat on D7's
// wire). Stable within each rank. MUST be used by both the pin-position pass
// (compPinOffsets) and the shape render (ICBoxShape) or the in-box pin text
// mislabels the rows.
function boxSidePins(node: SchematicNode, side: 'left' | 'right'): SchematicPin[] {
  const rank = (p: SchematicPin) => {
    const t = (p.type || '').toLowerCase()
    if (t.includes('ground') || t === 'gnd') return 2
    if (t.includes('power')) return 0
    return 1
  }
  return node.pins
    .map((p, i) => [p, i] as const)
    .filter(([p]) => getPinSide(p) === side)
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1])
    .map(([p]) => p)
}

function compPinOffsets(
  node: SchematicNode,
  kind: ComponentKind,
  w: number,
  h: number,
): Map<string, Point> {
  const pins = new Map<string, Point>()
  const boxOffsets = () => {
    boxSidePins(node, 'left').forEach((p, i) =>
      pins.set(p.id, { x: -w / 2 - STUB, y: -h / 2 + PIN_PAD + i * PIN_PITCH }),
    )
    boxSidePins(node, 'right').forEach((p, i) =>
      pins.set(p.id, { x: w / 2 + STUB, y: -h / 2 + PIN_PAD + i * PIN_PITCH }),
    )
  }
  switch (kind) {
    case 'mcu':
    case 'sensor':
      boxOffsets()
      break
    case 'voltage_regulator': {
      const classic = classicVRegPins(node)
      // Non-classic pinout renders as a generic IC box, so the routed pin
      // positions must be the box's too — otherwise wires float off the body.
      if (!classic) {
        boxOffsets()
        break
      }
      pins.set(classic.inp.id, { x: -w / 2 - STUB, y: 0 })
      pins.set(classic.outp.id, { x: w / 2 + STUB, y: 0 })
      if (classic.gndp) pins.set(classic.gndp.id, { x: -w / 2 - STUB, y: 20 })
      break
    }
    case 'connector':
      node.pins.forEach((p, i) =>
        pins.set(p.id, { x: w / 2 + STUB, y: -h / 2 + 10 + i * PIN_PITCH }),
      )
      break
    case 'mosfet_n':
    case 'mosfet_p': {
      const gate =
        node.pins.find((p) => /gate/i.test(p.id) || /gate/i.test(p.label || '')) || node.pins[0]
      const drain =
        node.pins.find((p) => /drain/i.test(p.id) || /drain/i.test(p.label || '')) || node.pins[1]
      const source =
        node.pins.find((p) => /source/i.test(p.id) || /source/i.test(p.label || '')) || node.pins[2]
      if (gate) pins.set(gate.id, { x: -30, y: 0 })
      if (drain) pins.set(drain.id, { x: 10, y: -35 })
      if (source) pins.set(source.id, { x: 10, y: 35 })
      break
    }
    case 'led':
    case 'diode': {
      const a = node.pins.find((p) => /anode/i.test(p.id)) || node.pins[0]
      const k = node.pins.find((p) => /cathode/i.test(p.id)) || node.pins[1]
      if (a) pins.set(a.id, { x: -25, y: 0 })
      if (k) pins.set(k.id, { x: 25, y: 0 })
      break
    }
    case 'crystal':
    case 'button':
      if (node.pins[0]) pins.set(node.pins[0].id, { x: -(HALF_SPAN[kind] ?? 20), y: 0 })
      if (node.pins[1]) pins.set(node.pins[1].id, { x: HALF_SPAN[kind] ?? 20, y: 0 })
      break
    case 'resistor':
      if (node.pins[0]) pins.set(node.pins[0].id, { x: -35, y: 0 })
      if (node.pins[1]) pins.set(node.pins[1].id, { x: 35, y: 0 })
      break
    case 'capacitor':
      if (node.pins[0]) pins.set(node.pins[0].id, { x: -17, y: 0 })
      if (node.pins[1]) pins.set(node.pins[1].id, { x: 17, y: 0 })
      break
    default:
      boxOffsets()
  }
  return pins
}

// ─── Layout Engine ────────────────────────────────────────────────────────────

export function computeLayout(result: SchematicResult): LayoutData {
  // Rule 1 + Rule 5: drop non-electrical nodes (mechanical/structural) and
  // programming/debug interfaces, and prune connections to them, so neither ever
  // occupies the signal path. Nets left with <2 pins simply don't route.
  const omitIds = new Set(
    result.nodes.filter((n) => isProgrammingInterface(n) || !isElectrical(n)).map((n) => n.id),
  )
  const nodes = result.nodes.filter((n) => !omitIds.has(n.id))
  const nets =
    omitIds.size === 0
      ? result.nets
      : result.nets
          .map((net) => ({
            ...net,
            connections: net.connections.filter((c) => !omitIds.has(c.split('.')[0])),
          }))
          .filter((net) => net.connections.length > 0)
  logDuplicatePinLabels(nodes)
  const classified = nodes.map((n) => ({ node: n, kind: detectKind(n) }))
  const kindMap = new Map<string, ComponentKind>()
  for (const c of classified) kindMap.set(c.node.id, c.kind)

  // Detect LED series chains: MCU → resistor → LED → GND
  // Try BOTH LED pins — skip pins on power/ground nets (the cathode→GND path)
  const ledChainIds = new Set<string>()
  const ledChains: {
    led: (typeof classified)[0]
    res: (typeof classified)[0]
    mcuConn: string
    resPin1Id: string
    resPin2Id: string
  }[] = []
  for (const c of classified) {
    if (c.kind !== 'led') continue
    for (const ledPin of c.node.pins) {
      if (ledChainIds.has(c.node.id)) break
      const ledPinConn = `${c.node.id}.${ledPin.id}`
      const ledPinNet = nets.find((n) => n.connections.includes(ledPinConn))
      if (!ledPinNet || POWER_TYPES.has(ledPinNet.type.toLowerCase())) continue
      for (const rc of ledPinNet.connections) {
        if (rc === ledPinConn) continue
        const rNid = rc.split('.')[0]
        if (kindMap.get(rNid) !== 'resistor') continue
        const rNode = nodes.find((n) => n.id === rNid)
        if (!rNode || rNode.pins.length !== 2) continue
        const rPinId = rc.split('.')[1]
        const otherRPin = rNode.pins.find((p) => p.id !== rPinId)
        if (!otherRPin) continue
        const otherRConn = `${rNid}.${otherRPin.id}`
        const otherRNet = nets.find((n) => n.connections.includes(otherRConn))
        if (!otherRNet || POWER_TYPES.has(otherRNet.type.toLowerCase())) continue
        for (const mc of otherRNet.connections) {
          if (mc === otherRConn) continue
          if (kindMap.get(mc.split('.')[0]) !== 'mcu') continue
          ledChains.push({
            led: c,
            res: { node: rNode, kind: 'resistor' },
            mcuConn: mc,
            resPin1Id: otherRPin.id,
            resPin2Id: rPinId,
          })
          ledChainIds.add(c.node.id)
          ledChainIds.add(rNid)
          break
        }
        if (ledChainIds.has(c.node.id)) break
      }
    }
  }

  const passiveCandidates = classified.filter(
    (c) => INLINE_KINDS.has(c.kind) && !ledChainIds.has(c.node.id),
  )

  const zoneMap = new Map<string, Zone>()
  for (const c of classified) {
    if (!INLINE_KINDS.has(c.kind) && !ledChainIds.has(c.node.id)) {
      zoneMap.set(c.node.id, assignZone(c.kind, c.node, nets, zoneMap))
    }
  }

  // Detect MCU-adjacent crystals for special placement
  const mcuEntry = classified.find((c) => c.kind === 'mcu')
  const mcuAdjacentCrystalIds = new Set<string>()
  if (mcuEntry) {
    for (const c of classified) {
      if (c.kind !== 'crystal') continue
      const connToMCU = nets.some((n) => {
        const hasCrystal = n.connections.some((cn) => cn.startsWith(c.node.id + '.'))
        const hasMCU = n.connections.some((cn) => cn.split('.')[0] === mcuEntry.node.id)
        return hasCrystal && hasMCU
      })
      if (connToMCU) mcuAdjacentCrystalIds.add(c.node.id)
    }
  }

  // ── Phase 1: Place MCU as anchor ──────────────────────────────────────────

  const components: PlacedNode[] = []
  const pinPos = new Map<string, Point>()
  let mcuComp: PlacedNode | null = null
  const placedIds = new Set<string>()

  function registerPins(
    node: SchematicNode,
    kind: ComponentKind,
    cx: number,
    cy: number,
    w: number,
    h: number,
    rot?: number,
  ) {
    const offsets = compPinOffsets(node, kind, w, h)
    for (const [pid, off] of offsets) {
      // SVG rotate() is clockwise with y down: 90° maps (x,y)→(−y,x).
      const o = rot === 90 ? { x: -off.y, y: off.x } : rot === -90 ? { x: off.y, y: -off.x } : off
      pinPos.set(`${node.id}.${pid}`, { x: cx + o.x, y: cy + o.y })
    }
  }

  if (mcuEntry) {
    const dims = compDims(mcuEntry.node, 'mcu')
    const cx = MCU_X
    const cy = MCU_TOP_Y + dims.h / 2
    mcuComp = {
      node: mcuEntry.node,
      kind: 'mcu' as ComponentKind,
      zone: 'mcu' as Zone,
      cx,
      cy,
      w: dims.w,
      h: dims.h,
    }
    components.push(mcuComp)
    registerPins(mcuEntry.node, 'mcu', cx, cy, dims.w, dims.h)
    placedIds.add(mcuEntry.node.id)
  }

  // ── Phase 2: Place components connected to MCU pins ───────────────────────

  if (mcuComp) {
    const targetInfo = new Map<string, { pinYs: number[]; side: 'left' | 'right' }>()

    for (const pin of mcuComp.node.pins) {
      const pinConn = `${mcuComp.node.id}.${pin.id}`
      const pinPt = pinPos.get(pinConn)
      if (!pinPt) continue

      const net = nets.find((n) =>
        n.connections.some((c) => c === pinConn || c.toLowerCase() === pinConn.toLowerCase()),
      )
      if (!net || POWER_TYPES.has(net.type.toLowerCase())) continue

      const side = getPinSide(pin)

      for (const conn of net.connections) {
        const nid = conn.split('.')[0]
        if (nid === mcuComp.node.id || ledChainIds.has(nid) || mcuAdjacentCrystalIds.has(nid))
          continue
        const nk = kindMap.get(nid)
        if (!nk || INLINE_KINDS.has(nk) || ['vcc', 'gnd', 'power_flag'].includes(nk)) continue

        if (!targetInfo.has(nid)) targetInfo.set(nid, { pinYs: [], side })
        targetInfo.get(nid)!.pinYs.push(pinPt.y)
      }

      for (const conn of net.connections) {
        const nid = conn.split('.')[0]
        if (nid === mcuComp.node.id || ledChainIds.has(nid)) continue
        const nk = kindMap.get(nid)
        if (nk !== 'resistor' && nk !== 'capacitor') continue

        const passiveNode = nodes.find((n) => n.id === nid)
        if (!passiveNode || passiveNode.pins.length !== 2) continue

        const passivePinId = conn.split('.')[1]
        const otherPin = passiveNode.pins.find((p) => p.id !== passivePinId)
        if (!otherPin) continue

        const otherNet = nets.find((n) => n.connections.includes(`${nid}.${otherPin.id}`))
        if (!otherNet || POWER_TYPES.has(otherNet.type.toLowerCase())) continue

        for (const conn2 of otherNet.connections) {
          const nid2 = conn2.split('.')[0]
          if (
            nid2 === nid ||
            nid2 === mcuComp.node.id ||
            ledChainIds.has(nid2) ||
            mcuAdjacentCrystalIds.has(nid2)
          )
            continue
          const nk2 = kindMap.get(nid2)
          if (!nk2 || INLINE_KINDS.has(nk2) || ['vcc', 'gnd', 'power_flag', 'mcu'].includes(nk2))
            continue

          if (!targetInfo.has(nid2)) targetInfo.set(nid2, { pinYs: [], side })
          targetInfo.get(nid2)!.pinYs.push(pinPt.y)
        }
      }
    }

    // Place right-side connected components
    const rightTargets = [...targetInfo.entries()]
      .filter(([_, t]) => t.side === 'right')
      .sort((a, b) => {
        const aY = a[1].pinYs.reduce((s, y) => s + y, 0) / a[1].pinYs.length
        const bY = b[1].pinYs.reduce((s, y) => s + y, 0) / b[1].pinYs.length
        return aY - bY
      })

    const rightColumnX = mcuComp.cx + mcuComp.w / 2 + STUB + WIRE_GAP
    for (const [targetId, info] of rightTargets) {
      if (placedIds.has(targetId)) continue
      const entry = classified.find((c) => c.node.id === targetId)
      if (!entry) continue

      const dims = compDims(entry.node, entry.kind)
      const avgY = info.pinYs.reduce((s, y) => s + y, 0) / info.pinYs.length
      const zone = zoneMap.get(targetId) || ('sensors' as Zone)

      components.push({
        node: entry.node,
        kind: entry.kind,
        zone,
        cx: rightColumnX,
        cy: avgY,
        w: dims.w,
        h: dims.h,
      })
      registerPins(entry.node, entry.kind, rightColumnX, avgY, dims.w, dims.h)
      placedIds.add(targetId)
    }

    // Resolve right-side vertical overlaps
    const rightComps = components.filter(
      (c) => c.node.id !== mcuComp!.node.id && c.cx > mcuComp!.cx,
    )
    rightComps.sort((a, b) => a.cy - b.cy)
    for (let i = 1; i < rightComps.length; i++) {
      const prev = rightComps[i - 1]
      const curr = rightComps[i]
      const minCy = prev.cy + prev.h / 2 + MIN_VERT_MARGIN + curr.h / 2
      if (curr.cy < minCy) {
        curr.cy = minCy
        registerPins(curr.node, curr.kind, curr.cx, curr.cy, curr.w, curr.h)
      }
    }

    // Place left-side connected components (non-power)
    const leftTargets = [...targetInfo.entries()]
      .filter(([id, t]) => t.side === 'left' && zoneMap.get(id) !== 'power')
      .sort((a, b) => {
        const aY = a[1].pinYs.reduce((s, y) => s + y, 0) / a[1].pinYs.length
        const bY = b[1].pinYs.reduce((s, y) => s + y, 0) / b[1].pinYs.length
        return aY - bY
      })

    const leftConnX = mcuComp.cx - mcuComp.w / 2 - STUB - 60
    for (const [targetId, info] of leftTargets) {
      if (placedIds.has(targetId)) continue
      const entry = classified.find((c) => c.node.id === targetId)
      if (!entry) continue

      const dims = compDims(entry.node, entry.kind)
      const avgY = info.pinYs.reduce((s, y) => s + y, 0) / info.pinYs.length
      const zone = zoneMap.get(targetId) || ('sensors' as Zone)

      components.push({
        node: entry.node,
        kind: entry.kind,
        zone,
        cx: leftConnX,
        cy: avgY,
        w: dims.w,
        h: dims.h,
      })
      registerPins(entry.node, entry.kind, leftConnX, avgY, dims.w, dims.h)
      placedIds.add(targetId)
    }
  }

  // ── Phase 3: Place crystals adjacent to MCU ───────────────────────────────

  for (const crystalId of mcuAdjacentCrystalIds) {
    const c = classified.find((cc) => cc.node.id === crystalId)
    if (!c || !mcuComp) continue
    const crystalNets = nets.filter((n) =>
      n.connections.some((cn) => cn.startsWith(c.node.id + '.')),
    )
    const mcuPinYs: number[] = []
    let mcuPinSide: 'left' | 'right' = 'right'
    for (const net of crystalNets) {
      for (const conn of net.connections) {
        if (conn.startsWith(mcuComp.node.id + '.')) {
          const pt = pinPos.get(conn)
          if (pt) {
            mcuPinYs.push(pt.y)
            mcuPinSide = pt.x < mcuComp.cx ? 'left' : 'right'
          }
        }
      }
    }
    const dims = compDims(c.node, c.kind)
    const avgY =
      mcuPinYs.length > 0 ? mcuPinYs.reduce((s, y) => s + y, 0) / mcuPinYs.length : mcuComp.cy
    const cx =
      mcuPinSide === 'right'
        ? mcuComp.cx + mcuComp.w / 2 + STUB + 75
        : mcuComp.cx - mcuComp.w / 2 - STUB - 75
    const comp: PlacedNode = {
      node: c.node,
      kind: c.kind,
      zone: 'sensors' as Zone,
      cx,
      cy: avgY,
      w: dims.w,
      h: dims.h,
    }
    components.push(comp)
    registerPins(c.node, c.kind, cx, avgY, dims.w, dims.h)
    placedIds.add(c.node.id)
  }

  // ── Phase 4: Place power components on the left ───────────────────────────

  let powerY = MCU_TOP_Y
  for (const c of classified) {
    if (placedIds.has(c.node.id) || ledChainIds.has(c.node.id)) continue
    if (INLINE_KINDS.has(c.kind)) continue
    const zone = zoneMap.get(c.node.id)
    if (zone !== 'power') continue

    const dims = compDims(c.node, c.kind)
    components.push({
      node: c.node,
      kind: c.kind,
      zone: 'power',
      cx: POWER_X,
      cy: powerY + dims.h / 2,
      w: dims.w,
      h: dims.h,
    })
    registerPins(c.node, c.kind, POWER_X, powerY + dims.h / 2, dims.w, dims.h)
    placedIds.add(c.node.id)
    // Gap must hold the upper part's value label (~18px below it) and the lower
    // part's ref label (~24px above it); a 40px gap let those bands collide and
    // pushed wide value labels (e.g. a regulator's "AMS1117-3.3") off down the
    // column.
    powerY += dims.h + 56
  }

  // ── Phase 5: Place remaining unplaced non-passive components ──────────────

  // Start below EVERYTHING placed so far — starting at the MCU's bottom stacked
  // remaining components straight onto the right-column components.
  let remainingY = Math.max(powerY, MCU_TOP_Y, ...components.map((c) => c.cy + c.h / 2 + 40))
  for (const c of classified) {
    if (
      placedIds.has(c.node.id) ||
      ledChainIds.has(c.node.id) ||
      mcuAdjacentCrystalIds.has(c.node.id)
    )
      continue
    if (INLINE_KINDS.has(c.kind)) continue

    const dims = compDims(c.node, c.kind)
    const zone = zoneMap.get(c.node.id) || ('sensors' as Zone)
    const cx = mcuComp ? mcuComp.cx + mcuComp.w / 2 + STUB + WIRE_GAP : 300
    components.push({
      node: c.node,
      kind: c.kind,
      zone,
      cx,
      cy: remainingY + dims.h / 2,
      w: dims.w,
      h: dims.h,
    })
    registerPins(c.node, c.kind, cx, remainingY + dims.h / 2, dims.w, dims.h)
    placedIds.add(c.node.id)
    remainingY += dims.h + SPACING
  }

  // Register label-based pin aliases for all placed components. Track the
  // alias→base pairs so they can be refreshed after components move.
  const aliasPairs: Array<[string, string]> = []
  function registerAliases() {
    for (const comp of components) {
      for (const pin of comp.node.pins) {
        if (pin.label && pin.label !== pin.id) {
          const base = `${comp.node.id}.${pin.id}`
          const alias = `${comp.node.id}.${pin.label}`
          const pt = pinPos.get(base)
          if (pt && !pinPos.has(alias)) {
            pinPos.set(alias, pt)
            aliasPairs.push([alias, base])
          }
        }
      }
    }
  }
  registerAliases()

  const pinPosLC = new Map<string, Point>()
  for (const [k, v] of pinPos) pinPosLC.set(k.toLowerCase(), v)

  // Re-point aliases at the (possibly moved) base pins and rebuild the
  // lowercase index — registerPins only writes the exact-case map.
  function refreshPinIndexes() {
    registerAliases()
    for (const [alias, base] of aliasPairs) {
      const pt = pinPos.get(base)
      if (pt) pinPos.set(alias, pt)
    }
    pinPosLC.clear()
    for (const [k, v] of pinPos) pinPosLC.set(k.toLowerCase(), v)
  }
  const getPin = (c: string): Point | undefined => pinPos.get(c) ?? pinPosLC.get(c.toLowerCase())
  const setPin = (c: string, p: Point) => {
    pinPos.set(c, p)
    pinPosLC.set(c.toLowerCase(), p)
  }

  const inlinePassives: InlinePassive[] = []
  const placedPassiveIds = new Set<string>()
  const powerStubs: PowerStub[] = []

  function findNetForConn(conn: string): SchematicNet | undefined {
    return nets.find((n) =>
      n.connections.some((c) => c === conn || c.toLowerCase() === conn.toLowerCase()),
    )
  }

  // ── Phase 2c: Place LED chains inline from MCU pins ─────────────────────

  let chainIdx = 0
  for (const chain of ledChains) {
    const mcuPt = getPin(chain.mcuConn)
    if (!mcuPt || !mcuComp) continue
    const resCy = mcuPt.y
    // Resistor pin1 (MCU side) at MCU_pin + 20, pin2 at MCU_pin + 90.
    // Alternate chains stagger 44px right: two chains on adjacent pin rows
    // (24px apart) put their resistors at identical x otherwise, and the
    // ref/value text rows between them can never fit.
    const stag = (chainIdx++ % 2) * 44
    const resPin1X = mcuPt.x + 20 + stag
    const resPin2X = mcuPt.x + 90 + stag
    const resCx = (resPin1X + resPin2X) / 2
    setPin(`${chain.res.node.id}.${chain.resPin1Id}`, { x: resPin1X, y: resCy })
    setPin(`${chain.res.node.id}.${chain.resPin2Id}`, { x: resPin2X, y: resCy })
    inlinePassives.push({
      node: chain.res.node,
      kind: 'resistor',
      cx: resCx,
      cy: resCy,
      vertical: false,
      powerEnd: null,
      powerType: null,
      powerLabel: '',
      color: WIRE_SIG,
    })
    placedPassiveIds.add(chain.res.node.id)
    // LED anode at resistor_pin2 + 20, cathode 50px further
    const ledAnodeX = resPin2X + 20
    const ledCx = ledAnodeX + 25
    const ledCy = resCy
    const ledDims = compDims(chain.led.node, chain.led.kind)
    components.push({
      node: chain.led.node,
      kind: chain.led.kind,
      zone: 'actuators',
      cx: ledCx,
      cy: ledCy,
      w: ledDims.w,
      h: ledDims.h,
    })
    registerPins(chain.led.node, chain.led.kind, ledCx, ledCy, ledDims.w, ledDims.h)
  }

  // ── Phase 2d: Relocate flyback diodes parallel to their protected component ──

  const flybackIds = new Set<string>()
  for (const c of classified) {
    if (c.kind !== 'diode' || flybackIds.has(c.node.id) || ledChainIds.has(c.node.id)) continue
    if (c.node.pins.length !== 2) continue
    const [dp1, dp2] = c.node.pins
    const dn1 = findNetForConn(`${c.node.id}.${dp1.id}`)
    const dn2 = findNetForConn(`${c.node.id}.${dp2.id}`)
    if (!dn1 || !dn2) continue
    // The diode sits across whatever component BOTH its pins connect to. When
    // several qualify (e.g. a motor AND its driver both span OUT1/OUT2), the
    // protected part is the 2-terminal inductive load, not the multi-pin IC —
    // so pick the common node with the FEWEST pins. This puts a flyback/
    // protection diode on the wire across the load it guards, never beside an
    // unrelated driver or at a power rail.
    const common = [...new Set(dn1.connections.map((cn) => cn.split('.')[0]))].filter(
      (nid) =>
        nid !== c.node.id &&
        !(kindMap.get(nid) && INLINE_KINDS.has(kindMap.get(nid)!)) &&
        dn2.connections.some((cn2) => cn2.split('.')[0] === nid) &&
        components.some((comp) => comp.node.id === nid),
    )
    if (common.length === 0) continue
    const targetId = common.sort((a, b) => {
      const pa = nodes.find((n) => n.id === a)?.pins.length ?? 99
      const pb = nodes.find((n) => n.id === b)?.pins.length ?? 99
      return pa - pb
    })[0]
    const target = components.find((comp) => comp.node.id === targetId)!
    const existing = components.find((comp) => comp.node.id === c.node.id)
    if (!existing) continue
    // Dock on the side of the target where the pins it bridges actually are —
    // a relay-coil flyback parked beside the CONTACT pins reads as protection
    // across the contacts. Prefer a spot ABOVE the bridged pins: the mid band
    // on that side belongs to the switching transistor (Phase 2d3 docks it at
    // target.cy later and skips if the spot is taken).
    const bridgedOf = (net: SchematicNet): Point[] =>
      net.connections
        .filter((cn) => cn.split('.')[0] === targetId)
        .map((cn) => getPin(cn))
        .filter((p): p is Point => !!p)
    const b1 = bridgedOf(dn1),
      b2 = bridgedOf(dn2)
    const bridged = [...b1, ...b2]
    const meanX = bridged.length ? bridged.reduce((a, p) => a + p.x, 0) / bridged.length : target.cx
    const side = Math.abs(meanX - target.cx) > 10 ? Math.sign(meanX - target.cx) : 1
    const pinTopY = bridged.length ? Math.min(...bridged.map((p) => p.y)) : target.cy
    const pinBotY = bridged.length ? Math.max(...bridged.map((p) => p.y)) : target.cy
    const midY = (pinTopY + pinBotY) / 2
    // Orientation: a flyback ACROSS vertically-stacked pins (a coil's COIL+/-,
    // a pump connector's V+/V-) reads as protection only when drawn parallel
    // to them — vertical, right beside the pins, so its taps are two short
    // horizontal runs instead of a rectangular loop around the part.
    const spanX = bridged.length
      ? Math.max(...bridged.map((p) => p.x)) - Math.min(...bridged.map((p) => p.x))
      : 0
    const vert = bridged.length > 0 && pinBotY - pinTopY >= spanX
    if (vert) {
      existing.w = 24
      existing.h = 50
    }
    const dockX = target.cx + side * (target.w / 2 + 34 + existing.w / 2)
    // A 2-pin load's flank is free real estate — sit level with its pins. A
    // multi-pin target (relay module) keeps the old order: the mid band on its
    // gate-facing side belongs to the switching transistor (Phase 2d3).
    const targetPins = nodes.find((n) => n.id === targetId)?.pins.length ?? 9
    const yCands =
      vert && targetPins <= 2
        ? [midY, pinTopY - 76, pinBotY + 76, target.cy]
        : [pinTopY - 76, pinBotY + 76, target.cy]
    const clashAt = (x: number, y: number) =>
      components.some(
        (o) =>
          o !== existing &&
          Math.abs(o.cx - x) < (o.w + existing.w) / 2 + 24 &&
          Math.abs(o.cy - y) < (o.h + existing.h) / 2 + 28,
      )
    const dockY = yCands.find((y) => !clashAt(dockX, y))
    if (dockY !== undefined) {
      existing.cx = dockX
      existing.cy = dockY
    } else if (vert && !clashAt(target.cx + target.w / 2 + 34 + existing.w / 2, target.cy)) {
      existing.cx = target.cx + target.w / 2 + 34 + existing.w / 2
      existing.cy = target.cy
    } else {
      // pin side full — old behavior (right of the target, de-overlap cleans up)
      existing.w = 50
      existing.h = 24
      existing.cx = target.cx + target.w / 2 + 60
      existing.cy = target.cy
    }
    existing.zone = target.zone
    if (existing.w === 24) {
      // Vertical: rotate the symbol so each pin lands on ITS net's bridged
      // pin row — anode toward the anode-net side so the arrow reads correctly.
      // (compPinOffsets puts the anode at −x; rotate(90) sends it to the top.)
      const aPin = c.node.pins.find((p) => /anode/i.test(p.id)) || c.node.pins[0]
      const netOf = (p: SchematicPin) => (p === dp1 ? dn1 : dn2)
      const yOf = (net: SchematicNet) => {
        const pts = net === dn1 ? b1 : b2
        return pts.length ? pts.reduce((a, p) => a + p.y, 0) / pts.length : existing.cy
      }
      const otherNet = netOf(aPin) === dn1 ? dn2 : dn1
      const anodeTop = yOf(netOf(aPin)) <= yOf(otherNet)
      existing.rot = anodeTop ? 90 : -90
    } else {
      existing.rot = undefined
    }
    registerPins(c.node, c.kind, existing.cx, existing.cy, existing.w, existing.h, existing.rot)
    flybackIds.add(c.node.id)
  }

  // ── Phase 2d2: Horizontal adjacency (Rule 4) ─────────────────────────────
  // Two directly-connected non-passive parts (driver→motor, regulator→MCU)
  // should read side-by-side, not stacked far apart. For each placed non-passive
  // with a single non-passive downstream neighbour sitting >120px away
  // vertically, pull that neighbour onto the parent's band (just to its right)
  // when the spot is clear. The MCU stays the anchor. De-overlap below cleans up.
  {
    const isNonPassive = (id: string) => {
      const k = kindMap.get(id)
      return !!k && !INLINE_KINDS.has(k)
    }
    const mcuId = mcuComp?.node.id
    for (const parent of components) {
      if (parent.node.id === mcuId) continue
      const neighbours = new Set<string>()
      for (const net of nets) {
        if (POWER_TYPES.has(net.type.toLowerCase())) continue
        if (!net.connections.some((c) => c.split('.')[0] === parent.node.id)) continue
        for (const conn of net.connections) {
          const nid = conn.split('.')[0]
          if (nid !== parent.node.id && nid !== mcuId && isNonPassive(nid) && !ledChainIds.has(nid))
            neighbours.add(nid)
        }
      }
      if (neighbours.size !== 1) continue // only a clean single-downstream chain
      const child = components.find((c) => c.node.id === [...neighbours][0])
      if (!child || child.node.id === mcuId || ledChainIds.has(child.node.id)) continue
      if (Math.abs(child.cy - parent.cy) <= 120) continue // already on the band
      const nx = parent.cx + parent.w / 2 + 60 + child.w / 2
      const ny = parent.cy
      const clash = components.some(
        (c) =>
          c !== child &&
          c !== parent &&
          Math.abs(c.cx - nx) < (c.w + child.w) / 2 + 24 &&
          Math.abs(c.cy - ny) < (c.h + child.h) / 2 + 28,
      )
      if (clash) continue
      child.cx = nx
      child.cy = ny
      registerPins(child.node, child.kind, child.cx, child.cy, child.w, child.h, child.rot)
    }
  }

  // ── Phase 2d3: Dock a switching transistor beside the load it drives ──────
  // A gate-driven MOSFET whose drain reaches a relay coil / motor / actuator
  // belongs beside that load, not wedged in the big-IC column at the height of
  // its gate resistor (where its long ref/value labels + gate pill collide with
  // the ICs above and below). Mirrors the flyback relocation (Phase 2d): find
  // the load on the drain net — an explicit relay/motor/coil if present, else the
  // multi-pin part it switches (its flyback diode also rides this net, so skip
  // diodes) — and dock the transistor on the load's gate-facing (left) side.
  // De-overlap (2e) cleans up any residual clash.
  {
    const LOAD_RX =
      /relay|motor|pump|solenoid|valve|coil|fan|actuator|\bload\b|heater|buzzer|speaker/i
    for (const t of components) {
      if (t.kind !== 'mosfet_n' && t.kind !== 'mosfet_p') continue
      const pins = t.node.pins
      const gate = pins.find((p) => /gate/i.test(p.id) || /gate/i.test(p.label || '')) || pins[0]
      const drain = pins.find((p) => /drain/i.test(p.id) || /drain/i.test(p.label || '')) || pins[1]
      if (!drain) continue
      const drainNet = findNetForConn(`${t.node.id}.${drain.id}`)
      if (!drainNet || POWER_TYPES.has(drainNet.type.toLowerCase())) continue
      const gateNetId = gate ? findNetForConn(`${t.node.id}.${gate.id}`)?.id : undefined
      if (drainNet.id === gateNetId) continue
      const cands = [...new Set(drainNet.connections.map((c) => c.split('.')[0]))]
        .filter((id) => id !== t.node.id)
        .map((id) => components.find((c) => c.node.id === id))
        .filter(
          (c): c is PlacedNode =>
            !!c &&
            !INLINE_KINDS.has(c.kind) &&
            c.kind !== 'diode' &&
            c.kind !== 'mosfet_n' &&
            c.kind !== 'mosfet_p' &&
            c.node.id !== mcuComp?.node.id,
        )
      if (cands.length === 0) continue
      const load = cands.sort((a, b) => {
        const al = LOAD_RX.test(a.node.label || '') ? 0 : 1
        const bl = LOAD_RX.test(b.node.label || '') ? 0 : 1
        if (al !== bl) return al - bl
        return b.node.pins.length - a.node.pins.length
      })[0]
      // Already docked beside the load? leave it.
      if (Math.abs(t.cy - load.cy) < 60 && Math.abs(t.cx - load.cx) < load.w / 2 + t.w / 2 + 80)
        continue
      const nx = load.cx - load.w / 2 - 46 - t.w / 2
      const ny = load.cy
      const clash = components.some(
        (c) =>
          c !== t &&
          Math.abs(c.cx - nx) < (c.w + t.w) / 2 + 24 &&
          Math.abs(c.cy - ny) < (c.h + t.h) / 2 + 28,
      )
      if (clash) continue
      t.cx = nx
      t.cy = ny
      t.zone = load.zone
      registerPins(t.node, t.kind, t.cx, t.cy, t.w, t.h)
    }
  }

  // ── Phase 2e: Global component de-overlap ────────────────────────────────
  // The per-phase placements (right column, left column, crystals, LED chains,
  // power column, remaining) never check against each other, so bodies stack.
  // Push the movable one of every overlapping pair downward until stable. The
  // MCU (the anchor) and inline LED chains (pinned to MCU pin rows) stay put.
  {
    const fixedIds = new Set<string>()
    if (mcuComp) fixedIds.add(mcuComp.node.id)
    for (const ch of ledChains) fixedIds.add(ch.led.node.id)
    // Vertical margin must clear BOTH stacked parts' label bands: the upper
    // part's value label sits ~18px below its body, the lower part's ref label
    // ~24px above its body, so anything under ~44px lets those two text rows
    // collide. 46 gives them room without inflating the page (aspect stays wide).
    const MX = 30,
      MY = 46
    // LED-chain resistors are pinned to their MCU pin row (they're inline
    // passives, not components, so the pairwise loop below never sees them) —
    // treat each as a fixed anchor that pushes overlapping components away,
    // exactly like the chain's LED. A crystal docked beside the MCU otherwise
    // lands on the chain resistor's row.
    const chainResAnchors = inlinePassives.map((ip) => ({ cx: ip.cx, cy: ip.cy, w: 80, h: 24 }))
    for (let iter = 0; iter < 30; iter++) {
      let movedAny = false
      const sorted = [...components].sort((a, b) => a.cy - b.cy)
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          const a = sorted[i],
            b = sorted[j]
          const xOver = Math.abs(a.cx - b.cx) < (a.w + b.w) / 2 + MX
          const yOver = Math.abs(a.cy - b.cy) < (a.h + b.h) / 2 + MY
          if (!xOver || !yOver) continue
          const mover = !fixedIds.has(b.node.id) ? b : !fixedIds.has(a.node.id) ? a : null
          if (!mover) continue
          const anchor = mover === b ? a : b
          mover.cy = anchor.cy + (anchor.h + mover.h) / 2 + MY
          registerPins(mover.node, mover.kind, mover.cx, mover.cy, mover.w, mover.h, mover.rot)
          movedAny = true
        }
      }
      for (const comp of components) {
        if (fixedIds.has(comp.node.id)) continue
        for (const ra of chainResAnchors) {
          const xOver = Math.abs(comp.cx - ra.cx) < (comp.w + ra.w) / 2 + MX
          const yOver = Math.abs(comp.cy - ra.cy) < (comp.h + ra.h) / 2 + MY
          if (!xOver || !yOver) continue
          comp.cy = ra.cy + (ra.h + comp.h) / 2 + MY
          registerPins(comp.node, comp.kind, comp.cx, comp.cy, comp.w, comp.h, comp.rot)
          movedAny = true
        }
      }
      if (!movedAny) break
    }
    refreshPinIndexes()
  }

  // Occupied-space tracking for passive placement: components (with stub
  // clearance) reserve space; each placed passive reserves its own footprint.
  type Rect = { x: number; y: number; w: number; h: number }
  const occupied: Rect[] = components.map((c) => ({
    x: c.cx - c.w / 2 - STUB,
    y: c.cy - c.h / 2,
    w: c.w + 2 * STUB,
    h: c.h,
  }))
  for (const ip of inlinePassives) {
    occupied.push({ x: ip.cx - 40, y: ip.cy - 12, w: 80, h: 24 }) // LED-chain resistors
  }
  // Clearance reserved around every placed passive. Set above the label band so
  // adjacent passives (and the synthesized MOSFET-driver cluster especially)
  // don't end up 6px apart with their ref/value labels touching.
  const PASSIVE_GAP = 18
  const rectsClash = (r: Rect) =>
    occupied.some(
      (o) =>
        r.x < o.x + o.w + PASSIVE_GAP &&
        o.x < r.x + r.w + PASSIVE_GAP &&
        r.y < o.y + o.h + PASSIVE_GAP &&
        o.y < r.y + r.h + PASSIVE_GAP,
    )
  // Slide a passive footprint along each direction in turn until it stops
  // clashing, then reserve it. A single slide direction dead-ends when a row
  // of bodies blocks the whole path (pull-ups marched across the MCU into the
  // power column); later directions are the escape hatch.
  // Probe variant: returns null instead of reserving the clashing start spot,
  // so a caller can chain fallback anchors (decoupling caps try the IC's far
  // side, then below the IC) without leaking reservations for spots not used.
  function tryFindFree(
    cx: number,
    cy: number,
    w: number,
    h: number,
    dirs: Array<[number, number]>,
    maxSteps = 12,
  ): Point | null {
    for (const [dx, dy] of dirs) {
      let x = cx,
        y = cy
      for (let i = 0; i < maxSteps; i++) {
        if (!rectsClash({ x: x - w / 2, y: y - h / 2, w, h })) {
          occupied.push({ x: x - w / 2, y: y - h / 2, w, h })
          return { x, y }
        }
        x += dx
        y += dy
      }
    }
    return null
  }
  function findFree(
    cx: number,
    cy: number,
    w: number,
    h: number,
    dirs: Array<[number, number]>,
    maxSteps = 12,
  ): Point {
    const found = tryFindFree(cx, cy, w, h, dirs, maxSteps)
    if (found) return found
    // The caller's preferred directions are exhausted: rather than reserving
    // the clashing home spot (two symbols printed on top of each other), march
    // outward in all 8 directions until something clears. A passive drifting
    // further than ideal is a soft cost; an overlapping body is a hard one.
    const rescue = tryFindFree(
      cx,
      cy,
      w,
      h,
      [
        [0, 30],
        [0, -30],
        [30, 0],
        [-30, 0],
        [30, 30],
        [-30, 30],
        [30, -30],
        [-30, -30],
      ],
      40,
    )
    if (rescue) return rescue
    occupied.push({ x: cx - w / 2, y: cy - h / 2, w, h })
    return { x: cx, y: cy }
  }
  // Vertical-passive variant: the ref designator renders as a text band beside
  // the symbol (LEFT by default; label creation flips it RIGHT when the left is
  // walled), and a long semantic ref (C_XTAL1_LOAD, R_RELAY_PD_U4) needs that
  // band clear of sibling bodies — no label pass can shrink a refdes. So
  // reserve the band with the footprint: probe a rect widened toward `side`,
  // then draw the symbol at the rect's other portion.
  function tryFindFreeV(
    id: string,
    cx: number,
    cy: number,
    w: number,
    h: number,
    dirs: Array<[number, number]>,
    maxSteps = 12,
    side: -1 | 1 = -1,
  ): Point | null {
    const band = Math.max(0, id.length * 5.5 - 16)
    const spot = tryFindFree(cx + (side * band) / 2, cy, w + band, h, dirs, maxSteps)
    return spot ? { x: spot.x - (side * band) / 2, y: spot.y } : null
  }
  function findFreeV(
    id: string,
    cx: number,
    cy: number,
    w: number,
    h: number,
    dirs: Array<[number, number]>,
    maxSteps = 12,
    side: -1 | 1 = -1,
  ): Point {
    const band = Math.max(0, id.length * 5.5 - 16)
    const spot = findFree(cx + (side * band) / 2, cy, w + band, h, dirs, maxSteps)
    return { x: spot.x - (side * band) / 2, y: spot.y }
  }

  // ── Phase 3: Context-aware passive placement ─────────────────────────────

  function detectRole(node: SchematicNode): PassiveRole {
    const [p1, p2] = node.pins
    if (!p1 || !p2) return 'unknown'
    const n1 = findNetForConn(`${node.id}.${p1.id}`)
    const n2 = findNetForConn(`${node.id}.${p2.id}`)
    if (!n1 || !n2) return 'unknown'
    const pw1 = POWER_TYPES.has(n1.type.toLowerCase())
    const pw2 = POWER_TYPES.has(n2.type.toLowerCase())
    if (pw1 && pw2) return 'decoupling'
    if (pw1 || pw2) {
      const sigNet = pw1 ? n2 : n1
      for (const cn of sigNet.connections) {
        if (cn.startsWith(node.id + '.')) continue
        if (kindMap.get(cn.split('.')[0]) === 'crystal') return 'crystal-load'
      }
      const pwNet = pw1 ? n1 : n2
      return pwNet.type.toLowerCase() === 'ground' || pwNet.type.toLowerCase() === 'gnd'
        ? 'pull-down'
        : 'pull-up'
    }
    return 'series'
  }

  function findSigAnchor(
    sigNet: SchematicNet,
    excludeId: string,
    preferKind?: ComponentKind,
  ): { pt: Point; conn: string } | null {
    if (preferKind) {
      for (const cn of sigNet.connections) {
        const nid = cn.split('.')[0]
        if (nid === excludeId) continue
        if (kindMap.get(nid) === preferKind) {
          const pt = getPin(cn)
          if (pt) return { pt, conn: cn }
        }
      }
    }
    for (const cn of sigNet.connections) {
      if (cn.startsWith(excludeId + '.')) continue
      const pt = getPin(cn)
      if (pt) return { pt, conn: cn }
    }
    return null
  }

  // A 2-pin passive whose two nets BOTH touch a single component (a flyback/
  // snubber across one load/coil) should span that component's two terminals —
  // not fall through to the generic 'series' anchor logic, which picks each net's
  // first pin and parks the passive beside whatever upstream driver shares the
  // net. Returns the common component (the fewest-pin one = the 2-terminal load,
  // never a multi-pin driver/IC) and the two of its pins the passive bridges.
  function findSpanTarget(
    passiveId: string,
    n1: SchematicNet,
    n2: SchematicNet,
  ): { comp: PlacedNode; pa: Point; pb: Point } | null {
    const first = new Map<string, string>() // component id -> its first resolvable conn on n1
    for (const cn of n1.connections) {
      const nid = cn.split('.')[0]
      if (nid !== passiveId && getPin(cn) && !first.has(nid)) first.set(nid, cn)
    }
    let best: { comp: PlacedNode; pa: Point; pb: Point; pins: number } | null = null
    for (const cn of n2.connections) {
      const nid = cn.split('.')[0]
      if (nid === passiveId || !first.has(nid)) continue
      const c1 = first.get(nid)!
      if (c1 === cn) continue // must bridge two DIFFERENT pins of the component
      const comp = components.find((c) => c.node.id === nid)
      if (!comp) continue
      const pa = getPin(c1),
        pb = getPin(cn)
      if (!pa || !pb) continue
      const pins = comp.node.pins.length
      if (!best || pins < best.pins) best = { comp, pa, pb, pins }
    }
    return best ? { comp: best.comp, pa: best.pa, pb: best.pb } : null
  }

  const decoupPerComp = new Map<string, number>()
  const pullUpOffsets = new Map<string, number>()

  for (let pass = 0; pass < 4; pass++) {
    for (const c of passiveCandidates) {
      if (placedPassiveIds.has(c.node.id)) continue
      if (c.node.pins.length !== 2) continue

      const [p1, p2] = c.node.pins
      const conn1 = `${c.node.id}.${p1.id}`
      const conn2 = `${c.node.id}.${p2.id}`
      const net1 = findNetForConn(conn1)
      const net2 = findNetForConn(conn2)
      if (!net1 || !net2) continue

      const role = detectRole(c.node)
      const pw1 = POWER_TYPES.has(net1.type.toLowerCase())

      switch (role) {
        case 'decoupling': {
          let targetComp: PlacedNode | null = null
          // Completion-rule caps encode their IC in the ID (C_DECOUP_U1) — without
          // this, candidate order pairs U1's cap with whatever shares its rail.
          const idHint = /^C_DECOUP_(.+)$/i.exec(c.node.id)?.[1]
          if (idHint) {
            targetComp =
              components.find((comp) => comp.node.id.toLowerCase() === idHint.toLowerCase()) ?? null
          }
          const labelHint = targetComp ? null : c.node.label.match(/\(([^)]+)\)/i)
          if (labelHint) {
            const hint = labelHint[1].toLowerCase()
            // Resolve by id, label substring, or component KIND — netlists hint
            // by role too ("(MCU)" for a part labeled "Maker UNO RP2040").
            // Prefer box-like ICs: "(Relay)" must pair with the relay module,
            // not the MOSFET labeled "…(relay driver)" that happens to sort
            // first — a cap docked under a transistor prints its flag label on
            // the transistor body.
            const hintMatch = (comp: PlacedNode) =>
              comp.node.label.toLowerCase().includes(hint) ||
              comp.node.id.toLowerCase() === hint ||
              (kindMap.get(comp.node.id) || '').replace(/_/g, ' ').includes(hint)
            const NOT_IC = new Set(['mosfet_n', 'mosfet_p', 'diode', 'led', 'crystal', 'button'])
            targetComp =
              components.find((comp) => !NOT_IC.has(comp.kind) && hintMatch(comp)) ??
              components.find(hintMatch) ??
              null
          }
          if (!targetComp) {
            const candidateIds: string[] = []
            for (const net of [net1, net2]) {
              if (!net) continue
              for (const cn of net.connections) {
                const nid = cn.split('.')[0]
                if (nid === c.node.id) continue
                const nk = kindMap.get(nid)
                if (nk && !INLINE_KINDS.has(nk) && !candidateIds.includes(nid))
                  candidateIds.push(nid)
              }
            }
            for (const cid of candidateIds) {
              const comp = components.find((cc) => cc.node.id === cid)
              if (comp && !decoupPerComp.has(comp.node.id)) {
                targetComp = comp
                break
              }
            }
            if (!targetComp) {
              for (const cid of candidateIds) {
                const comp = components.find((cc) => cc.node.id === cid)
                if (comp) {
                  targetComp = comp
                  break
                }
              }
            }
          }
          if (!targetComp) targetComp = mcuComp
          if (!targetComp) continue

          const tcId = targetComp.node.id
          const dcIdx = decoupPerComp.get(tcId) ?? 0
          decoupPerComp.set(tcId, dcIdx + 1)

          // Right-column ICs get their cap on the far (right) side — the
          // MCU-facing channel is needed for pull-ups and signal wires.
          // Offset must clear the IC's occupied rect (body + STUB) by
          // PASSIVE_GAP, or the anchor self-clashes by a few px and every cap
          // silently slides off its ideal spot: cap half-width 18 + gap 18 = 38.
          const startY = targetComp.cy - targetComp.h / 2 + 20 + dcIdx * 50
          const nearX = targetComp.cx - targetComp.w / 2 - STUB - 38
          const farX = targetComp.cx + targetComp.w / 2 + STUB + 38
          // The cap's ref designator renders on its left. A semantic ref
          // (C_DECOUP_U1) is wide; when that band would print inside a
          // neighbouring body on the near (left) side — a narrow channel next
          // to the power column — the far (right) side is the better home.
          const refBandW = c.node.id.length * 5.5 + 6
          const leftWalled = rectsClash({
            x: nearX - 8 - refBandW,
            y: startY - 7,
            w: refBandW,
            h: 14,
          })
          const farSide =
            (mcuComp && targetComp !== mcuComp && targetComp.cx > mcuComp.cx) || leftWalled
          const capX = farSide ? farX : nearX
          // A decoupling cap has NO wire to its IC (both ends are rail flags) —
          // proximity is the only visual tie, so its drift is bounded: a few
          // steps beside the IC, then directly below it, and if everything
          // within reach is taken, crowd the original spot rather than float
          // off into a foreign cluster (12 unbounded steps marched U3's cap
          // 240px down into the pump circuit).
          // Band side follows where the ref will render: a far-side cap's left
          // band is by definition against the IC, so its ref flips right — the
          // reservation must sit on that side too.
          const bandSide: -1 | 1 = farSide ? 1 : -1
          const spot =
            tryFindFreeV(
              c.node.id,
              capX,
              startY,
              36,
              78,
              [
                [0, 30],
                [farSide ? 30 : -30, 0],
                [0, -30],
              ],
              4,
              bandSide,
            ) ??
            tryFindFreeV(
              c.node.id,
              targetComp.cx,
              targetComp.cy + targetComp.h / 2 + 64,
              36,
              78,
              [
                [0, 30],
                [30, 0],
                [-30, 0],
              ],
              3,
              bandSide,
            ) ??
            findFreeV(c.node.id, capX, startY, 36, 78, [], 0, bandSide)
          const cx = spot.x
          const cy = spot.y

          // Type each stub from ITS OWN net — assuming the other side is the
          // opposite renders a rail-to-rail link (e.g. VCC→AVCC filter) as a
          // short to GND.
          const isGnd1 = net1.type.toLowerCase() === 'ground' || net1.type.toLowerCase() === 'gnd'
          const isGnd2 = net2.type.toLowerCase() === 'ground' || net2.type.toLowerCase() === 'gnd'
          setPin(conn1, { x: cx, y: cy - 17 })
          setPin(conn2, { x: cx, y: cy + 17 })

          inlinePassives.push({
            node: c.node,
            kind: c.kind,
            cx,
            cy,
            vertical: true,
            powerEnd: null,
            powerType: null,
            powerLabel: '',
            color: WIRE_PWR,
          })
          powerStubs.push({
            x: cx,
            y: cy - 17,
            type: isGnd1 ? 'gnd' : 'vcc',
            label: isGnd1 ? net1.label || 'GND' : net1.label || 'VCC',
            color: isGnd1 ? WIRE_GND : vccColor(net1.label || ''),
          })
          powerStubs.push({
            x: cx,
            y: cy + 17,
            type: isGnd2 ? 'gnd' : 'vcc',
            label: isGnd2 ? net2.label || 'GND' : net2.label || 'VCC',
            color: isGnd2 ? WIRE_GND : vccColor(net2.label || ''),
          })
          placedPassiveIds.add(c.node.id)
          break
        }

        case 'crystal-load': {
          const sigNet = pw1 ? net2 : net1
          let crystalPinPt: Point | null = null
          for (const cn of sigNet.connections) {
            if (cn.startsWith(c.node.id + '.')) continue
            if (kindMap.get(cn.split('.')[0]) === 'crystal') {
              crystalPinPt = getPin(cn) ?? null
              break
            }
          }
          if (!crystalPinPt) continue

          const spot = findFreeV(c.node.id, crystalPinPt.x, crystalPinPt.y + 50, 30, 78, [
            [0, 28],
            [28, 0],
            [-28, 0],
            [0, -28],
          ])
          const cx = spot.x
          const cy = spot.y
          const sigPinPos = { x: cx, y: cy - 17 }
          const gndPinPos = { x: cx, y: cy + 17 }

          if (pw1) {
            setPin(conn1, gndPinPos)
            setPin(conn2, sigPinPos)
          } else {
            setPin(conn1, sigPinPos)
            setPin(conn2, gndPinPos)
          }

          inlinePassives.push({
            node: c.node,
            kind: c.kind,
            cx,
            cy,
            vertical: true,
            powerEnd: pw1 ? 'pin1' : 'pin2',
            powerType: 'gnd',
            powerLabel: 'GND',
            color: WIRE_SIG,
          })
          placedPassiveIds.add(c.node.id)
          break
        }

        case 'pull-up': {
          const sigNet = pw1 ? net2 : net1
          const anchorHit =
            findSigAnchor(sigNet, c.node.id, 'sensor') ?? findSigAnchor(sigNet, c.node.id)
          if (!anchorHit) continue
          const anchor = anchorHit.pt
          // Slide AWAY from the anchor pin's body: free space for a left-side
          // pin is to its left — always sliding right walked pull-ups across
          // the MCU and parked them on the far side of the sensor.
          const anchorComp = components.find((cc) => cc.node.id === anchorHit.conn.split('.')[0])
          const dir = anchorComp && anchor.x < anchorComp.cx ? -1 : 1

          const anchorKey = `${Math.round(anchor.x)}`
          const offset = pullUpOffsets.get(anchorKey) ?? 0
          pullUpOffsets.set(anchorKey, offset + 1)

          // Keep the signal pin on the anchor row; slide past occupied space.
          // When the whole row is blocked (e.g. an LED chain shares it), climb
          // upward instead of marching across distant components.
          const spot = findFreeV(
            c.node.id,
            anchor.x + dir * (30 + offset * 35),
            anchor.y - 35,
            30,
            110,
            [
              [dir * 35, 0],
              [0, -30],
              [-dir * 35, 0],
            ],
          )
          // Honor BOTH spot axes — findFree may have slid vertically, and the
          // reserved rect must match where the symbol is actually drawn.
          const cx = spot.x
          const cy = spot.y
          const topY = cy - 35
          const botY = cy + 35
          const vccPinPos = { x: cx, y: topY }
          const sigPinPos = { x: cx, y: botY }

          if (pw1) {
            setPin(conn1, vccPinPos)
            setPin(conn2, sigPinPos)
          } else {
            setPin(conn1, sigPinPos)
            setPin(conn2, vccPinPos)
          }

          const pwNet = pw1 ? net1 : net2
          inlinePassives.push({
            node: c.node,
            kind: c.kind,
            cx,
            cy,
            vertical: true,
            powerEnd: pw1 ? 'pin1' : 'pin2',
            powerType: 'vcc',
            powerLabel: pwNet.label || 'VCC',
            color: wireColor(sigNet.type),
          })
          placedPassiveIds.add(c.node.id)
          break
        }

        case 'pull-down': {
          const sigNet = pw1 ? net2 : net1
          // A gate/base pull-down belongs at the transistor's gate, not at
          // whatever else shares the gate net (e.g. the series gate resistor up
          // the column). Anchor on a MOSFET pin if the net has one.
          const gateConn = sigNet.connections.find((cn) => {
            const k = kindMap.get(cn.split('.')[0])
            return (k === 'mosfet_n' || k === 'mosfet_p') && !!getPin(cn)
          })
          const anchorHit =
            (gateConn && { pt: getPin(gateConn)!, conn: gateConn }) ||
            findSigAnchor(sigNet, c.node.id)
          if (!anchorHit) continue
          const anchor = anchorHit.pt
          const anchorComp = components.find((cc) => cc.node.id === anchorHit.conn.split('.')[0])
          const dir = anchorComp && anchor.x < anchorComp.cx ? -1 : 1

          const spot = findFreeV(c.node.id, anchor.x + dir * 30, anchor.y + 35, 30, 110, [
            [dir * 35, 0],
            [0, 30],
            [-dir * 35, 0],
          ])
          const cx = spot.x
          const cy = spot.y
          const topY = cy - 35
          const botY = cy + 35
          const sigPinPos = { x: cx, y: topY }
          const gndPinPos = { x: cx, y: botY }

          if (pw1) {
            setPin(conn1, gndPinPos)
            setPin(conn2, sigPinPos)
          } else {
            setPin(conn1, sigPinPos)
            setPin(conn2, gndPinPos)
          }

          inlinePassives.push({
            node: c.node,
            kind: c.kind,
            cx,
            cy,
            vertical: true,
            powerEnd: pw1 ? 'pin1' : 'pin2',
            powerType: 'gnd',
            powerLabel: 'GND',
            color: wireColor(sigNet.type),
          })
          placedPassiveIds.add(c.node.id)
          break
        }

        case 'series': {
          // Across-a-single-component case first (flyback/snubber spanning one
          // 2-terminal load). Place it adjacent to that component, oriented
          // vertically to span its two terminals.
          const span = findSpanTarget(c.node.id, net1, net2)
          if (span) {
            const { comp, pa, pb } = span
            const half = HALF_SPAN[c.kind] ?? 35
            const midY = (pa.y + pb.y) / 2
            // The load's two bridged pins usually face the upstream driver/IC, so
            // the gap on that side is congested. Place the passive just beyond the
            // load on the OPPOSITE (open) side — still adjacent to the load and
            // spanning its two terminals, but clear of the driver in the gap.
            const pinsLeft = (pa.x + pb.x) / 2 <= comp.cx
            const baseX = pinsLeft
              ? comp.cx + comp.w / 2 + STUB + 34
              : comp.cx - comp.w / 2 - STUB - 34
            const spot = findFreeV(c.node.id, baseX, midY, 30, half * 2 + 12, [
              [0, 28],
              [0, -28],
              [pinsLeft ? 28 : -28, 0],
            ])
            const cx = spot.x,
              cy = spot.y
            // Pin on net1 (conn1) goes to the terminal whose anchor is nearer; the
            // top pin is the smaller-y one.
            const net1Top = pa.y <= pb.y
            setPin(conn1, { x: cx, y: net1Top ? cy - half : cy + half })
            setPin(conn2, { x: cx, y: net1Top ? cy + half : cy - half })
            inlinePassives.push({
              node: c.node,
              kind: c.kind,
              cx,
              cy,
              vertical: true,
              powerEnd: null,
              powerType: null,
              powerLabel: '',
              color: wireColor(net1.type),
            })
            placedPassiveIds.add(c.node.id)
            break
          }

          const a1 = findSigAnchor(net1, c.node.id)?.pt ?? null
          const a2 = findSigAnchor(net2, c.node.id)?.pt ?? null
          if (!a1 && !a2) continue

          let cx: number, cy: number
          if (a1 && a2) {
            cx = (a1.x + a2.x) / 2
            cy = (a1.y + a2.y) / 2
          } else {
            const a = (a1 ?? a2)!
            cx = a.x + 60
            cy = a.y
          }

          const hs = HALF_SPAN[c.kind] ?? 35
          const spot = findFree(cx, cy, hs * 2 + 10, 30, [
            [0, 26],
            [0, -26],
            [26, 0],
          ])
          cx = spot.x
          cy = spot.y
          setPin(conn1, { x: cx - hs, y: cy })
          setPin(conn2, { x: cx + hs, y: cy })

          inlinePassives.push({
            node: c.node,
            kind: c.kind,
            cx,
            cy,
            vertical: false,
            powerEnd: null,
            powerType: null,
            powerLabel: '',
            color: wireColor(net1.type),
          })
          placedPassiveIds.add(c.node.id)
          break
        }
        default:
          break
      }
    }
  }

  // Fallback: every node MUST render. A passive none of the role passes could
  // place — degenerate netlists happen (an LLM "pull-up" whose both pins share
  // one net, a pin on no net at all, a 3-pin part typed 'passive') — still
  // gets drawn: an awkward part the user can see and question beats a part
  // that silently vanishes from their circuit.
  for (const c of passiveCandidates) {
    if (placedPassiveIds.has(c.node.id)) continue
    if (c.node.pins.length === 2) {
      const [p1, p2] = c.node.pins
      const anchor = [p1, p2]
        .map((p) => findNetForConn(`${c.node.id}.${p.id}`))
        .filter((n): n is SchematicNet => !!n)
        .flatMap((n) => n.connections)
        .filter((cn) => !cn.startsWith(c.node.id + '.'))
        .map((cn) => getPin(cn))
        .find((pt): pt is Point => !!pt)
      const hs = HALF_SPAN[c.kind] ?? 35
      const base = anchor ?? {
        x: mcuComp ? mcuComp.cx + mcuComp.w / 2 + STUB + WIRE_GAP : 300,
        y: mcuComp?.cy ?? 300,
      }
      const spot = findFreeV(c.node.id, base.x + 60, base.y, hs * 2 + 10, 30, [
        [0, 26],
        [0, -26],
        [26, 0],
      ])
      setPin(`${c.node.id}.${p1.id}`, { x: spot.x - hs, y: spot.y })
      setPin(`${c.node.id}.${p2.id}`, { x: spot.x + hs, y: spot.y })
      inlinePassives.push({
        node: c.node,
        kind: c.kind,
        cx: spot.x,
        cy: spot.y,
        vertical: false,
        powerEnd: null,
        powerType: null,
        powerLabel: '',
        color: WIRE_SIG,
      })
    } else {
      // Not 2-pin: the inline symbols can't express it — draw a generic IC box
      // so every pin gets a routed position. Walk down until the spot clears
      // the occupancy grid (earlier-placed passives live there too).
      const dims = compDims(c.node, 'sensor')
      const cx = mcuComp ? mcuComp.cx + mcuComp.w / 2 + STUB + WIRE_GAP : 300
      let cy = Math.max(MCU_TOP_Y, ...components.map((o) => o.cy + o.h / 2 + 40)) + dims.h / 2
      for (
        let t = 0;
        t < 50 &&
        rectsClash({
          x: cx - dims.w / 2 - STUB,
          y: cy - dims.h / 2,
          w: dims.w + 2 * STUB,
          h: dims.h,
        });
        t++
      ) {
        cy += 40
      }
      const comp: PlacedNode = {
        node: c.node,
        kind: 'sensor',
        zone: zoneMap.get(c.node.id) ?? 'sensors',
        cx,
        cy,
        w: dims.w,
        h: dims.h,
      }
      components.push(comp)
      registerPins(c.node, 'sensor', comp.cx, comp.cy, comp.w, comp.h)
      occupied.push({
        x: comp.cx - comp.w / 2 - STUB,
        y: comp.cy - comp.h / 2,
        w: comp.w + 2 * STUB,
        h: comp.h,
      })
    }
    placedPassiveIds.add(c.node.id)
  }
  refreshPinIndexes()

  // Route inline-passive power flags (pull-up→VCC, pull-down/crystal-load→GND)
  // through the SAME clustered power-symbol system as everything else, instead of
  // each drawing its own uncollision-avoided VCCSym/GNDSym with text. Convert each
  // to a PowerStub at its power pin and clear powerEnd so the inline render skips
  // it. This makes every power label collision-avoided and in-bounds uniformly.
  for (const ip of inlinePassives) {
    if (!ip.powerEnd || !ip.powerType) continue
    const hs = HALF_SPAN[ip.kind] ?? 20
    const px = ip.vertical ? ip.cx : ip.powerEnd === 'pin1' ? ip.cx - hs : ip.cx + hs
    const py = ip.vertical ? (ip.powerEnd === 'pin1' ? ip.cy - hs : ip.cy + hs) : ip.cy
    powerStubs.push({
      x: px,
      y: py,
      type: ip.powerType,
      label: ip.powerType === 'gnd' ? 'GND' : ip.powerLabel || 'VCC',
      color: ip.powerType === 'gnd' ? WIRE_GND : vccColor(ip.powerLabel || ''),
    })
    ip.powerEnd = null
  }

  // ── Phase 4: Power stubs with deduplication ──────────────────────────────

  // Rule 6: a power/ground net is drawn as a distributed RAIL — one global power
  // symbol at each connection point — only when it actually fans out to ≥3 pins.
  // A net with ≤2 resolvable pins is a point-to-point link (e.g. battery → reg
  // input); a symbol at BOTH ends reads as redundant, so it is routed as a normal
  // coloured wire with a single net label instead (handled in Phase 5). This is
  // what keeps a power symbol from landing on both ends of the same wire.
  const resolvablePins = (net: SchematicNet) =>
    [...new Set(net.connections)].filter((c) => getPin(c)).length

  // A power rail is often FRAGMENTED across several 2-pin nets that share a pin
  // (e.g. J1.VPOS→buck.VIN and J1.VPOS→relay.COM are both the adapter VIN but
  // arrive as two separate nets). A shared pin is one electrical node, so union
  // same-class power nets by shared connection and decide rail-vs-wire on the
  // UNIFIED pin count. Otherwise each ≤2-pin fragment routes as its own long
  // wire across the sheet instead of resolving to clean per-pin rail symbols.
  const railClass = (net: SchematicNet) =>
    net.type.toLowerCase() === 'ground' || net.type.toLowerCase() === 'gnd' ? 'gnd' : 'pwr'
  // A power-typed net fed through a relay/switch CONTACT (an NO/NC pin) — or one
  // whose name says "switched" — is a switched LOAD path, not a supply rail.
  // Rendering it as per-pin power flags hides the circuit's key connection
  // (relay contact → load), so it is excluded here and routes as a wire in
  // Phase 5. The COM feed side is a genuine supply and stays rail-able.
  const isContactPin = (conn: string): boolean => {
    const [nid, pid] = conn.split('.')
    const pin = nodes.find((n) => n.id === nid)?.pins.find((p) => p.id === pid)
    if (!pin) return false
    return (
      /^(no|nc)\d*$/i.test(pin.id.trim()) ||
      /^(normally\s+(open|closed)|no|nc)\d*$/i.test(stripDetail(pin.label || ''))
    )
  }
  const isSwitchedPowerNet = (net: SchematicNet) =>
    POWER_TYPES.has(net.type.toLowerCase()) &&
    (/\bswitch/i.test(net.label || '') || net.connections.some(isContactPin))
  const powerNets = nets.filter(
    (n) => POWER_TYPES.has(n.type.toLowerCase()) && !isSwitchedPowerNet(n),
  )
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let r = x
    while (parent.get(r) !== r) r = parent.get(r)!
    return r
  }
  for (const n of powerNets) parent.set(n.id, n.id)
  const pinOwner = new Map<string, string>() // `${class}|${x},${y}` -> netId
  for (const n of powerNets) {
    for (const conn of [...new Set(n.connections)]) {
      const p = getPin(conn)
      if (!p) continue
      const key = `${railClass(n)}|${Math.round(p.x)},${Math.round(p.y)}`
      const prev = pinOwner.get(key)
      if (prev) parent.set(find(n.id), find(prev))
      else pinOwner.set(key, n.id)
    }
  }
  const groupPins = new Map<string, Set<string>>() // group root -> distinct pin positions
  const groupRep = new Map<string, SchematicNet>() // group root -> net whose label names the rail
  for (const n of powerNets) {
    const g = find(n.id)
    const set = groupPins.get(g) ?? new Set<string>()
    for (const conn of [...new Set(n.connections)]) {
      const p = getPin(conn)
      if (p) set.add(`${Math.round(p.x)},${Math.round(p.y)}`)
    }
    groupPins.set(g, set)
    const cur = groupRep.get(g)
    if (!cur || resolvablePins(n) > resolvablePins(cur)) groupRep.set(g, n)
  }
  const isRailNet = (net: SchematicNet) =>
    POWER_TYPES.has(net.type.toLowerCase()) && (groupPins.get(find(net.id))?.size ?? 0) >= 3

  for (const net of nets) {
    if (!isRailNet(net)) continue
    const isGnd = railClass(net) === 'gnd'
    // The rail name comes from the group's representative net (the fragment with
    // the most pins), so every fragment of one physical rail shares one label
    // instead of stamping two different names on the same node.
    const rep = groupRep.get(find(net.id)) ?? net
    const railLabel = rep.label || rep.id || (isGnd ? 'GND' : 'VCC')
    for (const conn of net.connections) {
      const nid = conn.split('.')[0]
      if (placedPassiveIds.has(nid)) continue
      const pt = getPin(conn)
      if (!pt) continue
      powerStubs.push({
        x: pt.x,
        y: pt.y,
        type: isGnd ? 'gnd' : 'vcc',
        label: railLabel,
        color: isGnd ? WIRE_GND : vccColor(railLabel),
      })
    }
  }

  // Defensive guard (Rule: power symbols only on power/ground nets): a stub may
  // only sit on a pin that is genuinely on a power/ground net. Drop any stub
  // whose position is NOT a power/ground-net pin — never draw a power flag on a
  // signal/gate pin, no matter how the stub was generated.
  const powerPinPts: Point[] = []
  for (const net of nets) {
    if (!POWER_TYPES.has(net.type.toLowerCase())) continue
    for (const conn of net.connections) {
      const p = getPin(conn)
      if (p) powerPinPts.push(p)
    }
  }
  const onPowerPin = (s: PowerStub) =>
    powerPinPts.some((p) => Math.abs(p.x - s.x) < 2 && Math.abs(p.y - s.y) < 2)
  const guardedStubs = powerStubs.filter(onPowerPin)

  // Deduplicate: merge stubs at same approximate position with same type+label
  const stubDedup = new Map<string, PowerStub>()
  for (const s of guardedStubs) {
    const key = `${Math.round(s.x / 25) * 25},${Math.round(s.y / 25) * 25},${s.type},${s.label}`
    if (!stubDedup.has(key)) stubDedup.set(key, s)
  }
  const dedupedStubs = [...stubDedup.values()]

  // Cluster the stubs into drawn power symbols NOW (before wire routing) so the
  // glyph positions exist when routes are chosen — a wire running under a VCC
  // arrow / GND glyph reads as a bogus tap onto that rail.
  const powerSymbols: PowerSymbol[] = []
  {
    type Cl = { type: 'vcc' | 'gnd'; label: string; color: string; members: Point[] }
    const cls: Cl[] = []
    for (const s of dedupedStubs) {
      // 60px x-proximity (was 110): a wide cluster's shared rail bracket picks
      // up staggered stems and reads as a staircase — pins further apart than
      // ~a body width get their own glyph and straight stem instead.
      let c = cls.find(
        (c) =>
          c.type === s.type &&
          c.label === s.label &&
          c.members.some((m) => Math.abs(m.x - s.x) < 60 && Math.abs(m.y - s.y) < 64),
      )
      if (!c) {
        c = { type: s.type, label: s.label, color: s.color, members: [] }
        cls.push(c)
      }
      c.members.push({ x: s.x, y: s.y })
    }
    for (const c of cls) {
      const xs = c.members.map((m) => m.x),
        ys = c.members.map((m) => m.y)
      const railMinX = Math.min(...xs),
        railMaxX = Math.max(...xs)
      const symX = (railMinX + railMaxX) / 2
      const single = c.members.length === 1
      // VCC glyph/rail sits above the highest pin; GND glyph/rail below the lowest.
      const railY = single
        ? c.type === 'vcc'
          ? c.members[0].y - 20
          : c.members[0].y
        : c.type === 'vcc'
          ? Math.min(...ys) - 18
          : Math.max(...ys) + 10
      const glyphX = single ? c.members[0].x : symX
      // Rail-name text sits just above a VCC arrow tip (~26px up) or just below a
      // GND glyph (~22px down) so a labelled ground reads cleanly under it.
      const labelPos = { x: glyphX, y: c.type === 'vcc' ? railY - 26 : railY + 22 }
      powerSymbols.push({
        type: c.type,
        color: c.color,
        label: c.label,
        members: c.members,
        glyphX,
        glyphY: railY,
        railY,
        railMinX,
        railMaxX,
        single,
        labelPos,
      })
    }
  }

  // ── Phase 5: Wire routing ────────────────────────────────────────────────

  // Route every signal net, plus any point-to-point power net that Phase 4 chose
  // not to render as a rail — so a 2-pin supply link becomes one coloured wire
  // with a single label instead of a power symbol stamped at each end.
  const signalNets = nets.filter((n) => !isRailNet(n))
  const wires: WireRoute[] = []

  // Routing must dodge component bodies and placed passives — a trunk drawn
  // through an IC box (or a drop through a button) reads as a bogus connection.
  // Each rect remembers its owner: wires reaching a node's own pin may run over
  // that node's footprint (a vertical cap's pin is x-centered, so any approach
  // touches its own rect).
  type Obstacle = Rect & { owner: string; soft?: boolean }
  const obstacleRects: Obstacle[] = [
    ...components.map((c) => ({
      owner: c.node.id,
      x: c.cx - c.w / 2,
      y: c.cy - c.h / 2,
      w: c.w,
      h: c.h,
    })),
    ...inlinePassives.map((ip) => {
      const span = ip.kind === 'capacitor' ? 38 : 74
      const bw = ip.vertical ? 16 : span
      const bh = ip.vertical ? span : 16
      return { owner: ip.node.id, x: ip.cx - bw / 2, y: ip.cy - bh / 2, w: bw, h: bh }
    }),
    // Power-flag glyphs (VCC arrow above its rail line, GND glyph below): a
    // route through one reads as a bogus rail tap. SOFT: preferred avoided,
    // but a congested sheet may still cross one — a glyph crossing must never
    // force the route through an opaque body instead (round4's net_in1 fell to
    // the naive fallback and traversed a resistor). No owner — no wire ever
    // legitimately reaches a glyph (rail pins aren't routed as wires).
    ...powerSymbols.map((ps) => ({
      owner: '',
      soft: true,
      x: ps.glyphX - 10,
      y: ps.type === 'vcc' ? ps.railY - 24 : ps.railY,
      w: 20,
      h: 24,
    })),
    // Pin→rail stems: a wire routed along a neighbouring pin's flag stem
    // (same stub column) visually merges with the flag — the relay COIL- drop
    // overlaid COIL+'s 5V stem, and U1.A0's route ran up the 3.3V stem.
    ...powerSymbols.flatMap((ps) =>
      ps.members
        .filter((m) => m.y !== ps.railY)
        .map((m) => ({
          owner: '',
          soft: true,
          x: m.x - 3,
          y: Math.min(m.y, ps.railY),
          w: 6,
          h: Math.abs(m.y - ps.railY),
        })),
    ),
  ]
  // 2px shrink: pins sit on body edges, so edge-touching runs don't count.
  const hClear = (y: number, xa: number, xb: number, skip?: Set<string>, hardOnly = false) =>
    !obstacleRects.some(
      (r) =>
        !skip?.has(r.owner) &&
        !(hardOnly && r.soft) &&
        y > r.y + 2 &&
        y < r.y + r.h - 2 &&
        Math.min(xa, xb) < r.x + r.w - 2 &&
        Math.max(xa, xb) > r.x + 2,
    )
  const vClear = (x: number, ya: number, yb: number, skip?: Set<string>, hardOnly = false) =>
    !obstacleRects.some(
      (r) =>
        !skip?.has(r.owner) &&
        !(hardOnly && r.soft) &&
        x > r.x + 2 &&
        x < r.x + r.w - 2 &&
        Math.min(ya, yb) < r.y + r.h - 2 &&
        Math.max(ya, yb) > r.y + 2,
    )

  function routePairWith(a: Point, b: Point, skip?: Set<string>, hardOnly = false): Seg[] | null {
    if (Math.abs(a.y - b.y) < 2 && hClear(a.y, a.x, b.x, skip, hardOnly))
      return [{ x1: a.x, y1: a.y, x2: b.x, y2: b.y }]
    if (Math.abs(a.x - b.x) < 2 && vClear(a.x, a.y, b.y, skip, hardOnly))
      return [{ x1: a.x, y1: a.y, x2: b.x, y2: b.y }]
    // horizontal–vertical–horizontal through a clear column. Columns between
    // the endpoints first; when a body spans BOTH endpoints' columns (a passive
    // parked across the corridor), the only clean route detours around it, so
    // columns outside the range are candidates too, nearest first.
    const xCands: number[] = [(a.x + b.x) / 2]
    for (let x = Math.min(a.x, b.x) + 6; x <= Math.max(a.x, b.x) - 6; x += 12) xCands.push(x)
    for (let k = 12; k <= 240; k += 12) {
      xCands.push(Math.min(a.x, b.x) - k, Math.max(a.x, b.x) + k)
    }
    for (const mx of xCands) {
      if (
        vClear(mx, a.y, b.y, skip, hardOnly) &&
        hClear(a.y, a.x, mx, skip, hardOnly) &&
        hClear(b.y, mx, b.x, skip, hardOnly)
      ) {
        return [
          { x1: a.x, y1: a.y, x2: mx, y2: a.y },
          { x1: mx, y1: a.y, x2: mx, y2: b.y },
          { x1: mx, y1: b.y, x2: b.x, y2: b.y },
        ]
      }
    }
    // vertical–horizontal–vertical through a clear row (also the detour for
    // same-row pins whose direct run is blocked). The scan reaches well past
    // the endpoints: when tall IC columns wall the whole band between two
    // pins, the only clear corridor is above or below everything.
    for (let my = Math.min(a.y, b.y) - 240; my <= Math.max(a.y, b.y) + 240; my += 12) {
      if (
        hClear(my, a.x, b.x, skip, hardOnly) &&
        vClear(a.x, a.y, my, skip, hardOnly) &&
        vClear(b.x, my, b.y, skip, hardOnly)
      ) {
        return [
          { x1: a.x, y1: a.y, x2: a.x, y2: my },
          { x1: a.x, y1: my, x2: b.x, y2: my },
          { x1: b.x, y1: my, x2: b.x, y2: b.y },
        ]
      }
    }
    return null
  }

  // A pin whose exit column is blocked (a neighbouring pin's flag stem shares
  // the stub x, or a glyph caps it) may still route cleanly after a short jog
  // along its own row — HVH/VHV alone can't express jog + over-the-top + down.
  function routePairJogged(a: Point, b: Point, skip?: Set<string>, hardOnly = false): Seg[] | null {
    for (const ja of [0, 12, 24, -12, -24]) {
      const a2 = { x: a.x + ja, y: a.y }
      if (ja !== 0 && !hClear(a.y, a.x, a2.x, skip, hardOnly)) continue
      for (const jb of [0, 12, 24, -12, -24]) {
        if (ja === 0 && jb === 0) continue // the un-jogged pair was already tried
        const b2 = { x: b.x + jb, y: b.y }
        if (jb !== 0 && !hClear(b.y, b.x, b2.x, skip, hardOnly)) continue
        const mid = routePairWith(a2, b2, skip, hardOnly)
        if (mid) {
          const segs: Seg[] = []
          if (ja !== 0) segs.push({ x1: a.x, y1: a.y, x2: a2.x, y2: a.y })
          segs.push(...mid)
          if (jb !== 0) segs.push({ x1: b2.x, y1: b.y, x2: b.x, y2: b.y })
          return segs
        }
      }
    }
    return null
  }

  function routePair(a: Point, b: Point, skip?: Set<string>): Seg[] {
    // Prefer a route that avoids EVERY body — the owner exemption exists so an
    // x-centered pin (vertical cap) whose only approach touches its own
    // footprint can still connect, but a blanket exemption also lets a route
    // TRAVERSE its own component (a wire under an opaque IC box looks attached
    // to whatever pin sits where it vanishes). Only fall back to the exempt
    // pass when no clean route exists. Glyph/stem (soft) obstacles are dropped
    // before the owner exemption widens: crossing a power arrow is bad, but
    // vanishing under a body is worse.
    return (
      routePairWith(a, b) ??
      routePairJogged(a, b) ??
      routePairWith(a, b, undefined, true) ??
      routePairJogged(a, b, undefined, true) ??
      routePairWith(a, b, skip) ??
      routePairWith(a, b, skip, true) ??
      manhattanRoute(a, b)
    )
  }

  for (const net of signalNets) {
    const pts = [...new Set(net.connections)]
      .map((c) => ({ key: c, pt: getPin(c) }))
      .filter((p): p is { key: string; pt: Point } => p.pt !== undefined)
      .sort((a, b) => a.pt.x - b.pt.x || a.pt.y - b.pt.y)

    if (pts.length < 2) continue
    const color = wireColor(net.type)
    const segments: Seg[] = []
    const junctionPts: Point[] = []

    if (pts.length === 2) {
      const skip = new Set(pts.map((p) => p.key.split('.')[0]))
      segments.push(...routePair(pts[0].pt, pts[1].pt, skip))
    } else {
      const minX = Math.min(...pts.map((p) => p.pt.x))
      const maxX = Math.max(...pts.map((p) => p.pt.x))
      const avgY = Math.round(pts.reduce((s, p) => s + p.pt.y, 0) / pts.length)
      // Trunk row: the average pin row unless a body blocks it — then try each
      // pin row and the rows just outside every blocking body, cheapest first.
      const candYs = new Set<number>([avgY])
      for (const p of pts) candYs.add(Math.round(p.pt.y))
      for (const r of obstacleRects) {
        if (r.x < maxX && r.x + r.w > minX) {
          candYs.add(Math.round(r.y - 12))
          candYs.add(Math.round(r.y + r.h + 12))
        }
      }
      // Dense sweep as backstop: on a crowded sheet every pin row and body edge
      // can be blocked while a clear row exists between them — better a longer
      // drop than a trunk drawn through a body (the old avgY fallback).
      {
        const pinYs = pts.map((p) => p.pt.y)
        const yLo = Math.min(...pinYs) - 240,
          yHi = Math.max(...pinYs) + 240
        for (let y = Math.ceil(yLo / 24) * 24; y <= yHi; y += 24) candYs.add(y)
      }
      // Fully clear rows first; if none, rows that only cross soft glyph
      // obstacles; a body-crossing avgY row is the last resort.
      const clearYs = [...candYs].filter((y) => hClear(y, minX, maxX))
      const softYs = clearYs.length
        ? []
        : [...candYs].filter((y) => hClear(y, minX, maxX, undefined, true))
      // Row cost = total drop length + a bend penalty per drop whose straight
      // column is blocked (it will jog, adding two corners) — a slightly
      // longer-drop row with straight drops beats a nearer row full of jogs.
      const cost = (y: number) =>
        pts.reduce((s, p) => {
          const straight =
            Math.abs(p.pt.y - y) < 2 || vClear(p.pt.x, y, p.pt.y, new Set([p.key.split('.')[0]]))
          return s + Math.abs(p.pt.y - y) + (straight ? 0 : 60)
        }, 0)
      const trunkY = (clearYs.length ? clearYs : softYs.length ? softYs : [avgY]).sort(
        (a, b) => cost(a) - cost(b),
      )[0]

      let tMin = Infinity,
        tMax = -Infinity
      const dropSegs: Seg[] = []
      const dropCols: number[] = []
      for (const p of pts) {
        if (Math.abs(p.pt.y - trunkY) < 2) {
          junctionPts.push({ x: p.pt.x, y: trunkY })
          tMin = Math.min(tMin, p.pt.x)
          tMax = Math.max(tMax, p.pt.x)
          continue
        }
        // Drop straight to the trunk; jog along the pin row first when a body
        // blocks the column. The pin's own footprint never blocks its drop.
        const skip = new Set([p.key.split('.')[0]])
        let dropX = p.pt.x
        if (!vClear(dropX, trunkY, p.pt.y, skip)) {
          outer: for (const hardOnly of [false, true]) {
            for (let k = 1; k <= 24; k++) {
              for (const dir of [1, -1]) {
                const x2 = p.pt.x + dir * k * 12
                if (
                  vClear(x2, trunkY, p.pt.y, skip, hardOnly) &&
                  hClear(p.pt.y, p.pt.x, x2, skip, hardOnly)
                ) {
                  dropX = x2
                  break outer
                }
              }
            }
          }
          // Two jogged drops landing 1-8px apart read as a doubled wire (and an
          // endpoint a hair short of the trunk's end) — share the column when
          // an existing one is that close and clear for this pin too.
          for (const xc of dropCols) {
            if (
              xc !== dropX &&
              Math.abs(xc - dropX) <= 8 &&
              vClear(xc, trunkY, p.pt.y, skip) &&
              hClear(p.pt.y, p.pt.x, xc, skip)
            ) {
              dropX = xc
              break
            }
          }
        }
        dropCols.push(dropX)
        if (dropX !== p.pt.x) dropSegs.push({ x1: p.pt.x, y1: p.pt.y, x2: dropX, y2: p.pt.y })
        dropSegs.push({ x1: dropX, y1: trunkY, x2: dropX, y2: p.pt.y })
        junctionPts.push({ x: dropX, y: trunkY })
        tMin = Math.min(tMin, dropX)
        tMax = Math.max(tMax, dropX)
      }
      const trunkSegs: Seg[] = [{ x1: tMin, y1: trunkY, x2: tMax, y2: trunkY }, ...dropSegs]
      // Post-check the assembled route with the same rule the audit applies: a
      // segment may cross a member's own body only near an endpoint (pin
      // lead). The trunk row was validated over the PIN span, but a jogged
      // drop can extend it into ground that was never checked; and a member's
      // body can sit mid-span on its own pin row. When the trunk shape fails,
      // fall back to a spanning tree of pairwise routes — for pins scattered
      // diagonally across the sheet that is the right shape anyway.
      const hardRects = obstacleRects.filter((r) => !r.soft)
      const netOwners = new Set(pts.map((p) => p.key.split('.')[0]))
      const segHitsBody = (s: Seg) =>
        hardRects.some((r) => {
          if (netOwners.has(r.owner)) {
            const m = 16
            const inReach = (x: number, y: number) =>
              x >= r.x - m && x <= r.x + r.w + m && y >= r.y - m && y <= r.y + r.h + m
            if (inReach(s.x1, s.y1) || inReach(s.x2, s.y2)) return false
          }
          const rx1 = r.x + 2,
            ry1 = r.y + 2,
            rx2 = r.x + r.w - 2,
            ry2 = r.y + r.h - 2
          if (Math.abs(s.y1 - s.y2) < 0.5)
            return (
              s.y1 > ry1 && s.y1 < ry2 && Math.min(s.x1, s.x2) < rx2 && Math.max(s.x1, s.x2) > rx1
            )
          if (Math.abs(s.x1 - s.x2) < 0.5)
            return (
              s.x1 > rx1 && s.x1 < rx2 && Math.min(s.y1, s.y2) < ry2 && Math.max(s.y1, s.y2) > ry1
            )
          return false
        })
      if (!trunkSegs.some(segHitsBody)) {
        segments.push(...trunkSegs)
      } else {
        junctionPts.length = 0
        const done = [pts[0]]
        for (const p of pts.slice(1)) {
          const q = done.reduce((best, d) =>
            Math.abs(d.pt.x - p.pt.x) + Math.abs(d.pt.y - p.pt.y) <
            Math.abs(best.pt.x - p.pt.x) + Math.abs(best.pt.y - p.pt.y)
              ? d
              : best,
          )
          segments.push(
            ...routePair(p.pt, q.pt, new Set([p.key.split('.')[0], q.key.split('.')[0]])),
          )
          done.push(p)
        }
      }
    }

    const longest = segments.reduce(
      (best, s) => {
        const len = Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1)
        return len > best.len ? { s, len } : best
      },
      { s: segments[0], len: 0 },
    )
    const labelPos = {
      x: (longest.s.x1 + longest.s.x2) / 2,
      y: (longest.s.y1 + longest.s.y2) / 2 - 10,
    }

    wires.push({ net, segments, junctions: junctionPts, labelPos, color })
  }

  // ── Junction dots (only where 3+ wire segments meet) ─────────────────────

  const junctions: Point[] = []
  const ptCounts = new Map<string, { pt: Point; count: number }>()
  for (const w of wires) {
    for (const j of w.junctions) {
      const key = `${Math.round(j.x)},${Math.round(j.y)}`
      const existing = ptCounts.get(key)
      if (existing) existing.count++
      else ptCounts.set(key, { pt: j, count: 1 })
    }
  }
  for (const v of ptCounts.values()) {
    if (v.count >= 1) junctions.push(v.pt)
  }

  // ── Phase 6: Labels with collision avoidance ─────────────────────────────

  const labels: Label[] = []
  function charW(fontSize: number) {
    return fontSize >= 12 ? 7 : 5.5
  }

  for (const comp of components) {
    const cw = charW(12)
    labels.push({
      key: `ref-${comp.node.id}`,
      text: comp.node.id,
      x: comp.cx,
      y: comp.cy - comp.h / 2 - 10,
      anchor: 'middle',
      fontSize: 12,
      fill: REF_CLR,
      fontFamily: SANS,
      fontWeight: 700,
      priority: 0,
      // Ref designators are a strong obstacle (weight 4): a description landing on
      // a neighbour's ref designator mis-attributes it, so descriptions avoid a
      // foreign ref much harder than they avoid generic text (1) or a wire (0.5).
      weight: 4,
      bx: comp.cx - (comp.node.id.length * cw) / 2,
      by: comp.cy - comp.h / 2 - 24,
      bw: comp.node.id.length * cw,
      bh: 16,
    })
    const vw = charW(10)
    const valDisp = displayName(comp.node.label, LBL_MAX.desc)
    labels.push({
      key: `val-${comp.node.id}`,
      text: valDisp,
      title: comp.node.label,
      x: comp.cx,
      y: comp.cy + comp.h / 2 + 16,
      anchor: 'middle',
      fontSize: 10,
      fill: PIN_CLR,
      fontFamily: MONO,
      // Values claim their spot before pills: a mislabelled part (value flung
      // onto a neighbour) is worse than a net pill nudged off its wire midpoint.
      priority: 1,
      bx: comp.cx - (valDisp.length * vw) / 2,
      by: comp.cy + comp.h / 2 + 4,
      bw: valDisp.length * vw,
      bh: 14,
    })
  }

  // Solid rects for label-side selection: a wide semantic ref (C_DECOUP_U1,
  // R_RELAY_PD_U4) on the conventional left side of a vertical passive can wall
  // straight into a neighbouring body when the passive sits in a narrow channel
  // — and the escape search can't clear a whole IC. Pick the side with room at
  // creation instead.
  const solidRects = [
    ...components.map((c) => ({ x: c.cx - c.w / 2, y: c.cy - c.h / 2, w: c.w, h: c.h })),
    ...inlinePassives.map((p) => {
      const span = p.kind === 'capacitor' ? 38 : 74
      const bw = p.vertical ? 16 : span
      const bh = p.vertical ? span : 16
      return { x: p.cx - bw / 2, y: p.cy - bh / 2, w: bw, h: bh }
    }),
    ...powerSymbols.map((ps) => ({
      x: ps.glyphX - 10,
      y: ps.type === 'vcc' ? ps.railY - 24 : ps.railY,
      w: 20,
      h: 24,
    })),
  ]
  const rectFree = (x: number, y: number, w: number, h: number) =>
    !solidRects.some((o) => x < o.x + o.w && o.x < x + w && y < o.y + o.h && o.y < y + h)

  for (const ip of inlinePassives) {
    const rw = charW(10)
    const refW = ip.node.id.length * rw
    let refX = ip.vertical ? ip.cx - 12 : ip.cx
    const refY = ip.vertical ? ip.cy : ip.cy - 16
    let refAnchor: 'start' | 'middle' | 'end' = ip.vertical ? 'end' : 'middle'
    let refFlipped = false
    if (
      ip.vertical &&
      !rectFree(ip.cx - 12 - refW, ip.cy - 7, refW, 14) &&
      rectFree(ip.cx + 12, ip.cy - 7, refW, 14)
    ) {
      refX = ip.cx + 12
      refAnchor = 'start'
      refFlipped = true
    }
    labels.push({
      key: `ref-${ip.node.id}`,
      text: ip.node.id,
      x: refX,
      y: refY,
      anchor: refAnchor,
      fontSize: 10,
      fill: REF_CLR,
      fontFamily: MONO,
      fontWeight: 700,
      priority: 0,
      weight: 4,
      // bbox must respect the text anchor or it overlaps the symbol it sits beside
      bx: refAnchor === 'end' ? refX - refW : refAnchor === 'start' ? refX : refX - refW / 2,
      by: refY - 12,
      bw: refW,
      bh: 14,
    })
    const vw = charW(9)
    const valX = ip.vertical ? ip.cx + 12 : ip.cx
    // A flipped ref shares the right side with the value; start the value one
    // text row lower so the two don't fight for the same band.
    const valY = ip.vertical ? (refFlipped ? ip.cy + 16 : ip.cy) : ip.cy + 20
    const valAnchor = ip.vertical ? ('start' as const) : ('middle' as const)
    // A short owner parenthetical — refdes ("(U2)") or word ("(MCU)",
    // "(Sensor)", "(Relay)") — is the only thing distinguishing sibling caps;
    // stripDetail would erase it and leave three identical "100nF Decoupling…"
    // labels, so re-append it after truncating the base within the same
    // overall budget.
    const ownerHint = /\(([A-Za-z]{1,6}\d{0,4})\)/.exec(ip.node.label || '')?.[1]
    const valDisp = ownerHint
      ? `${displayName(ip.node.label, Math.max(6, LBL_MAX.desc - ownerHint.length - 3))} (${ownerHint})`
      : displayName(ip.node.label, LBL_MAX.desc)
    const valW = valDisp.length * vw
    labels.push({
      key: `val-${ip.node.id}`,
      text: valDisp,
      title: ip.node.label,
      x: valX,
      y: valY,
      anchor: valAnchor,
      fontSize: 9,
      fill: PIN_CLR,
      fontFamily: MONO,
      priority: 1,
      bx: valAnchor === 'start' ? valX : valX - valW / 2,
      by: valY - 10,
      bw: valW,
      bh: 13,
    })
  }

  // Net label pills participate in collision avoidance as movable entries
  // (fontSize > 0, empty text) — but Rule 7: a pill must stay ON its wire. So it
  // may only move to one of these candidate points sampled along the segments
  // (offset just off the line), never into open space. Nudged positions are
  // copied back to the wire below.
  for (const w of wires) {
    // Only wires long enough to render a pill get one (threshold matches the
    // render's skip; id-like synthesized names need a much longer wire).
    const totalLen = w.segments.reduce(
      (sum, s) => sum + Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1),
      0,
    )
    if (totalLen < pillMinLen(w.net)) continue
    const lbl = displayName(w.net.label || w.net.id, LBL_MAX.net)
    const lw = Math.max(30, lbl.length * 5.5 + 16)
    labels.push({
      key: `pill-${w.net.id}`,
      text: '',
      x: w.labelPos.x,
      y: w.labelPos.y,
      cands: pillCandidates(w.segments),
      anchor: 'middle',
      fontSize: 8,
      fill: 'none',
      fontFamily: MONO,
      priority: 2,
      bx: w.labelPos.x - lw / 2,
      by: w.labelPos.y - 12,
      bw: lw,
      bh: 20,
    })
  }

  // Rule 6: cluster power stubs HERE (not at render) so each rail-name label can
  // participate in collision avoidance and contribute to bounds. Same-rail pins
  // within proximity share ONE symbol; distant pins form separate clusters.
  // EVERY power symbol carries its rail name (5V, 3.3V, VIN, PUMP+ ...): a bare
  // unlabeled arrow makes a rail impossible to confirm at a glance, so labels are
  // preferred over the previous "one prominent cluster per rail" suppression.
  // Clustering already merges same-rail nearby pins into a single symbol, so
  // naming each symbol is what makes shared-net pins read as the same node. When a
  // rail fans out to several clusters its name repeats — collision avoidance below
  // keeps those legible.
  //
  // Grounds are the exception: a ground glyph already *means* ground, so a single
  // ground net stays unlabeled (standard EDA). Only when more than one ground net
  // exists are grounds labeled, by their real net name (GND / AGND / DGND / PGND).
  const groundNetCount = nets.filter((n) => {
    const t = n.type.toLowerCase()
    return t === 'ground' || t === 'gnd'
  }).length

  // Each rail name becomes a MOVABLE collision-avoided label (Rule: power labels
  // must not print on each other, on component text, or on symbols). Every symbol
  // also registers a fontSize-0 glyph BLOCKER so other text is pushed off the
  // arrow/glyph.
  // Rail-name thinning: a rail fanned out to several clusters repeats its name
  // once per cluster, and a pocket with three "5V Rail" texts reads as clutter,
  // not confirmation. Within each rail (type|label), the biggest cluster (most
  // members, then leftmost = most open) always carries the name; the rest are
  // labeled only when far (>220px) from every labeled sibling — near the
  // labeled one, the identical glyph color+shape already says which rail it is.
  const railLabelled = new Map<string, Point[]>()
  const thinned = new Set<number>()
  {
    const order = powerSymbols
      .map((ps, i) => ({ ps, i }))
      .sort((a, b) => b.ps.members.length - a.ps.members.length || a.ps.glyphX - b.ps.glyphX)
    for (const { ps, i } of order) {
      const key = `${ps.type}|${ps.label}`
      const near = (railLabelled.get(key) ?? []).some(
        (p) => Math.hypot(p.x - ps.glyphX, p.y - ps.railY) < 220,
      )
      if (near && ps.members.length === 1) {
        thinned.add(i)
        continue
      }
      const arr = railLabelled.get(key) ?? []
      arr.push({ x: ps.glyphX, y: ps.railY })
      railLabelled.set(key, arr)
    }
  }
  powerSymbols.forEach((ps, i) => {
    const labelThis = (ps.type === 'vcc' || groundNetCount > 1) && !thinned.has(i)
    if (labelThis) {
      const lbl = displayName(ps.label, LBL_MAX.net)
      const lw = Math.max(24, lbl.length * 5.5)
      labels.push({
        key: `pwr-${i}`,
        text: lbl,
        title: ps.label,
        x: ps.labelPos.x,
        y: ps.labelPos.y,
        anchor: 'middle',
        fontSize: 8,
        fill: ps.color,
        fontFamily: MONO,
        fontWeight: 700,
        priority: 1,
        bx: ps.labelPos.x - lw / 2,
        by: ps.labelPos.y - 10,
        bw: lw,
        bh: 12,
      })
    }
    // Glyph blocker: the arrow column (vcc, above the rail) or ground glyph (below).
    const by = ps.type === 'vcc' ? ps.railY - 22 : ps.railY
    labels.push({
      key: `pwrglyph-${i}`,
      text: '',
      x: ps.glyphX,
      y: ps.railY,
      anchor: 'middle',
      fontSize: 0,
      fill: 'none',
      fontFamily: MONO,
      priority: -1,
      bx: ps.glyphX - 10,
      by,
      bw: 20,
      bh: 22,
    })
  })

  // Wires (and power rail/connector lines) are obstacles for text too, not just
  // other labels — extend collision avoidance to push descriptions off wires and
  // ground glyphs. Each segment becomes a thin fontSize-0 blocker with weight 3:
  // lighter than a body/symbol (10), so text sits on a wire only when nothing
  // clearer exists; net pills are exempt (they intentionally ride their wire).
  const pushWireBlocker = (x1: number, y1: number, x2: number, y2: number, k: string) => {
    const minWX = Math.min(x1, x2),
      minWY = Math.min(y1, y2)
    const wbw = Math.max(Math.abs(x2 - x1), 3),
      wbh = Math.max(Math.abs(y2 - y1), 3)
    labels.push({
      // Wire weight (0.5) is intentionally BELOW text (1): a clear spot still
      // wins, but if a label must overlap something, crossing a wire (still
      // readable) is preferred over stacking on another label (both unreadable)
      // or a symbol body (invisible). Ordering: clear < wire < text < body.
      key: k,
      text: '',
      x: (x1 + x2) / 2,
      y: (y1 + y2) / 2,
      anchor: 'middle',
      fontSize: 0,
      fill: 'none',
      fontFamily: MONO,
      priority: -1,
      weight: 0.5,
      bx: minWX - 1.5,
      by: minWY - 1.5,
      bw: wbw + 3,
      bh: wbh + 3,
    })
  }
  for (const w of wires) {
    w.segments.forEach((s, k) =>
      pushWireBlocker(s.x1, s.y1, s.x2, s.y2, `wireblk-${w.net.id}-${k}`),
    )
  }
  powerSymbols.forEach((ps, i) => {
    if (!ps.single) {
      pushWireBlocker(ps.railMinX, ps.railY, ps.railMaxX, ps.railY, `wireblk-pwrrail-${i}`)
    }
    // Every member's pin→rail stem is drawn (singles included: a vcc single's
    // stem spans pin.y up to railY), so every stem must block text too.
    ps.members.forEach((m, k) => {
      if (m.y !== ps.railY) pushWireBlocker(m.x, m.y, m.x, ps.railY, `wireblk-pwrconn-${i}-${k}`)
    })
  })

  // Component bodies and passive symbols are immovable obstacles — labels must
  // dodge them, not just each other (fontSize 0 + priority -1 = blocker only).
  for (const comp of components) {
    labels.push({
      key: `body-${comp.node.id}`,
      text: '',
      x: comp.cx,
      y: comp.cy,
      anchor: 'middle',
      fontSize: 0,
      fill: 'none',
      fontFamily: MONO,
      priority: -1,
      bx: comp.cx - comp.w / 2,
      by: comp.cy - comp.h / 2,
      bw: comp.w,
      bh: comp.h,
    })
  }
  for (const ip of inlinePassives) {
    const bw = ip.vertical ? 16 : 74
    const bh = ip.vertical ? 74 : 16
    labels.push({
      key: `pbody-${ip.node.id}`,
      text: '',
      x: ip.cx,
      y: ip.cy,
      anchor: 'middle',
      fontSize: 0,
      fill: 'none',
      fontFamily: MONO,
      priority: -1,
      bx: ip.cx - bw / 2,
      by: ip.cy - bh / 2,
      bw,
      bh,
    })
  }

  avoidLabelCollisions(labels)

  // Copy nudged pill positions back to their wires
  for (const w of wires) {
    const pill = labels.find((l) => l.key === `pill-${w.net.id}`)
    if (!pill) continue
    w.labelPos = { x: pill.x, y: pill.y }
    // Every on-wire candidate was blocked and the pill settled on a component
    // body, power glyph, or someone's TEXT: suppress it. An opaque pill erases
    // whatever it prints over — worse than an unlabeled wire; the wire itself
    // still shows the connection, and the full net name stays on hover.
    const own = `wireblk-${w.net.id}-`
    w.hideLabel = labels.some(
      (l) =>
        l !== pill &&
        !l.key.startsWith(own) &&
        bboxOverlap(pill, l) &&
        ((l.fontSize === 0 && obstacleCost(l) >= 10) || (l.fontSize > 0 && l.bw > 0)),
    )
    // A suppressed pill is not drawn, so it must not keep blocking (or
    // colliding with) anything either.
    if (w.hideLabel) {
      pill.bw = 0
      pill.bh = 0
      pill.bx = pill.x
      pill.by = pill.y
    }
  }
  // Rail-name rescue + copy-back: a rail label that still sits ON a body/glyph
  // or on other visible text after collision avoidance is unreadable AND
  // misleading (it reads as belonging to whatever it prints over). Try clean
  // spots along its rail and just past its ends; if the whole pocket is walled
  // in, drop the text — a bare glyph beats a rail name across an IC.
  powerSymbols.forEach((ps, i) => {
    const lbl = labels.find((l) => l.key === `pwr-${i}`)
    if (!lbl) return
    // Pills count too: their text is empty (the pill rect renders separately)
    // but the box is opaque — a rail name moved onto one is erased.
    const hardHit = (L: Label) =>
      labels.some(
        (l) =>
          l.key !== lbl.key &&
          ((l.fontSize === 0 && !l.key.startsWith('wireblk') && obstacleCost(l) >= 10) ||
            (l.fontSize > 0 && l.bw > 0 && (l.text.length > 0 || l.key.startsWith('pill-')))) &&
          bboxOverlap(L, l),
      )
    if (hardHit(lbl)) {
      const dir = ps.type === 'vcc' ? -1 : 1
      const cands: Point[] = []
      const span = ps.railMaxX - ps.railMinX
      for (let f = 0; f <= 1; f += 0.25) {
        const x = span > 0 ? ps.railMinX + span * f : ps.glyphX
        for (const ky of [0, 12, 24]) cands.push({ x, y: lbl.y + dir * ky })
        if (span === 0) break
      }
      cands.push(
        { x: ps.railMinX - lbl.bw / 2 - 14, y: lbl.y },
        { x: ps.railMaxX + lbl.bw / 2 + 14, y: lbl.y },
        { x: ps.glyphX, y: lbl.y + dir * 36 },
      )
      cands.sort(
        (a, b) =>
          Math.abs(a.x - lbl.x) +
          Math.abs(a.y - lbl.y) -
          (Math.abs(b.x - lbl.x) + Math.abs(b.y - lbl.y)),
      )
      let placed = false
      for (const c of cands) {
        const probe = { ...lbl, x: c.x, y: c.y, bx: c.x - lbl.bw / 2, by: c.y - 10 }
        if (!hardHit(probe)) {
          lbl.x = probe.x
          lbl.y = probe.y
          lbl.bx = probe.bx
          lbl.by = probe.by
          placed = true
          break
        }
      }
      if (!placed) {
        lbl.text = ''
        lbl.bw = 0
        lbl.bh = 0
        lbl.bx = lbl.x
        lbl.by = lbl.y
      }
    }
    ps.labelPos = { x: lbl.x, y: lbl.y }
  })

  // ── Phase 7: Bounds (include all content + labels) ───────────────────────

  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const c of components) {
    minX = Math.min(minX, c.cx - c.w / 2 - STUB - 40)
    minY = Math.min(minY, c.cy - c.h / 2 - 30)
    maxX = Math.max(maxX, c.cx + c.w / 2 + STUB + 40)
    maxY = Math.max(maxY, c.cy + c.h / 2 + 30)
  }
  for (const pt of pinPos.values()) {
    minX = Math.min(minX, pt.x - 40)
    minY = Math.min(minY, pt.y - 50)
    maxX = Math.max(maxX, pt.x + 40)
    maxY = Math.max(maxY, pt.y + 50)
  }
  for (const s of dedupedStubs) {
    minY = Math.min(minY, s.y - 40)
    maxY = Math.max(maxY, s.y + 40)
  }
  // Power-symbol glyph extents (arrow/ground glyph + rail line) so nothing clips.
  for (const ps of powerSymbols) {
    minX = Math.min(minX, ps.railMinX - 12)
    maxX = Math.max(maxX, ps.railMaxX + 12)
    minY = Math.min(minY, ps.railY - (ps.type === 'vcc' ? 26 : 0))
    maxY = Math.max(maxY, ps.railY + (ps.type === 'vcc' ? 0 : 18))
  }
  // Include EVERY drawn text label's full rendered extent so edge labels are
  // never clipped. Compute the extent from the ANCHOR point in BOTH directions
  // (anchor-aware) with a generous width — the real glyph advance can exceed the
  // layout's char-width estimate, and a centered/left-anchored label's text runs
  // left of its anchor — so a wide ref/description at the sheet edge can't clip.
  for (const l of labels) {
    if (l.fontSize === 0) continue
    const w = l.bw * 1.12 + 6
    const left = l.anchor === 'start' ? l.x : l.anchor === 'end' ? l.x - w : l.x - w / 2
    const right = l.anchor === 'start' ? l.x + w : l.anchor === 'end' ? l.x : l.x + w / 2
    minX = Math.min(minX, left - 6, l.bx - 6)
    maxX = Math.max(maxX, right + 6, l.bx + l.bw + 6)
    minY = Math.min(minY, l.by - 4)
    maxY = Math.max(maxY, l.by + l.bh + 4)
  }
  for (const w of wires) {
    for (const s of w.segments) {
      minX = Math.min(minX, s.x1, s.x2)
      maxX = Math.max(maxX, s.x1, s.x2)
      minY = Math.min(minY, s.y1, s.y2)
      maxY = Math.max(maxY, s.y1, s.y2)
    }
  }
  // In-symbol pin labels (drawn inside ICBox/Connector/VReg/MOSFET, so NOT in
  // `labels`) are the one remaining text category. Fold each one's anchor-aware
  // horizontal extent in too, so a narrow part with a long pin label — or a left-
  // column part whose end-anchored label runs past its body — can never clip.
  for (const comp of components) {
    const x = comp.cx - comp.w / 2
    const disp = pinDisplayMap(comp.node)
    for (const pin of comp.node.pins) {
      const text = disp.get(pin) ?? pinName(pin.label || pin.id)
      const tw = text.length * 5.5 + 4 // fontSize 8 monospace, generous
      // Mirror the render anchors: left-side / IN / GND labels are start-anchored
      // just inside the left edge; right-side / OUT labels end-anchored inside the
      // right edge; MOSFET G is end-anchored left of the body.
      const right = getPinSide(pin) === 'right' || /^out$/i.test(pin.id)
      const lx = right ? x + comp.w - 4 : x + 4
      const left = right ? lx - tw : lx
      const rgt = right ? lx : lx + tw
      minX = Math.min(minX, left)
      maxX = Math.max(maxX, rgt)
    }
  }

  // Every text extent (component/pin/net/power) is now folded in; a fixed margin
  // on every side guarantees breathing room and that nothing sits on the edge.
  const PAD = 24
  return {
    components,
    inlinePassives,
    pinPos,
    wires,
    powerStubs: dedupedStubs,
    powerSymbols,
    junctions,
    labels,
    bounds: {
      minX: minX - Math.max(PAD, 60),
      minY: minY - Math.max(PAD, 60),
      maxX: maxX + Math.max(PAD, 80),
      maxY: maxY + Math.max(PAD, 60),
    },
  }
}

// ─── Wire Routing Helper ──────────────────────────────────────────────────────

function manhattanRoute(a: Point, b: Point): Seg[] {
  if (Math.abs(a.y - b.y) < 2) return [{ x1: a.x, y1: a.y, x2: b.x, y2: b.y }]
  if (Math.abs(a.x - b.x) < 2) return [{ x1: a.x, y1: a.y, x2: b.x, y2: b.y }]
  const midX = (a.x + b.x) / 2
  return [
    { x1: a.x, y1: a.y, x2: midX, y2: a.y },
    { x1: midX, y1: a.y, x2: midX, y2: b.y },
    { x1: midX, y1: b.y, x2: b.x, y2: b.y },
  ]
}

// ─── Wire Path Helpers ───────────────────────────────────────────────────

function buildChains(segs: Seg[]): Point[][] {
  const used = new Array(segs.length).fill(false)
  const chains: Point[][] = []
  for (let start = 0; start < segs.length; start++) {
    if (used[start]) continue
    used[start] = true
    const chain: Point[] = [
      { x: segs[start].x1, y: segs[start].y1 },
      { x: segs[start].x2, y: segs[start].y2 },
    ]
    let extended = true
    while (extended) {
      extended = false
      for (let i = 0; i < segs.length; i++) {
        if (used[i]) continue
        const s = segs[i]
        const last = chain[chain.length - 1],
          first = chain[0]
        if (Math.abs(s.x1 - last.x) < 1 && Math.abs(s.y1 - last.y) < 1) {
          chain.push({ x: s.x2, y: s.y2 })
          used[i] = true
          extended = true
        } else if (Math.abs(s.x2 - last.x) < 1 && Math.abs(s.y2 - last.y) < 1) {
          chain.push({ x: s.x1, y: s.y1 })
          used[i] = true
          extended = true
        } else if (Math.abs(s.x2 - first.x) < 1 && Math.abs(s.y2 - first.y) < 1) {
          chain.unshift({ x: s.x1, y: s.y1 })
          used[i] = true
          extended = true
        } else if (Math.abs(s.x1 - first.x) < 1 && Math.abs(s.y1 - first.y) < 1) {
          chain.unshift({ x: s.x2, y: s.y2 })
          used[i] = true
          extended = true
        }
      }
    }
    chains.push(chain)
  }
  return chains
}

function chainToPath(pts: Point[], r: number = 4): string {
  if (pts.length < 2) return ''
  if (pts.length === 2) return `M${pts[0].x},${pts[0].y} L${pts[1].x},${pts[1].y}`
  let d = `M${pts[0].x},${pts[0].y}`
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1],
      curr = pts[i],
      next = pts[i + 1]
    const dx1 = curr.x - prev.x,
      dy1 = curr.y - prev.y
    const dx2 = next.x - curr.x,
      dy2 = next.y - curr.y
    const len1 = Math.sqrt(dx1 * dx1 + dy1 * dy1)
    const len2 = Math.sqrt(dx2 * dx2 + dy2 * dy2)
    if (len1 < 1 || len2 < 1) {
      d += ` L${curr.x},${curr.y}`
      continue
    }
    const dot = (dx1 * dx2 + dy1 * dy2) / (len1 * len2)
    if (Math.abs(dot) > 0.1) {
      d += ` L${curr.x},${curr.y}`
      continue
    }
    const radius = Math.min(r, len1 / 2, len2 / 2)
    if (radius < 1) {
      d += ` L${curr.x},${curr.y}`
      continue
    }
    const bx = curr.x - (dx1 / len1) * radius
    const by = curr.y - (dy1 / len1) * radius
    const ax = curr.x + (dx2 / len2) * radius
    const ay = curr.y + (dy2 / len2) * radius
    d += ` L${bx},${by} Q${curr.x},${curr.y} ${ax},${ay}`
  }
  d += ` L${pts[pts.length - 1].x},${pts[pts.length - 1].y}`
  return d
}

// ─── Label Collision Avoidance ────────────────────────────────────────────────

function bboxOverlap(a: Label, b: Label): boolean {
  return a.bx < b.bx + b.bw && a.bx + a.bw > b.bx && a.by < b.by + b.bh && a.by + a.bh > b.by
}

// Cost of overlapping an obstacle label: symbol bodies/glyphs (fontSize 0) are
// expensive (10), refs carry 4, text is cheap (1), wires cheaper still (0.5).
// So text steps off a wire when it can, but if a label must overlap something,
// crossing a wire beats stacking on text, which beats vanishing into a body.
function obstacleCost(l: Label): number {
  return l.weight ?? (l.fontSize === 0 ? 10 : 1)
}

// Candidate pill positions sampled ALONG a wire's segments (longest first, mid
// of each segment first), offset just off the line so the pill rides its wire
// instead of floating away (Rule 7).
function pillCandidates(segments: Seg[]): Point[] {
  const segs = [...segments].sort(
    (a, b) =>
      Math.abs(b.x2 - b.x1) +
      Math.abs(b.y2 - b.y1) -
      (Math.abs(a.x2 - a.x1) + Math.abs(a.y2 - a.y1)),
  )
  const fracs = [0.5, 0.38, 0.62, 0.25, 0.75, 0.12, 0.88]
  const cands: Point[] = []
  for (const s of segs) {
    const len = Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1)
    if (len < 24) continue
    const horiz = Math.abs(s.y1 - s.y2) < Math.abs(s.x1 - s.x2)
    for (const f of fracs) {
      const x = s.x1 + (s.x2 - s.x1) * f
      const y = s.y1 + (s.y2 - s.y1) * f
      // Both perpendicular offsets so a pill can sit on whichever side of its
      // wire is clear of a body; conventional side (above / right) first.
      if (horiz) {
        cands.push({ x, y: y - 11 }, { x, y: y + 13 })
      } else {
        cands.push({ x: x + 14, y }, { x: x - 14, y })
      }
    }
  }
  if (cands.length === 0 && segs.length) {
    const s = segs[0]
    cands.push({ x: (s.x1 + s.x2) / 2, y: (s.y1 + s.y2) / 2 - 11 })
  }
  return cands
}

function avoidLabelCollisions(labels: Label[]): void {
  labels.sort((a, b) => a.priority - b.priority)
  // Every movable label's ORIGINAL home. Relaxation runs several sweeps and
  // each re-anchors at the current spot, so per-move caps still allow a label
  // to migrate far in aggregate (a value crept 130px along a pin row into an
  // IC body) — the leash below is enforced against this fixed point instead.
  const home0 = new Map<Label, Point>()
  for (const l of labels) {
    if (l.fontSize > 0 && !(l.cands && l.cands.length)) home0.set(l, { x: l.x, y: l.y })
  }
  for (let i = 0; i < labels.length; i++) {
    if (labels[i].fontSize === 0) continue
    let hasCollision = false
    for (let j = 0; j < i; j++) {
      if (bboxOverlap(labels[i], labels[j])) {
        hasCollision = true
        break
      }
    }
    if (!hasCollision) continue

    // Pills ride their wire (Rule 7): pick the on-wire candidate with the fewest
    // collisions against already-placed labels — never a free-space nudge.
    const cands = labels[i].cands
    if (cands && cands.length) {
      const { bw, bh } = labels[i]
      // Cost weights a body/stub overlap (priority -1, fontSize 0) far above a
      // text overlap: a pill on an IC is much worse than a pill near a label.
      let best: { x: number; y: number; cost: number } | null = null
      // Pills intentionally ride their OWN wire, so that wire's blockers never
      // count against them — but FOREIGN wires and power stems still cost their
      // 0.5, so a pill doesn't mask another net's line (its opaque background
      // makes the crossing wire vanish) when a clearer stretch exists.
      const ownWire = `wireblk-${labels[i].key.slice('pill-'.length)}-`
      for (const c of cands) {
        const probe = { ...labels[i], x: c.x, y: c.y, bx: c.x - bw / 2, by: c.y - 12, bh }
        // A pill's background is OPAQUE: landing on visible text ERASES that
        // text, unlike transparent text-on-text. Weight visible-text overlap
        // near body level (6) so the pill crosses wires (0.5) instead.
        const cost = labels
          .slice(0, i)
          .reduce(
            (n, l) =>
              n +
              (!l.key.startsWith(ownWire) && bboxOverlap(probe, l)
                ? l.fontSize > 0
                  ? Math.max(obstacleCost(l), 6)
                  : obstacleCost(l)
                : 0),
            0,
          )
        if (!best || cost < best.cost) best = { x: c.x, y: c.y, cost }
        if (cost === 0) break
      }
      if (best) {
        labels[i].x = best.x
        labels[i].y = best.y
        labels[i].bx = best.x - bw / 2
        labels[i].by = best.y - 12
      }
      continue
    }

    // The remaining movable labels are component/passive ref- and value- labels.
    // Each MUST stay tied to its OWN part: a wide value marched across the canvas
    // reads as belonging to an unrelated neighbour (the "neighbour's description
    // stacked under it" bug). So resolve them within a TIGHT bound of their home
    // position — never flung far — and if nothing inside the bound clears, leave
    // the label at home; a FINAL truncation lever (after the relaxation sweeps)
    // shrinks any value still hard-overlapping, so movement is always preferred
    // over losing characters.
    const isValue = labels[i].key.startsWith('val-')
    const home = {
      x: labels[i].x,
      y: labels[i].y,
      bx: labels[i].bx,
      by: labels[i].by,
      text: labels[i].text,
      bw: labels[i].bw,
    }
    const { bh, bw } = labels[i]
    // (b) Cost-based bounded placement. Sample offsets nearest-first within a
    // bound that keeps the label closer to its own part than to any neighbour
    // (the horizontal cap is tighter because neighbouring columns sit sideways;
    // vertical room above/below a body is usually free). Each candidate is scored:
    // overlapping a SYMBOL (body/stub/passive — the fontSize-0 blockers) costs far
    // more than overlapping another text label, so the label steps OFF a symbol
    // even at the price of a small text overlap — but never marches onto a
    // neighbour. Among equal-cost spots the nearest to home wins, so it moves the
    // least amount needed to clear the symbol.
    // Values get a generous reach so a description can escape a neighbour's ref
    // designator (weight 4) into genuinely empty space; refs stay on a tight
    // leash. Drift is folded into the cost so the search is a SOFT constraint:
    // it stays home when home is clear, escapes a costly overlap only to nearby
    // empty space, and never travels far enough to land on a neighbour (their
    // bodies/refs are high-cost). So no flinging, but ref overprints clear.
    // Horizontal reach stays modest (neighbouring columns sit sideways, so wide
    // horizontal drift is where mislabels happen); vertical reach is generous
    // (open space is usually directly above/below a body). Drift weight 0.01
    // keeps it home unless escaping a real overlap pays off — it must stay below
    // wire cost (0.5) per step or a label would sit ON a wire forever because
    // even a one-step escape costs more than staying.
    // A ref/value sitting ON its OWN symbol body is always wrong (it hides the
    // symbol AND itself) — cost it far above a foreign body so no slide ever
    // prefers it.
    const ownId = /^(?:val|ref)-(.+)$/.exec(labels[i].key)?.[1]
    const oCost = (l: Label) =>
      ownId && (l.key === `body-${ownId}` || l.key === `pbody-${ownId}`) ? 1000 : obstacleCost(l)
    const capX = bw / 2 + 30
    // A ref may additionally hop past its OWN body to the far side: a diode's
    // ref boxed between the body and a power glyph reads fine below the body,
    // while staying pinned under the glyph is a hard overlap.
    const ownBody =
      !isValue && ownId
        ? labels.find((l) => l.key === `body-${ownId}` || l.key === `pbody-${ownId}`)
        : undefined
    const capY = isValue ? bh * 3 + 16 : bh + 18 + (ownBody ? ownBody.bh + 8 : 0)
    const DRIFT_W = 0.01
    const offsets: [number, number][] = [[0, 0]]
    for (let step = 1; step <= 7; step++) {
      const dy = step * (bh + 4)
      const dx = step * (bw / 4 + 8)
      offsets.push([0, dy], [0, -dy], [dx, 0], [-dx, 0], [dx, dy], [-dx, dy], [dx, -dy], [-dx, -dy])
    }
    // Slide-to-clear candidates: the fixed grid can overshoot a narrow free slot
    // (e.g. a 70px-wide ref between an IC body and a power glyph with ~5px of
    // slack), so for each obstacle overlapping the home box also propose the
    // exact offsets that just clear that obstacle's edges. Out-of-cap ones are
    // filtered by the cap check below like any other candidate.
    for (let j = 0; j < i; j++) {
      const o = labels[j]
      if (!bboxOverlap(labels[i], o)) continue
      offsets.push(
        [o.bx - 2 - (home.bx + bw), 0],
        [o.bx + o.bw + 2 - home.bx, 0],
        [0, o.by - 2 - (home.by + bh)],
        [0, o.by + o.bh + 2 - home.by],
      )
    }
    let best: { x: number; y: number; bx: number; by: number; cost: number } | null = null
    for (const [dx, dy] of offsets) {
      if (Math.abs(dx) > capX + 1 || Math.abs(dy) > capY + 1) continue
      const probe = {
        ...labels[i],
        x: home.x + dx,
        y: home.y + dy,
        bx: home.bx + dx,
        by: home.by + dy,
      }
      let cost = (Math.abs(dx) + Math.abs(dy)) * DRIFT_W
      for (let j = 0; j < i; j++) if (bboxOverlap(probe, labels[j])) cost += oCost(labels[j])
      if (!best || cost < best.cost) {
        best = { x: probe.x, y: probe.y, bx: probe.bx, by: probe.by, cost }
      }
      if (cost === 0) break
    }
    if (best) {
      labels[i].x = best.x
      labels[i].y = best.y
      labels[i].bx = best.bx
      labels[i].by = best.by
    }
  }

  // Relaxation sweeps. The greedy pass above fixes each label against only the
  // labels before it, so a label placed early can occupy a spot a later one
  // needed and the later one is left overlapping. Here every still-colliding
  // movable label re-searches against the FULL set and moves only if that
  // strictly lowers its OWN overlap cost — a local-improvement step that can't
  // make a label worse, so dense clusters (a synthesized MOSFET + gate resistors
  // + flyback + decoupling cap packed together) keep settling apart. Pills and
  // fontSize-0 blockers are left to their own logic. Wrapped in a function so
  // the truncation lever below can run one more sweep after shrinking: a label
  // that had no room at full width often clears with a short move once short.
  const relaxPasses = (nPasses: number) => {
    for (let pass = 0; pass < nPasses; pass++) {
      let improved = false
      for (let i = 0; i < labels.length; i++) {
        const L = labels[i]
        if (L.fontSize === 0 || (L.cands && L.cands.length)) continue
        const ownId = /^(?:val|ref)-(.+)$/.exec(L.key)?.[1]
        const oCost = (l: Label) =>
          ownId && (l.key === `body-${ownId}` || l.key === `pbody-${ownId}`)
            ? 1000
            : obstacleCost(l)
        const curCost = labels.reduce(
          (n, l, j) => (j !== i && bboxOverlap(L, l) ? n + oCost(l) : n),
          0,
        )
        if (curCost === 0) continue

        const isValue = L.key.startsWith('val-')
        const { bw, bh } = L
        // Same reach the initial pass uses: tight horizontally (sideways neighbours
        // = mislabel risk) and for refs (a ref designator far from its body reads as
        // belonging elsewhere); values get vertical room into the usually-free space
        // above/below. Matching caps keeps the relaxation from flinging anything.
        const capX = bw / 2 + 30
        const ownBody =
          !isValue && ownId
            ? labels.find((l) => l.key === `body-${ownId}` || l.key === `pbody-${ownId}`)
            : undefined
        const capY = isValue ? bh * 3 + 16 : bh + 18 + (ownBody ? ownBody.bh + 8 : 0)
        const hx = L.x,
          hy = L.y,
          hbx = L.bx,
          hby = L.by
        const offsets: [number, number][] = []
        for (let step = 1; step <= 8; step++) {
          const dy = step * (bh + 4),
            dx = step * (bw / 4 + 8)
          offsets.push(
            [0, dy],
            [0, -dy],
            [dx, 0],
            [-dx, 0],
            [dx, dy],
            [-dx, dy],
            [dx, -dy],
            [-dx, -dy],
          )
        }
        // Same slide-to-clear candidates as the initial pass, against the FULL set.
        for (let j = 0; j < labels.length; j++) {
          if (j === i || !bboxOverlap(L, labels[j])) continue
          const o = labels[j]
          offsets.push(
            [o.bx - 2 - (hbx + bw), 0],
            [o.bx + o.bw + 2 - hbx, 0],
            [0, o.by - 2 - (hby + bh)],
            [0, o.by + o.bh + 2 - hby],
          )
        }
        const h0 = home0.get(L) ?? { x: hx, y: hy }
        let best = { x: hx, y: hy, bx: hbx, by: hby, cost: curCost }
        for (const [ox, oy] of offsets) {
          if (Math.abs(ox) > capX + 1 || Math.abs(oy) > capY + 1) continue
          // Absolute leash: total drift from the ORIGINAL home stays capped, no
          // matter how many sweeps run.
          if (Math.abs(hx + ox - h0.x) > capX + 1 || Math.abs(hy + oy - h0.y) > capY + 1) continue
          const probe = { ...L, x: hx + ox, y: hy + oy, bx: hbx + ox, by: hby + oy }
          let cost = (Math.abs(ox) + Math.abs(oy)) * 0.01
          for (let j = 0; j < labels.length; j++)
            if (j !== i && bboxOverlap(probe, labels[j])) cost += oCost(labels[j])
          if (cost < best.cost - 1e-6)
            best = { x: probe.x, y: probe.y, bx: probe.bx, by: probe.by, cost }
        }
        if (best.x !== L.x || best.y !== L.y) {
          L.x = best.x
          L.y = best.y
          L.bx = best.bx
          L.by = best.by
          improved = true
        }
      }
      if (!improved) break
    }
  }
  relaxPasses(3)

  // Final truncation lever (value + rail-name labels): anything still
  // HARD-overlapping (symbol/text — not a mere wire crossing) after placement +
  // relaxation is genuinely boxed in, so shrink its DISPLAYED text until the
  // overlap clears — full text stays in the <title>. Running last means
  // movement always beats losing characters. A trailing owner hint ("… (MCU)")
  // is preserved: the stem shrinks, the hint stays, since the hint is the
  // label's distinguishing part.
  for (let i = 0; i < labels.length; i++) {
    const L = labels[i]
    if (
      !(L.key.startsWith('val-') || L.key.startsWith('pwr-')) ||
      L.fontSize === 0 ||
      L.text.length <= 6
    )
      continue
    const hard = () =>
      labels.some(
        (l, j) => j !== i && !l.key.startsWith('wireblk') && l.bw > 0 && bboxOverlap(L, l),
      )
    if (!hard()) continue
    const cw = L.bw / Math.max(1, L.text.length)
    L.orig = L.text
    const m = /^(.*?)\s*(\([A-Za-z]{1,6}\d{0,4}\))$/.exec(L.text)
    const stem = m ? m[1] : L.text
    const suffix = m ? ` ${m[2]}` : ''
    const setText = (t: string) => {
      L.text = t
      L.bw = t.length * cw
      if (L.anchor === 'middle') L.bx = L.x - L.bw / 2
      else if (L.anchor === 'end') L.bx = L.x - L.bw
    }
    for (let sl = stem.length - 1; sl >= 4 && hard(); sl--) {
      setText(stem.slice(0, sl).trimEnd() + '…' + suffix)
    }
    // Preserving the owner hint is worth soft ambiguity but not a hard overlap:
    // if the 4-char floor still collides, sacrifice the suffix too.
    if (suffix && hard()) {
      for (let sl = Math.min(stem.length, LBL_MAX.desc); sl >= 4 && hard(); sl--) {
        setText(sl >= stem.length ? stem : stem.slice(0, sl).trimEnd() + '…')
      }
    }
    // Floor reached and still boxed in: one bounded wider escape (double the
    // usual leash) accepting only fully-clear spots. Rare — two floor-length
    // values wedged in the same pocket — and 2× the leash still reads as
    // belonging to the part, unlike the unbounded flings of old.
    if (hard()) {
      const capX2 = L.bw + 60,
        capY2 = (L.bh * 3 + 16) * 2
      const clearAt = (x: number, y: number) => {
        const bx = L.anchor === 'middle' ? x - L.bw / 2 : L.anchor === 'end' ? x - L.bw : x
        const probe = { ...L, x, y, bx, by: y - 10 }
        return !labels.some(
          (l) => l !== L && !l.key.startsWith('wireblk') && l.bw > 0 && bboxOverlap(probe, l),
        )
      }
      let done = false
      for (let step = 1; step <= 8 && !done; step++) {
        const dy = step * (L.bh + 4),
          dx = step * (L.bw / 4 + 8)
        for (const [ox, oy] of [
          [0, dy],
          [0, -dy],
          [dx, 0],
          [-dx, 0],
          [dx, dy],
          [-dx, dy],
          [dx, -dy],
          [-dx, -dy],
        ] as const) {
          if (Math.abs(ox) > capX2 || Math.abs(oy) > capY2) continue
          if (clearAt(L.x + ox, L.y + oy)) {
            L.x += ox
            L.y += oy
            L.bx = L.anchor === 'middle' ? L.x - L.bw / 2 : L.anchor === 'end' ? L.x - L.bw : L.x
            L.by = L.y - 10
            done = true
            break
          }
        }
      }
    }
  }

  // Shrinking happened in place; a label that was boxed in at full width often
  // has clear space within reach at its new width — let it take the step.
  relaxPasses(2)

  // Expand-if-clear: truncation is a last resort, not a permanent penalty —
  // once relaxation has moved things, restore as many characters as fit
  // without re-creating a hard overlap.
  for (const L of labels) {
    if (!L.orig || L.orig === L.text || L.fontSize === 0) continue
    const cw = L.bw / Math.max(1, L.text.length)
    const apply = (t: string) => {
      L.text = t
      L.bw = t.length * cw
      if (L.anchor === 'middle') L.bx = L.x - L.bw / 2
      else if (L.anchor === 'end') L.bx = L.x - L.bw
    }
    // Same predicate as the lever's hard(): bodies/glyphs are empty-text
    // blockers and MUST count, or expansion re-covers the symbol it escaped.
    const clear = () =>
      !labels.some((l) => l !== L && !l.key.startsWith('wireblk') && l.bw > 0 && bboxOverlap(L, l))
    const shrunk = L.text
    apply(L.orig)
    if (!clear()) {
      // Walk back down from full until clear; never end shorter than the lever
      // already made it.
      const m2 = /^(.*?)\s*(\([A-Za-z]{1,6}\d{0,4}\))$/.exec(L.orig)
      const stem2 = m2 ? m2[1] : L.orig
      const suffix2 = m2 ? ` ${m2[2]}` : ''
      let ok = false
      for (let sl = stem2.length - 1; sl >= 4; sl--) {
        apply(stem2.slice(0, sl).trimEnd() + '…' + suffix2)
        if (L.text.length <= shrunk.length) break
        if (clear()) {
          ok = true
          break
        }
      }
      if (!ok) apply(shrunk)
    }
  }
}

// ─── Symbol Components ────────────────────────────────────────────────────────

function ResistorSym({
  cx,
  cy,
  color,
  vertical,
}: {
  cx: number
  cy: number
  color: string
  vertical?: boolean
}) {
  if (vertical) {
    return (
      <g>
        <line x1={cx} y1={cy - 35} x2={cx} y2={cy - 20} stroke={color} strokeWidth={1.5} />
        <rect
          x={cx - 6}
          y={cy - 20}
          width={12}
          height={40}
          fill="none"
          stroke={COMP_STROKE}
          strokeWidth={1.5}
        />
        <line x1={cx} y1={cy + 20} x2={cx} y2={cy + 35} stroke={color} strokeWidth={1.5} />
        <circle cx={cx} cy={cy - 35} r={PIN_DOT_R} fill={color} />
        <circle cx={cx} cy={cy + 35} r={PIN_DOT_R} fill={color} />
      </g>
    )
  }
  return (
    <g>
      <line x1={cx - 35} y1={cy} x2={cx - 20} y2={cy} stroke={color} strokeWidth={1.5} />
      <rect
        x={cx - 20}
        y={cy - 6}
        width={40}
        height={12}
        fill="none"
        stroke={COMP_STROKE}
        strokeWidth={1.5}
      />
      <line x1={cx + 20} y1={cy} x2={cx + 35} y2={cy} stroke={color} strokeWidth={1.5} />
      <circle cx={cx - 35} cy={cy} r={PIN_DOT_R} fill={color} />
      <circle cx={cx + 35} cy={cy} r={PIN_DOT_R} fill={color} />
    </g>
  )
}

function CapacitorSym({
  cx,
  cy,
  color,
  vertical,
}: {
  cx: number
  cy: number
  color: string
  vertical?: boolean
}) {
  if (vertical) {
    return (
      <g>
        <line x1={cx} y1={cy - 17} x2={cx} y2={cy - 2} stroke={color} strokeWidth={1.5} />
        <line
          x1={cx - 8}
          y1={cy - 2}
          x2={cx + 8}
          y2={cy - 2}
          stroke={COMP_STROKE}
          strokeWidth={1.5}
        />
        <line
          x1={cx - 8}
          y1={cy + 2}
          x2={cx + 8}
          y2={cy + 2}
          stroke={COMP_STROKE}
          strokeWidth={1.5}
        />
        <line x1={cx} y1={cy + 2} x2={cx} y2={cy + 17} stroke={color} strokeWidth={1.5} />
        <circle cx={cx} cy={cy - 17} r={PIN_DOT_R} fill={color} />
        <circle cx={cx} cy={cy + 17} r={PIN_DOT_R} fill={color} />
      </g>
    )
  }
  return (
    <g>
      <line x1={cx - 17} y1={cy} x2={cx - 2} y2={cy} stroke={color} strokeWidth={1.5} />
      <line
        x1={cx - 2}
        y1={cy - 8}
        x2={cx - 2}
        y2={cy + 8}
        stroke={COMP_STROKE}
        strokeWidth={1.5}
      />
      <line
        x1={cx + 2}
        y1={cy - 8}
        x2={cx + 2}
        y2={cy + 8}
        stroke={COMP_STROKE}
        strokeWidth={1.5}
      />
      <line x1={cx + 2} y1={cy} x2={cx + 17} y2={cy} stroke={color} strokeWidth={1.5} />
      <circle cx={cx - 17} cy={cy} r={PIN_DOT_R} fill={color} />
      <circle cx={cx + 17} cy={cy} r={PIN_DOT_R} fill={color} />
    </g>
  )
}

function LEDSym({ cx, cy, color }: { cx: number; cy: number; color: string }) {
  return (
    <g>
      <line x1={cx - 25} y1={cy} x2={cx - 8} y2={cy} stroke={color} strokeWidth={1.5} />
      <polygon
        points={`${cx - 8},${cy - 7} ${cx - 8},${cy + 7} ${cx + 6},${cy}`}
        fill="none"
        stroke={COMP_STROKE}
        strokeWidth={1.5}
      />
      <line
        x1={cx + 6}
        y1={cy - 7}
        x2={cx + 6}
        y2={cy + 7}
        stroke={COMP_STROKE}
        strokeWidth={1.5}
      />
      <line x1={cx + 6} y1={cy} x2={cx + 25} y2={cy} stroke={color} strokeWidth={1.5} />
      <line x1={cx} y1={cy - 10} x2={cx + 5} y2={cy - 15} stroke={LED_EMIT} strokeWidth={1} />
      <line x1={cx + 5} y1={cy - 15} x2={cx + 3} y2={cy - 13} stroke={LED_EMIT} strokeWidth={0.8} />
      <line
        x1={cx + 5}
        y1={cy - 15}
        x2={cx + 3.5}
        y2={cy - 15}
        stroke={LED_EMIT}
        strokeWidth={0.8}
      />
      <line x1={cx + 4} y1={cy - 8} x2={cx + 9} y2={cy - 13} stroke={LED_EMIT} strokeWidth={1} />
      <line x1={cx + 9} y1={cy - 13} x2={cx + 7} y2={cy - 11} stroke={LED_EMIT} strokeWidth={0.8} />
      <line
        x1={cx + 9}
        y1={cy - 13}
        x2={cx + 7.5}
        y2={cy - 13}
        stroke={LED_EMIT}
        strokeWidth={0.8}
      />
      <circle cx={cx - 25} cy={cy} r={PIN_DOT_R} fill={color} />
      <circle cx={cx + 25} cy={cy} r={PIN_DOT_R} fill={color} />
    </g>
  )
}

function DiodeSym({ cx, cy, color }: { cx: number; cy: number; color: string }) {
  return (
    <g>
      <line x1={cx - 25} y1={cy} x2={cx - 8} y2={cy} stroke={color} strokeWidth={1.5} />
      <polygon
        points={`${cx - 8},${cy - 7} ${cx - 8},${cy + 7} ${cx + 6},${cy}`}
        fill="none"
        stroke={COMP_STROKE}
        strokeWidth={1.5}
      />
      <line
        x1={cx + 6}
        y1={cy - 7}
        x2={cx + 6}
        y2={cy + 7}
        stroke={COMP_STROKE}
        strokeWidth={1.5}
      />
      <line x1={cx + 6} y1={cy} x2={cx + 25} y2={cy} stroke={color} strokeWidth={1.5} />
      <circle cx={cx - 25} cy={cy} r={PIN_DOT_R} fill={color} />
      <circle cx={cx + 25} cy={cy} r={PIN_DOT_R} fill={color} />
    </g>
  )
}

function CrystalSym({ cx, cy, color }: { cx: number; cy: number; color: string }) {
  return (
    <g>
      <line x1={cx - 25} y1={cy} x2={cx - 8} y2={cy} stroke={color} strokeWidth={1.5} />
      <line
        x1={cx - 8}
        y1={cy - 8}
        x2={cx - 8}
        y2={cy + 8}
        stroke={COMP_STROKE}
        strokeWidth={1.5}
      />
      <rect
        x={cx - 5}
        y={cy - 6}
        width={10}
        height={12}
        fill="none"
        stroke={COMP_STROKE}
        strokeWidth={1.5}
      />
      <line
        x1={cx + 8}
        y1={cy - 8}
        x2={cx + 8}
        y2={cy + 8}
        stroke={COMP_STROKE}
        strokeWidth={1.5}
      />
      <line x1={cx + 8} y1={cy} x2={cx + 25} y2={cy} stroke={color} strokeWidth={1.5} />
      <circle cx={cx - 25} cy={cy} r={PIN_DOT_R} fill={color} />
      <circle cx={cx + 25} cy={cy} r={PIN_DOT_R} fill={color} />
    </g>
  )
}

function ButtonSym({ cx, cy, color }: { cx: number; cy: number; color: string }) {
  return (
    <g>
      <line x1={cx - 20} y1={cy} x2={cx - 8} y2={cy} stroke={color} strokeWidth={1.5} />
      <line x1={cx + 8} y1={cy} x2={cx + 20} y2={cy} stroke={color} strokeWidth={1.5} />
      <circle cx={cx - 8} cy={cy} r={2.5} fill={COMP_STROKE} />
      <circle cx={cx + 8} cy={cy} r={2.5} fill={COMP_STROKE} />
      <line x1={cx - 7} y1={cy} x2={cx + 6} y2={cy - 10} stroke={COMP_STROKE} strokeWidth={1.5} />
      <circle cx={cx - 20} cy={cy} r={PIN_DOT_R} fill={color} />
      <circle cx={cx + 20} cy={cy} r={PIN_DOT_R} fill={color} />
    </g>
  )
}

function MOSFETSym({ cx, cy, isP }: { cx: number; cy: number; isP?: boolean }) {
  const gateX = cx - 12,
    chanX = cx - 8,
    dsX = cx + 10
  const chT = cy - 18,
    chB = cy + 18
  return (
    <g>
      <line x1={gateX} y1={chT} x2={gateX} y2={chB} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx - 30} y1={cy} x2={gateX} y2={cy} stroke={COMP_STROKE} strokeWidth={1.5} />
      {isP && (
        <circle cx={gateX + 3} cy={cy} r={3} fill="none" stroke={COMP_STROKE} strokeWidth={1} />
      )}
      <line x1={chanX} y1={chT} x2={chanX} y2={cy - 5} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={chanX} y1={cy - 2} x2={chanX} y2={cy + 2} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={chanX} y1={cy + 5} x2={chanX} y2={chB} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={chanX} y1={chT} x2={dsX} y2={chT} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={dsX} y1={chT} x2={dsX} y2={cy - 35} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={chanX} y1={chB} x2={dsX} y2={chB} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={dsX} y1={chB} x2={dsX} y2={cy + 35} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={chanX} y1={cy} x2={dsX} y2={cy} stroke={COMP_STROKE} strokeWidth={1.5} />
      {isP ? (
        <polygon
          points={`${chanX + 6},${chB} ${chanX},${chB - 4} ${chanX},${chB + 4}`}
          fill={COMP_STROKE}
        />
      ) : (
        <polygon
          points={`${chanX},${chB} ${chanX + 6},${chB - 3.5} ${chanX + 6},${chB + 3.5}`}
          fill={COMP_STROKE}
        />
      )}
      <circle cx={cx - 30} cy={cy} r={PIN_DOT_R} fill={WIRE_SIG} />
      <circle cx={dsX} cy={cy - 35} r={PIN_DOT_R} fill={WIRE_SIG} />
      <circle cx={dsX} cy={cy + 35} r={PIN_DOT_R} fill={WIRE_SIG} />
      <text x={cx - 33} y={cy + 4} textAnchor="end" fill={PIN_CLR} fontSize={8} fontFamily={MONO}>
        G
      </text>
      <text x={dsX + 5} y={cy - 33} fill={PIN_CLR} fontSize={8} fontFamily={MONO}>
        D
      </text>
      <text x={dsX + 5} y={cy + 39} fill={PIN_CLR} fontSize={8} fontFamily={MONO}>
        S
      </text>
    </g>
  )
}

function VCCSym({ x, y, label, color }: { x: number; y: number; label: string; color: string }) {
  return (
    <g>
      <line x1={x} y1={y} x2={x} y2={y - 14} stroke={color} strokeWidth={2} />
      <polygon points={`${x},${y - 22} ${x - 5},${y - 14} ${x + 5},${y - 14}`} fill={color} />
      <text
        x={x}
        y={y - 26}
        textAnchor="middle"
        fill={color}
        fontSize={8}
        fontWeight={700}
        fontFamily={MONO}
      >
        {displayName(label, LBL_MAX.net)}
        <title>{label}</title>
      </text>
    </g>
  )
}

function GNDSym({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <line x1={x} y1={y} x2={x} y2={y + 6} stroke={WIRE_GND} strokeWidth={2} />
      <line x1={x - 8} y1={y + 6} x2={x + 8} y2={y + 6} stroke={WIRE_GND} strokeWidth={2} />
      <line x1={x - 5} y1={y + 10} x2={x + 5} y2={y + 10} stroke={WIRE_GND} strokeWidth={2} />
      <line x1={x - 2} y1={y + 14} x2={x + 2} y2={y + 14} stroke={WIRE_GND} strokeWidth={2} />
    </g>
  )
}

function ICBoxShape({
  cx,
  cy,
  w,
  h,
  node,
  color,
  pinHighlight,
}: {
  cx: number
  cy: number
  w: number
  h: number
  node: SchematicNode
  color: string
  pinHighlight?: Set<string>
}) {
  const x = cx - w / 2,
    y = cy - h / 2
  const disp = pinDisplayMap(node)
  // Same ordering as compPinOffsets' boxOffsets — text rows must match the
  // routed pin positions.
  const lp = boxSidePins(node, 'left')
  const rp = boxSidePins(node, 'right')
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        fill={COMP_BODY}
        stroke={color}
        strokeWidth={1.5}
        rx={2}
      />
      <circle cx={x + 8} cy={y + 8} r={2} fill={PIN_CLR} />
      {lp.map((pin, i) => {
        const py = y + PIN_PAD + i * PIN_PITCH
        const hi = pinHighlight?.has(pin.id)
        return (
          <g key={pin.id}>
            <line
              x1={x - STUB}
              y1={py}
              x2={x}
              y2={py}
              stroke={hi ? HIGHLIGHT : color}
              strokeWidth={1.5}
            />
            <circle cx={x - STUB} cy={py} r={PIN_DOT_R} fill={hi ? HIGHLIGHT : WIRE_SIG} />
            <text x={x + 4} y={py + 3} fill={PIN_CLR} fontSize={8} fontFamily={MONO}>
              {disp.get(pin) ?? pinName(pin.label || pin.id)}
              <title>{pin.label || pin.id}</title>
            </text>
          </g>
        )
      })}
      {rp.map((pin, i) => {
        const py = y + PIN_PAD + i * PIN_PITCH
        const hi = pinHighlight?.has(pin.id)
        return (
          <g key={pin.id}>
            <line
              x1={x + w}
              y1={py}
              x2={x + w + STUB}
              y2={py}
              stroke={hi ? HIGHLIGHT : color}
              strokeWidth={1.5}
            />
            <circle cx={x + w + STUB} cy={py} r={PIN_DOT_R} fill={hi ? HIGHLIGHT : WIRE_SIG} />
            <text
              x={x + w - 4}
              y={py + 3}
              textAnchor="end"
              fill={PIN_CLR}
              fontSize={8}
              fontFamily={MONO}
            >
              {disp.get(pin) ?? pinName(pin.label || pin.id)}
              <title>{pin.label || pin.id}</title>
            </text>
          </g>
        )
      })}
    </g>
  )
}

function ConnectorShape({
  cx,
  cy,
  w,
  h,
  node,
  color,
}: {
  cx: number
  cy: number
  w: number
  h: number
  node: SchematicNode
  color: string
}) {
  const x = cx - w / 2,
    y = cy - h / 2
  const disp = pinDisplayMap(node)
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        fill={COMP_BODY}
        stroke={color}
        strokeWidth={1.5}
        rx={2}
      />
      {node.pins.map((pin, i) => {
        const py = y + 10 + i * PIN_PITCH
        return (
          <g key={pin.id}>
            <circle cx={x + 10} cy={py} r={3} fill={color} />
            <line x1={x + w} y1={py} x2={x + w + STUB} y2={py} stroke={color} strokeWidth={1.5} />
            <circle cx={x + w + STUB} cy={py} r={PIN_DOT_R} fill={WIRE_SIG} />
            <text
              x={x + w - 4}
              y={py + 3}
              textAnchor="end"
              fill={PIN_CLR}
              fontSize={8}
              fontFamily={MONO}
            >
              {disp.get(pin) ?? pinName(pin.label || pin.id)}
              <title>{pin.label || pin.id}</title>
            </text>
          </g>
        )
      })}
    </g>
  )
}

function VRegShape({
  cx,
  cy,
  w,
  h,
  node,
  color,
}: {
  cx: number
  cy: number
  w: number
  h: number
  node: SchematicNode
  color: string
}) {
  const x = cx - w / 2,
    y = cy - h / 2
  const disp = pinDisplayMap(node)
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        fill={COMP_BODY}
        stroke={color}
        strokeWidth={1.5}
        rx={2}
      />
      {node.pins.map((pin) => {
        // renderSymbol only picks this shape when classicVRegPins matched, so
        // every pin classifies as exactly one of in/out/gnd here.
        const cls = vregPinClass(pin)
        const isIn = cls === 'in',
          isOut = cls === 'out',
          isGnd = cls === 'gnd'
        let px: number, py: number
        if (isIn) {
          px = x - STUB
          py = cy
        } else if (isOut) {
          px = x + w + STUB
          py = cy
        } else if (isGnd) {
          px = x - STUB
          py = cy + 20
        } else {
          px = x + w + STUB
          py = cy
        }
        const lx = isIn || isGnd ? x + 4 : x + w - 4
        const anc = isIn || isGnd ? ('start' as const) : ('end' as const)
        return (
          <g key={pin.id}>
            {(isIn || isGnd) && (
              <line x1={px} y1={py} x2={x} y2={py} stroke={color} strokeWidth={1.5} />
            )}
            {isOut && <line x1={x + w} y1={py} x2={px} y2={py} stroke={color} strokeWidth={1.5} />}
            {!isIn && !isOut && !isGnd && (
              <line x1={x + w} y1={py} x2={px} y2={py} stroke={color} strokeWidth={1.5} />
            )}
            <circle cx={px} cy={py} r={PIN_DOT_R} fill={WIRE_SIG} />
            <text x={lx} y={py + 3} textAnchor={anc} fill={PIN_CLR} fontSize={8} fontFamily={MONO}>
              {disp.get(pin) ?? pinName(pin.label || pin.id)}
              <title>{pin.label || pin.id}</title>
            </text>
          </g>
        )
      })}
    </g>
  )
}

function renderSymbol(comp: PlacedNode, color: string, pinHighlight?: Set<string>) {
  const { cx, cy, w, h, node, kind } = comp
  switch (kind) {
    case 'mcu':
    case 'sensor':
      return (
        <ICBoxShape
          cx={cx}
          cy={cy}
          w={w}
          h={h}
          node={node}
          color={color}
          pinHighlight={pinHighlight}
        />
      )
    case 'voltage_regulator':
      return classicVRegPins(node) ? (
        <VRegShape cx={cx} cy={cy} w={w} h={h} node={node} color={color} />
      ) : (
        <ICBoxShape
          cx={cx}
          cy={cy}
          w={w}
          h={h}
          node={node}
          color={color}
          pinHighlight={pinHighlight}
        />
      )
    case 'connector':
      return <ConnectorShape cx={cx} cy={cy} w={w} h={h} node={node} color={color} />
    case 'mosfet_n':
      return <MOSFETSym cx={cx} cy={cy} />
    case 'mosfet_p':
      return <MOSFETSym cx={cx} cy={cy} isP />
    case 'led':
      return <LEDSym cx={cx} cy={cy} color={WIRE_SIG} />
    case 'diode': {
      const sym = <DiodeSym cx={cx} cy={cy} color={WIRE_SIG} />
      return comp.rot ? <g transform={`rotate(${comp.rot} ${cx} ${cy})`}>{sym}</g> : sym
    }
    case 'crystal':
      return <CrystalSym cx={cx} cy={cy} color={WIRE_SIG} />
    case 'button':
      return <ButtonSym cx={cx} cy={cy} color={WIRE_SIG} />
    default:
      return (
        <ICBoxShape
          cx={cx}
          cy={cy}
          w={w}
          h={h}
          node={node}
          color={color}
          pinHighlight={pinHighlight}
        />
      )
  }
}

function renderInlinePassive(ip: InlinePassive) {
  switch (ip.kind) {
    case 'resistor':
      return <ResistorSym cx={ip.cx} cy={ip.cy} color={ip.color} vertical={ip.vertical} />
    case 'capacitor':
      return <CapacitorSym cx={ip.cx} cy={ip.cy} color={ip.color} vertical={ip.vertical} />
    default:
      return <ResistorSym cx={ip.cx} cy={ip.cy} color={ip.color} vertical={ip.vertical} />
  }
}

// ─── Main Component ───────────────────────────────────────────────────────────

interface Props {
  netlist?: SchematicResult
  onNodeClick?: (nodeId: string) => void
}

export default function SchematicSymbols({ netlist, onNodeClick }: Props) {
  const data = netlist ?? DEMO
  const { nodes, nets, warnings = [], validation_errors: ve = [] } = data
  const layout = useMemo(() => {
    const result = computeLayout(data)
    return result
  }, [data])

  const [hoveredNode, setHoveredNode] = useState<string | null>(null)
  const [hoveredNet, setHoveredNet] = useState<string | null>(null)
  const [tooltip, setTooltip] = useState<{ nodeId: string; x: number; y: number } | null>(null)

  const { bounds } = layout
  const { svgRef, wrapRef, viewBox, onMouseDown, resetView } = useSvgPanZoom(bounds)

  const nodeNets = useMemo(() => {
    const map = new Map<string, Set<string>>()
    for (const net of nets) {
      for (const c of net.connections) {
        const nid = c.split('.')[0]
        if (!map.has(nid)) map.set(nid, new Set())
        map.get(nid)!.add(net.id)
      }
    }
    return map
  }, [nets])

  const netNodes = useMemo(() => {
    const map = new Map<string, Set<string>>()
    for (const net of nets) {
      if (!map.has(net.id)) map.set(net.id, new Set())
      for (const c of net.connections) map.get(net.id)!.add(c.split('.')[0])
    }
    return map
  }, [nets])

  const highlightedNets = hoveredNode ? nodeNets.get(hoveredNode) : null
  const highlightedNodes = hoveredNet ? netNodes.get(hoveredNet) : null

  const handleNodeEnter = useCallback((id: string) => {
    setHoveredNode(id)
    setHoveredNet(null)
  }, [])
  const handleNodeLeave = useCallback(() => setHoveredNode(null), [])
  const handleWireEnter = useCallback((id: string) => {
    setHoveredNet(id)
    setHoveredNode(null)
  }, [])
  const handleWireLeave = useCallback(() => setHoveredNet(null), [])
  const handleClick = useCallback(
    (nodeId: string, x: number, y: number) => {
      if (onNodeClick) onNodeClick(nodeId)
      setTooltip((prev) => (prev?.nodeId === nodeId ? null : { nodeId, x, y }))
    },
    [onNodeClick],
  )

  const hasMsg = warnings.length > 0 || ve.length > 0

  if (nodes.length === 0) {
    return (
      <div className="schematic-viewer">
        <svg width={1100} height={120} viewBox="0 0 1100 120" className="schematic-svg">
          <rect width={1100} height={120} fill={BG} />
          <text x={550} y={62} textAnchor="middle" fill={PIN_CLR} fontSize={13} fontFamily={SANS}>
            No components to display.
          </text>
        </svg>
      </div>
    )
  }

  const tooltipNode = tooltip ? nodes.find((n) => n.id === tooltip.nodeId) : null

  return (
    <div className="schematic-viewer schematic-viewer--panzoom">
      {hasMsg && (
        <details className="schematic-messages">
          <summary>
            {[
              ve.length > 0 && `${ve.length} error${ve.length !== 1 ? 's' : ''}`,
              warnings.length > 0 &&
                `${warnings.length} warning${warnings.length !== 1 ? 's' : ''}`,
            ]
              .filter(Boolean)
              .join(' | ')}
          </summary>
          <ul>
            {ve.map((e, i) => (
              <li key={`e${i}`} className="schematic-msg-error">
                {e}
              </li>
            ))}
            {warnings.map((w, i) => (
              <li key={`w${i}`} className="schematic-msg-warning">
                {w}
              </li>
            ))}
          </ul>
        </details>
      )}

      <div ref={wrapRef} className="schematic-svg-wrap" style={{ position: 'relative' }}>
        <button
          type="button"
          className="schematic-reset-view"
          onClick={resetView}
          title="Reset view"
        >
          Reset view
        </button>
        <svg
          ref={svgRef}
          width="100%"
          height="100%"
          viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
          className="schematic-svg"
          style={{ cursor: 'grab', minWidth: 0, touchAction: 'none', background: BG }}
          onMouseDown={onMouseDown}
        >
          <rect x={viewBox.x} y={viewBox.y} width={viewBox.w} height={viewBox.h} fill={BG} />

          {/* Zone headers removed: placement is connectivity-driven, so a
              POWER/MCU/SENSORS/ACTUATORS row no longer matches what sits under
              it and misleads. Zone COLORS on component strokes remain. */}
          {layout.wires.map((w) => {
            const hi = highlightedNets?.has(w.net.id) || hoveredNet === w.net.id
            const dim = hoveredNet && !hi
            return (
              <g
                key={`wire-${w.net.id}`}
                onMouseEnter={() => handleWireEnter(w.net.id)}
                onMouseLeave={handleWireLeave}
                style={{ cursor: 'pointer' }}
              >
                {buildChains(w.segments).map((chain, i) => (
                  <path
                    key={i}
                    d={chainToPath(chain)}
                    stroke={hi ? HIGHLIGHT : w.color}
                    strokeWidth={1.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                    opacity={dim ? 0.3 : 1}
                  />
                ))}
              </g>
            )
          })}

          {layout.components.map((comp) => {
            const hi = highlightedNodes?.has(comp.node.id) || hoveredNode === comp.node.id
            const dim = hoveredNode && !hi && !highlightedNodes?.has(comp.node.id)
            const color = hi ? HIGHLIGHT : ZONE_CLR[comp.zone]
            const pinHi = highlightedNets ? new Set<string>() : undefined
            if (highlightedNets && pinHi) {
              for (const net of nets) {
                if (!highlightedNets.has(net.id)) continue
                for (const c of net.connections) {
                  if (c.startsWith(comp.node.id + '.')) pinHi.add(c.split('.')[1])
                }
              }
            }
            return (
              <g
                key={comp.node.id}
                opacity={dim ? 0.3 : 1}
                onMouseEnter={() => handleNodeEnter(comp.node.id)}
                onMouseLeave={handleNodeLeave}
                onClick={() => handleClick(comp.node.id, comp.cx, comp.cy + comp.h / 2 + 30)}
                style={{ cursor: 'pointer' }}
              >
                {renderSymbol(comp, color, pinHi)}
              </g>
            )
          })}

          {layout.inlinePassives.map((ip) => {
            const hi = highlightedNodes?.has(ip.node.id)
            return (
              <g
                key={`ip-${ip.node.id}`}
                opacity={hoveredNode && !hi ? 0.3 : 1}
                onMouseEnter={() => handleNodeEnter(ip.node.id)}
                onMouseLeave={handleNodeLeave}
                onClick={() => handleClick(ip.node.id, ip.cx, ip.cy + 30)}
                style={{ cursor: 'pointer' }}
              >
                {renderInlinePassive(ip)}
                {ip.powerEnd &&
                  ip.powerType &&
                  (() => {
                    const hs = HALF_SPAN[ip.kind] ?? 20
                    const px = ip.vertical
                      ? ip.cx
                      : ip.powerEnd === 'pin1'
                        ? ip.cx - hs
                        : ip.cx + hs
                    const py = ip.vertical
                      ? ip.powerEnd === 'pin1'
                        ? ip.cy - hs
                        : ip.cy + hs
                      : ip.cy
                    return ip.powerType === 'vcc' ? (
                      <VCCSym x={px} y={py} label={ip.powerLabel} color={vccColor(ip.powerLabel)} />
                    ) : (
                      <GNDSym x={px} y={py} />
                    )
                  })()}
              </g>
            )
          })}

          {/* Rule 6: power symbols are clustered in computeLayout. Here we draw
              only the GLYPHS + connector/rail lines; the VCC rail-name TEXT is a
              collision-avoided label rendered through the label pass below, so it
              never prints on another power label, a description, or a symbol. */}
          {layout.powerSymbols.map((ps, i) => (
            <g key={`ps-${i}`}>
              {!ps.single && (
                <line
                  x1={ps.railMinX}
                  y1={ps.railY}
                  x2={ps.railMaxX}
                  y2={ps.railY}
                  stroke={ps.color}
                  strokeWidth={2}
                />
              )}
              {ps.members.map((m, k) => (
                <line
                  key={k}
                  x1={m.x}
                  y1={m.y}
                  x2={m.x}
                  y2={ps.railY}
                  stroke={ps.color}
                  strokeWidth={2}
                />
              ))}
              {ps.type === 'vcc' ? (
                <>
                  <line
                    x1={ps.glyphX}
                    y1={ps.railY}
                    x2={ps.glyphX}
                    y2={ps.railY - 14}
                    stroke={ps.color}
                    strokeWidth={2}
                  />
                  <polygon
                    points={`${ps.glyphX},${ps.railY - 22} ${ps.glyphX - 5},${ps.railY - 14} ${ps.glyphX + 5},${ps.railY - 14}`}
                    fill={ps.color}
                  />
                </>
              ) : (
                <GNDSym x={ps.glyphX} y={ps.railY} />
              )}
            </g>
          ))}

          {layout.junctions.map((j, i) => (
            <circle key={`j-${i}`} cx={j.x} cy={j.y} r={JUNC_DOT_R} fill={WIRE_SIG} />
          ))}

          {layout.labels
            .filter((l) => l.fontSize > 0 && l.text)
            .map((l) => (
              // l.text is already display-ready (displayName applied at build);
              // l.title carries the full text for the tooltip when truncated.
              <text
                key={l.key}
                x={l.x}
                y={l.y}
                textAnchor={l.anchor}
                fill={l.fill}
                fontSize={l.fontSize}
                fontFamily={l.fontFamily}
                fontWeight={l.fontWeight}
              >
                {l.text}
                {l.title && l.title !== l.text && <title>{l.title}</title>}
              </text>
            ))}

          {layout.wires.map((w) => {
            const full = w.net.label || w.net.id
            const lbl = displayName(full, LBL_MAX.net)
            const totalLen = w.segments.reduce(
              (sum, s) => sum + Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1),
              0,
            )
            if (totalLen < pillMinLen(w.net) || w.hideLabel) return null
            const lw = Math.max(30, lbl.length * 5.5 + 16)
            return (
              <g key={`nlp-${w.net.id}`}>
                <rect
                  x={w.labelPos.x - lw / 2}
                  y={w.labelPos.y - 8}
                  width={lw}
                  height={16}
                  rx={PILL_RX}
                  fill={BG}
                  stroke={w.color}
                  strokeWidth={1}
                />
                <text
                  x={w.labelPos.x}
                  y={w.labelPos.y + 4}
                  textAnchor="middle"
                  fill={w.color}
                  fontSize={8}
                  fontFamily={MONO}
                >
                  {lbl}
                  {lbl !== full && <title>{full}</title>}
                </text>
              </g>
            )
          })}

          {tooltip &&
            tooltipNode &&
            (() => {
              const tw = 180
              const lines = [
                tooltipNode.label,
                `Type: ${tooltipNode.type}`,
                `Pins: ${tooltipNode.pins.length}`,
                ...tooltipNode.pins
                  .slice(0, 8)
                  .map((p) => `  ${p.id}${p.label && p.label !== p.id ? ` (${p.label})` : ''}`),
                ...(tooltipNode.pins.length > 8
                  ? [`  ... +${tooltipNode.pins.length - 8} more`]
                  : []),
              ]
              const th = lines.length * 14 + 16
              const tx = Math.min(tooltip.x - tw / 2, bounds.maxX - tw - 10)
              const ty = tooltip.y + 5
              return (
                <g
                  onClick={(e) => {
                    e.stopPropagation()
                    setTooltip(null)
                  }}
                >
                  <rect
                    x={tx}
                    y={ty}
                    width={tw}
                    height={th}
                    rx={4}
                    fill="#16201c"
                    stroke="#475569"
                    strokeWidth={1}
                  />
                  <text
                    x={tx + 8}
                    y={ty + 14}
                    fill={REF_CLR}
                    fontSize={10}
                    fontWeight={700}
                    fontFamily={MONO}
                  >
                    {tooltipNode.id}
                  </text>
                  {lines.map((line, i) => (
                    <text
                      key={i}
                      x={tx + 8}
                      y={ty + 28 + i * 14}
                      fill={PIN_CLR}
                      fontSize={8}
                      fontFamily={MONO}
                    >
                      {line}
                    </text>
                  ))}
                </g>
              )
            })()}
        </svg>
      </div>
    </div>
  )
}
