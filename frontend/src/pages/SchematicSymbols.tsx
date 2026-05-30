import { useMemo, useEffect } from 'react'
import type { SchematicResult, SchematicNode, SchematicNet, SchematicPin } from '../lib/schematic'
import './schematic.css'

/* ═══════════════════════════════════════════════════════════════════════════ */
/* Constants                                                                  */
/* ═══════════════════════════════════════════════════════════════════════════ */

const MIN_SVG_W = 1200
const GRID      = 10
const PIN_PITCH = 20
const STUB_LEN  = 20
const BOX_GAP   = 40
const MIN_BOX_H = 60

const MONO = 'ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace'

function snap(v: number): number {
  return Math.round(v / GRID) * GRID
}

const COL_X: Record<string, number> = {
  power: 80, microcontroller: 500, sensors: 940, actuators: 1380,
}
const ZONE_LABELS: Record<string, string> = {
  power: 'POWER', microcontroller: 'MCU', sensors: 'SENSORS', actuators: 'ACTUATORS',
}

/* ─── Colours ──────────────────────────────────────────────────────────────── */

const BG          = '#0f172a'
const PANEL   = '#1e293b'
const TEXT_HI = '#f1f5f9'
const TEXT_MD     = '#94a3b8'
const TEXT_LO     = '#475569'
const COMP_STROKE = '#e2e8f0'
const LED_ARROW   = '#fbbf24'

const ZONE_CLR: Record<string, string> = {
  power: '#fbbf24', microcontroller: '#818cf8', sensors: '#34d399', actuators: '#fb923c',
}
const WIRE_CLR: Record<string, string> = {
  power: '#f59e0b', ground: '#64748b', gnd: '#64748b',
  i2c: '#60a5fa', spi: '#a78bfa', uart: '#f472b6', signal: '#34d399',
}

function wireColor(t: string): string { return WIRE_CLR[t.toLowerCase()] ?? '#818cf8' }
function vccColor(lbl: string): string {
  const u = lbl.toUpperCase()
  if (u.includes('3V3') || u.includes('3.3')) return '#22c55e'
  if (u.includes('12'))                        return '#ef4444'
  return '#f59e0b'
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* Types                                                                      */
/* ═══════════════════════════════════════════════════════════════════════════ */

type Zone = 'power' | 'microcontroller' | 'sensors' | 'actuators'
const MAIN_ZONES: Zone[] = ['power', 'microcontroller', 'sensors', 'actuators']
const POWER_NET_TYPES = new Set(['power', 'ground', 'gnd'])

interface BoxPos { x: number; y: number; w: number; h: number }
interface PinPt  { x: number; y: number }

type SymbolKind =
  | 'resistor' | 'capacitor' | 'polarized_capacitor'
  | 'diode' | 'led' | 'mosfet' | 'motor'
  | 'ic' | 'mcu' | 'sensor' | 'connector' | 'crystal' | 'regulator'

interface SymbolNode {
  node: SchematicNode
  kind: SymbolKind
  zone: Zone
}

interface PassivePlacement {
  node: SchematicNode
  kind: 'resistor' | 'capacitor' | 'polarized_capacitor' | 'diode' | 'led' | 'crystal'
  netA: SchematicNet | null
  netB: SchematicNet | null
  cx: number
  cy: number
  color: string
  unplaced: boolean
}

interface Layout {
  icSymbols: SymbolNode[]
  passiveSymbols: SymbolNode[]
  zones: Record<Zone, SymbolNode[]>
  boxPos: Map<string, BoxPos>
  pinRegistry: Map<string, PinPt>
  pinRegistryLC: Map<string, PinPt>
  vccNets: SchematicNet[]
  gndNet: SchematicNet | null
  signalNets: SchematicNet[]
  passivePlacements: PassivePlacement[]
  firstBoxY: number
  maxBoxBottom: number
  svgW: number
  svgH: number
  powerWireNets: { net: SchematicNet; pts: PinPt[] }[]
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* Classification helpers                                                     */
/* ═══════════════════════════════════════════════════════════════════════════ */

function zoneOf(node: SchematicNode): Zone {
  const t = (node.type || '').toLowerCase()
  if (t === 'power' || t === 'connector' || t === 'battery') return 'power'
  if (t === 'microcontroller')                                return 'microcontroller'
  if (t === 'sensor' || t === 'display')                     return 'sensors'
  return 'actuators'
}

function classifySymbol(node: SchematicNode): SymbolKind {
  const t = (node.type || '').toLowerCase()
  const id = node.id
  const label = (node.label || '').toLowerCase()

  if (t === 'resistor' || /^R[\d_\-]/i.test(id) || /^R$/i.test(id)
      || (/^R/i.test(id) && /resist/i.test(label)))
    return 'resistor'

  if (t === 'capacitor' || /^C[\d_\-]/i.test(id) || /^C$/i.test(id)) {
    if (/electrolytic|polarized|polar|tantalum/i.test(label)) return 'polarized_capacitor'
    return 'capacitor'
  }

  if (/^Y[\d_]/i.test(id) || /^X[\d_]/i.test(id) || /crystal/i.test(label))
    return 'crystal'
  if (/^D[\d_]/i.test(id)) return /led/i.test(label) ? 'led' : 'diode'

  if (/^U[\d_\-]/i.test(id)) {
    if (t === 'microcontroller') return 'mcu'
    if (t === 'sensor' || t === 'display') return 'sensor'
    if (t === 'power' || /regulator/i.test(label) || /ldo/i.test(label)) return 'regulator'
    return 'ic'
  }

  if (/^Q[\d_]/i.test(id) || /mosfet/i.test(label) || /transistor/i.test(label))
    return 'mosfet'
  if (/motor/i.test(t) || /motor/i.test(label)) return 'motor'
  if (/^J[\d_]/i.test(id) || t === 'connector') return 'connector'
  if (t === 'microcontroller') return 'mcu'
  if (t === 'sensor' || t === 'display') return 'sensor'
  if (t === 'power' || /regulator/i.test(label) || /ldo/i.test(label)) return 'regulator'
  if (/^R/i.test(id) && (t === 'passive' || /resist/i.test(label))) return 'resistor'
  if (t === 'passive' && /^C/i.test(id)) {
    if (/electrolytic|polarized|polar|tantalum/i.test(label)) return 'polarized_capacitor'
    return 'capacitor'
  }
  if (t === 'passive' && /^D/i.test(id)) return /led/i.test(label) ? 'led' : 'diode'
  return 'ic'
}

function isInlinePassive(kind: SymbolKind): boolean {
  return kind === 'resistor' || kind === 'capacitor' || kind === 'polarized_capacitor'
      || kind === 'diode' || kind === 'led' || kind === 'crystal'
}

function pinSide(pin: SchematicPin): 'left' | 'right' {
  const t   = (pin.type || '').toLowerCase()
  const s   = (pin.side || '').toLowerCase()
  const id  = (pin.id || '').toLowerCase()
  const lbl = (pin.label || '').toLowerCase()
  if (id === 'anode'   || lbl === 'anode')   return 'left'
  if (id === 'cathode' || lbl === 'cathode') return 'right'
  if (['power_in', 'ground', 'reset', 'enable'].includes(t)) return 'left'
  if (s === 'left' || s === 'bottom') return 'left'
  return 'right'
}

function passiveHalfSpan(kind: string): number {
  switch (kind) {
    case 'resistor':              return 30
    case 'capacitor':
    case 'polarized_capacitor':   return 17
    case 'diode':
    case 'led':                   return 21
    case 'crystal':               return 25
    default:                      return 22
  }
}

function passiveValueLabel(label: string): string {
  let s = label
    .replace(/\s*[\(\[]\S+[\)\]]\s*/g, '')
    .replace(/\s+[A-Z0-9][A-Z0-9\-]{5,}\s*$/i, '')
    .trim()
  return s || label
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* IC box sizing — content-aware, never truncates                             */
/* ═══════════════════════════════════════════════════════════════════════════ */

const CHAR_W = 5.2

function icBoxW(node: SchematicNode, kind: SymbolKind): number {
  if (kind === 'connector') return 100
  if (kind === 'mosfet')    return 80
  if (kind === 'motor')     return 60

  const lp = node.pins.filter(p => pinSide(p) === 'left')
  const rp = node.pins.filter(p => pinSide(p) === 'right')
  const maxL = lp.reduce((m, p) => Math.max(m, (p.label || p.id).length), 0)
  const maxR = rp.reduce((m, p) => Math.max(m, (p.label || p.id).length), 0)
  return snap(Math.max(140, (maxL + maxR) * CHAR_W + 44))
}

function icBoxH(node: SchematicNode, kind: SymbolKind): number {
  if (kind === 'mosfet')    return 100
  if (kind === 'motor')     return 80
  if (kind === 'connector') return snap(Math.max(MIN_BOX_H, node.pins.length * 20 + 20))

  const lc = node.pins.filter(p => pinSide(p) === 'left').length
  const rc = node.pins.filter(p => pinSide(p) === 'right').length
  return snap(Math.max(MIN_BOX_H, Math.max(lc, rc) * PIN_PITCH + 20))
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* Layout helpers                                                             */
/* ═══════════════════════════════════════════════════════════════════════════ */

function pushClearOfBoxes(
  cx: number, cy: number, hw: number, hh: number, boxPos: Map<string, BoxPos>,
): PinPt {
  let y = cy
  for (let iter = 0; iter < 20; iter++) {
    let hit: BoxPos | null = null
    for (const pos of boxPos.values()) {
      if (cx + hw > pos.x - 10 && cx - hw < pos.x + pos.w + 10 &&
          y + hh > pos.y - 10 && y - hh < pos.y + pos.h + 10) {
        if (!hit || pos.y < hit.y) hit = pos
      }
    }
    if (!hit) break
    y = hit.y - hh - 15
  }
  return { x: cx, y: snap(y) }
}

function pushBelowBoxes(
  cx: number, cy: number, hw: number, hh: number, boxPos: Map<string, BoxPos>,
): PinPt {
  let y = cy
  for (let iter = 0; iter < 20; iter++) {
    let hit: BoxPos | null = null
    for (const pos of boxPos.values()) {
      if (cx + hw > pos.x - 10 && cx - hw < pos.x + pos.w + 10 &&
          y + hh > pos.y - 10 && y - hh < pos.y + pos.h + 10) {
        if (!hit || (pos.y + pos.h) > (hit.y + hit.h)) hit = pos
      }
    }
    if (!hit) break
    y = hit.y + hit.h + hh + 15
  }
  return { x: cx, y: snap(y) }
}

/* ─── Wire routing (90° only, no diagonals) ────────────────────────────────── */

function elbowPath(x1: number, y1: number, x2: number, y2: number): string {
  if (Math.abs(y1 - y2) < 2) return `M${x1} ${y1}H${x2}`
  if (Math.abs(x1 - x2) < 2) return `M${x1} ${y1}V${y2}`
  return `M${x1} ${y1}H${x2}V${y2}`
}

function routeSignalWire(x1: number, y1: number, x2: number, y2: number): string {
  if (Math.abs(y1 - y2) < 2) return `M${x1} ${y1}H${x2}`
  if (Math.abs(x1 - x2) < 2) return `M${x1} ${y1}V${y2}`
  const midX = snap((x1 + x2) / 2)
  return `M${x1} ${y1}H${midX}V${y2}H${x2}`
}

function routeSignalMid(x1: number, y1: number, x2: number, y2: number): PinPt {
  if (Math.abs(y1 - y2) < 2) return { x: (x1 + x2) / 2, y: y1 }
  if (Math.abs(x1 - x2) < 2) return { x: x1, y: (y1 + y2) / 2 }
  const midX = snap((x1 + x2) / 2)
  const h1Len = Math.abs(midX - x1)
  const vLen = Math.abs(y2 - y1)
  const h2Len = Math.abs(x2 - midX)
  if (h1Len >= vLen && h1Len >= h2Len) return { x: (x1 + midX) / 2, y: y1 }
  if (vLen >= h1Len && vLen >= h2Len) return { x: midX, y: (y1 + y2) / 2 }
  return { x: (midX + x2) / 2, y: y2 }
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* Layout computation                                                         */
/* ═══════════════════════════════════════════════════════════════════════════ */

function computeLayout(nodes: SchematicNode[], nets: SchematicNet[]): Layout {
  const SKIP = new Set(['mechanical', 'consumable'])
  const electrical = nodes.filter(n => !SKIP.has((n.type || '').toLowerCase()))

  const allSymbols: SymbolNode[] = electrical.map(n => ({
    node: n, kind: classifySymbol(n), zone: zoneOf(n),
  }))

  const icSymbols      = allSymbols.filter(s => !isInlinePassive(s.kind))
  const passiveSymbols = allSymbols.filter(s => isInlinePassive(s.kind))

  const zones: Record<Zone, SymbolNode[]> = {
    power: [], microcontroller: [], sensors: [], actuators: [],
  }
  for (const s of icSymbols) zones[s.zone].push(s)

  const vccNets  = nets.filter(n => (n.type || '').toLowerCase() === 'power')
  const gndNet   = nets.find(n => {
    const t = (n.type || '').toLowerCase()
    return t === 'ground' || t === 'gnd'
  }) ?? null
  const signalNets = nets.filter(n => !POWER_NET_TYPES.has((n.type || '').toLowerCase()))

  const firstBoxY = snap(30)
  const boxPos    = new Map<string, BoxPos>()

  for (const zone of MAIN_ZONES) {
    let y = firstBoxY
    for (const sym of zones[zone]) {
      const w = icBoxW(sym.node, sym.kind)
      const h = icBoxH(sym.node, sym.kind)
      boxPos.set(sym.node.id, { x: COL_X[zone], y: snap(y), w, h })
      y += h + BOX_GAP
    }
  }

  /* ── Pin registration ────────────────────────────────────────────────────── */
  const pinRegistry = new Map<string, PinPt>()

  for (const sym of icSymbols) {
    const pos = boxPos.get(sym.node.id)
    if (!pos) continue
    const bw = pos.w

    /* MOSFET */
    if (sym.kind === 'mosfet') {
      const cx = snap(pos.x + bw / 2)
      const cy = snap(pos.y + pos.h / 2)
      const gate   = sym.node.pins.find(p => /gate/i.test(p.id) || /gate/i.test(p.label || ''))
      const drain  = sym.node.pins.find(p => /drain/i.test(p.id) || /drain/i.test(p.label || ''))
      const source = sym.node.pins.find(p => /source/i.test(p.id) || /source/i.test(p.label || ''))
      if (gate)   pinRegistry.set(`${sym.node.id}.${gate.id}`,   { x: cx - 30, y: cy })
      if (drain)  pinRegistry.set(`${sym.node.id}.${drain.id}`,  { x: cx + 12, y: cy - 40 })
      if (source) pinRegistry.set(`${sym.node.id}.${source.id}`, { x: cx + 12, y: cy + 40 })
      for (const pin of sym.node.pins) {
        if (pin === gate || pin === drain || pin === source) continue
        pinRegistry.set(`${sym.node.id}.${pin.id}`, { x: cx - 30, y: cy })
      }
      continue
    }

    /* Motor */
    if (sym.kind === 'motor') {
      const cx = snap(pos.x + bw / 2)
      const cy = snap(pos.y + pos.h / 2)
      if (sym.node.pins[0])
        pinRegistry.set(`${sym.node.id}.${sym.node.pins[0].id}`, { x: cx, y: cy - 35 })
      if (sym.node.pins[1])
        pinRegistry.set(`${sym.node.id}.${sym.node.pins[1].id}`, { x: cx, y: cy + 35 })
      for (let i = 2; i < sym.node.pins.length; i++)
        pinRegistry.set(`${sym.node.id}.${sym.node.pins[i].id}`, { x: cx, y: cy - 35 })
      continue
    }

    /* Connector */
    if (sym.kind === 'connector') {
      sym.node.pins.forEach((pin, i) => {
        const py = snap(pos.y + 10 + i * 20 + 10)
        pinRegistry.set(`${sym.node.id}.${pin.id}`, { x: pos.x + bw + STUB_LEN, y: py })
      })
      continue
    }

    /* Generic IC / MCU / Sensor / Regulator */
    const leftPins  = sym.node.pins.filter(p => pinSide(p) === 'left')
    const rightPins = sym.node.pins.filter(p => pinSide(p) === 'right')

    leftPins.forEach((pin, i) => {
      const py = snap(pos.y + 10 + i * PIN_PITCH + PIN_PITCH / 2)
      pinRegistry.set(`${sym.node.id}.${pin.id}`, { x: pos.x - STUB_LEN, y: py })
    })
    rightPins.forEach((pin, i) => {
      const py = snap(pos.y + 10 + i * PIN_PITCH + PIN_PITCH / 2)
      pinRegistry.set(`${sym.node.id}.${pin.id}`, { x: pos.x + bw + STUB_LEN, y: py })
    })
  }

  for (const sym of icSymbols) {
    for (const pin of sym.node.pins) {
      if (!pin.label || pin.label === pin.id) continue
      const labelKey = `${sym.node.id}.${pin.label}`
      if (!pinRegistry.has(labelKey)) {
        const pt = pinRegistry.get(`${sym.node.id}.${pin.id}`)
        if (pt) pinRegistry.set(labelKey, pt)
      }
    }
  }

  const pinRegistryLC = new Map<string, PinPt>()
  for (const [k, v] of pinRegistry) pinRegistryLC.set(k.toLowerCase(), v)

  /* ── Passive placement & pin registration ───────────────────────────────── */
  const nodeNetIdx = new Map<string, SchematicNet[]>()
  for (const net of nets) {
    for (const conn of (net.connections ?? [])) {
      const dot = conn.indexOf('.')
      const nid = (dot >= 0 ? conn.substring(0, dot) : conn).toLowerCase()
      if (!nodeNetIdx.has(nid)) nodeNetIdx.set(nid, [])
      const arr = nodeNetIdx.get(nid)!
      if (!arr.includes(net)) arr.push(net)
    }
  }

  const passivePlacements: PassivePlacement[] = []

  for (const sym of passiveSymbols) {
    const node = sym.node
    const [pinA, pinB] = node.pins
    const connA = pinA ? `${node.id}.${pinA.id}` : ''
    const connB = pinB ? `${node.id}.${pinB.id}` : ''

    let netA: SchematicNet | null = connA
      ? (nets.find(n => (n.connections ?? []).some(c =>
          c === connA || c.toLowerCase() === connA.toLowerCase()
        )) ?? null)
      : null
    let netB: SchematicNet | null = connB
      ? (nets.find(n => (n.connections ?? []).some(c =>
          c === connB || c.toLowerCase() === connB.toLowerCase()
        )) ?? null)
      : null

    if (!netA || !netB) {
      const netsForNode = nodeNetIdx.get(node.id.toLowerCase()) ?? []
      if (!netA && !netB) {
        netA = netsForNode[0] ?? null
        netB = netsForNode.find(n => n !== netA) ?? null
      } else if (!netA) {
        netA = netsForNode.find(n => n !== netB) ?? null
      } else {
        netB = netsForNode.find(n => n !== netA) ?? null
      }
    }

    const findICPin = (net: SchematicNet | null): PinPt | null => {
      if (!net) return null
      for (const conn of (net.connections ?? [])) {
        const pt = pinRegistry.get(conn) ?? pinRegistryLC.get(conn.toLowerCase())
        if (pt) return pt
      }
      return null
    }

    const ptA = findICPin(netA)
    const ptB = findICPin(netB)

    const isAPower = POWER_NET_TYPES.has((netA?.type || '').toLowerCase())
    const isBPower = POWER_NET_TYPES.has((netB?.type || '').toLowerCase())
    const sigNet = isAPower ? netB : netA
    const color = wireColor((sigNet ?? netA)?.type ?? 'signal')
    const halfSpan = passiveHalfSpan(sym.kind)

    if (ptA && ptB) {
      let cx = snap((ptA.x + ptB.x) / 2)
      let cy = snap((ptA.y + ptB.y) / 2)
      const pushed = pushClearOfBoxes(cx, cy, halfSpan + 5, 28, boxPos)
      cy = pushed.y

      if (pinA) {
        const pa = { x: cx - halfSpan, y: cy }
        pinRegistry.set(`${node.id}.${pinA.id}`, pa)
        pinRegistryLC.set(`${node.id}.${pinA.id}`.toLowerCase(), pa)
      }
      if (pinB) {
        const pb = { x: cx + halfSpan, y: cy }
        pinRegistry.set(`${node.id}.${pinB.id}`, pb)
        pinRegistryLC.set(`${node.id}.${pinB.id}`.toLowerCase(), pb)
      }

      passivePlacements.push({ node, kind: sym.kind as PassivePlacement['kind'], netA, netB, cx, cy, color, unplaced: false })
    } else if (ptA || ptB) {
      const pt = (ptA ?? ptB)!
      const anchorNet = ptA ? netA : netB
      const isPwr = POWER_NET_TYPES.has((anchorNet?.type || '').toLowerCase())
      let cx = snap(pt.x)
      let cy: number
      if (isPwr) {
        cy = snap(pt.y - 40)
        cy = pushClearOfBoxes(cx, cy, halfSpan + 5, 28, boxPos).y
      } else {
        cy = snap(pt.y + 40)
        cy = pushBelowBoxes(cx, cy, halfSpan + 5, 28, boxPos).y
      }

      if (pinA) {
        const pa = { x: cx - halfSpan, y: cy }
        pinRegistry.set(`${node.id}.${pinA.id}`, pa)
        pinRegistryLC.set(`${node.id}.${pinA.id}`.toLowerCase(), pa)
      }
      if (pinB) {
        const pb = { x: cx + halfSpan, y: cy }
        pinRegistry.set(`${node.id}.${pinB.id}`, pb)
        pinRegistryLC.set(`${node.id}.${pinB.id}`.toLowerCase(), pb)
      }

      passivePlacements.push({ node, kind: sym.kind as PassivePlacement['kind'], netA, netB, cx, cy, color, unplaced: false })
    } else {
      passivePlacements.push({ node, kind: sym.kind as PassivePlacement['kind'], netA, netB, cx: 0, cy: 0, color, unplaced: true })
    }
  }

  for (const sym of passiveSymbols) {
    for (const pin of sym.node.pins) {
      if (!pin.label || pin.label === pin.id) continue
      const labelKey = `${sym.node.id}.${pin.label}`
      if (!pinRegistry.has(labelKey)) {
        const pt = pinRegistry.get(`${sym.node.id}.${pin.id}`)
        if (pt) {
          pinRegistry.set(labelKey, pt)
          pinRegistryLC.set(labelKey.toLowerCase(), pt)
        }
      }
    }
  }

  const allBoxes = [...boxPos.values()]
  const maxBoxBottom = allBoxes.length > 0
    ? Math.max(...allBoxes.map(b => b.y + b.h))
    : firstBoxY + MIN_BOX_H

  /* ── Power wires between IC components in same zone ────────────────────── */
  const icIdSet = new Set(icSymbols.map(s => s.node.id))
  const icZoneMap = new Map<string, Zone>()
  for (const s of icSymbols) icZoneMap.set(s.node.id, s.zone)

  const powerWireNets: { net: SchematicNet; pts: PinPt[] }[] = []
  const allPowerNets = [...vccNets, ...(gndNet ? [gndNet] : [])]
  for (const net of allPowerNets) {
    const byZone = new Map<Zone, PinPt[]>()
    for (const conn of (net.connections ?? [])) {
      const dot = conn.indexOf('.')
      const nodeId = dot >= 0 ? conn.substring(0, dot) : conn
      if (!icIdSet.has(nodeId)) continue
      const z = icZoneMap.get(nodeId)!
      const pt = pinRegistry.get(conn) ?? pinRegistryLC.get(conn.toLowerCase())
      if (!pt) continue
      if (!byZone.has(z)) byZone.set(z, [])
      byZone.get(z)!.push(pt)
    }
    for (const pts of byZone.values()) {
      if (pts.length >= 2) powerWireNets.push({ net, pts })
    }
  }

  /* ── Dynamic SVG width ─────────────────────────────────────────────────── */
  let maxX = 0
  for (const pos of boxPos.values()) {
    maxX = Math.max(maxX, pos.x + pos.w + STUB_LEN + 80)
  }
  for (const pt of pinRegistry.values()) {
    maxX = Math.max(maxX, pt.x + 40)
  }
  for (const sym of icSymbols) {
    const pos = boxPos.get(sym.node.id)
    if (pos) maxX = Math.max(maxX, pos.x + sym.node.label.length * CHAR_W + 40)
  }
  const svgW = snap(Math.max(MIN_SVG_W, maxX + 60))

  return {
    icSymbols, passiveSymbols, zones, boxPos, pinRegistry, pinRegistryLC,
    vccNets, gndNet, signalNets,
    passivePlacements,
    firstBoxY, maxBoxBottom,
    svgW,
    svgH: snap(maxBoxBottom + 100),
    powerWireNets,
  }
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* Symbol renderers — precise SVG paths, KiCad / Altium aesthetic             */
/* ═══════════════════════════════════════════════════════════════════════════ */

/* ── Resistor (IEC): 30×10 rectangle, 1px stroke, no fill, 15px leads ────── */
function ResistorSymbol({ cx, cy, color }: { cx: number; cy: number; color: string }) {
  return (
    <g>
      <line x1={cx - 30} y1={cy} x2={cx - 15} y2={cy} stroke={color} strokeWidth={1} />
      <rect x={cx - 15} y={cy - 5} width={30} height={10}
        fill="none" stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 15} y1={cy} x2={cx + 30} y2={cy} stroke={color} strokeWidth={1} />
    </g>
  )
}

/* ── Capacitor: two 12px vertical plates, 3px gap, 15px leads ────────────── */
function CapacitorSymbol({ cx, cy, color }: { cx: number; cy: number; color: string }) {
  return (
    <g>
      <line x1={cx - 17} y1={cy} x2={cx - 1.5} y2={cy} stroke={color} strokeWidth={1} />
      <line x1={cx - 1.5} y1={cy - 6} x2={cx - 1.5} y2={cy + 6}
        stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 1.5} y1={cy - 6} x2={cx + 1.5} y2={cy + 6}
        stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 1.5} y1={cy} x2={cx + 17} y2={cy} stroke={color} strokeWidth={1} />
    </g>
  )
}

/* ── Polarised Capacitor: flat plate + curved plate, "+" marker ──────────── */
function PolarizedCapSymbol({ cx, cy, color }: { cx: number; cy: number; color: string }) {
  return (
    <g>
      <line x1={cx - 17} y1={cy} x2={cx - 1.5} y2={cy} stroke={color} strokeWidth={1} />
      <line x1={cx - 1.5} y1={cy - 6} x2={cx - 1.5} y2={cy + 6}
        stroke={COMP_STROKE} strokeWidth={1.5} />
      <path d={`M${cx + 1.5} ${cy - 6}Q${cx + 5} ${cy} ${cx + 1.5} ${cy + 6}`}
        fill="none" stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 2.5} y1={cy} x2={cx + 17} y2={cy} stroke={color} strokeWidth={1} />
      <text x={cx - 5} y={cy - 9} textAnchor="middle"
        fill={TEXT_MD} fontSize={8} fontWeight={700} fontFamily={MONO}>+</text>
    </g>
  )
}

/* ── Diode: 12px triangle + cathode bar, 15px leads ──────────────────────── */
function DiodeSymbol({ cx, cy, color }: { cx: number; cy: number; color: string }) {
  return (
    <g>
      <line x1={cx - 21} y1={cy} x2={cx - 6} y2={cy} stroke={color} strokeWidth={1} />
      <polygon points={`${cx - 6},${cy - 6} ${cx - 6},${cy + 6} ${cx + 6},${cy}`}
        fill="none" stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 6} y1={cy - 6} x2={cx + 6} y2={cy + 6}
        stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 6} y1={cy} x2={cx + 21} y2={cy} stroke={color} strokeWidth={1} />
    </g>
  )
}

/* ── LED: diode + two 8px emission arrows at 45° up-right ────────────────── */
function LEDSymbol({ cx, cy, color }: { cx: number; cy: number; color: string }) {
  const d = 5.66
  const a1x = cx + 1, a1y = cy - 7
  const a2x = cx + 5, a2y = cy - 5
  return (
    <g>
      <line x1={cx - 21} y1={cy} x2={cx - 6} y2={cy} stroke={color} strokeWidth={1} />
      <polygon points={`${cx - 6},${cy - 6} ${cx - 6},${cy + 6} ${cx + 6},${cy}`}
        fill="none" stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 6} y1={cy - 6} x2={cx + 6} y2={cy + 6}
        stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 6} y1={cy} x2={cx + 21} y2={cy} stroke={color} strokeWidth={1} />
      {/* Arrow 1 */}
      <line x1={a1x} y1={a1y} x2={a1x + d} y2={a1y - d} stroke={LED_ARROW} strokeWidth={1} />
      <line x1={a1x + d} y1={a1y - d} x2={a1x + d - 2.5} y2={a1y - d + 1}
        stroke={LED_ARROW} strokeWidth={1} />
      <line x1={a1x + d} y1={a1y - d} x2={a1x + d - 1} y2={a1y - d + 2.5}
        stroke={LED_ARROW} strokeWidth={1} />
      {/* Arrow 2 */}
      <line x1={a2x} y1={a2y} x2={a2x + d} y2={a2y - d} stroke={LED_ARROW} strokeWidth={1} />
      <line x1={a2x + d} y1={a2y - d} x2={a2x + d - 2.5} y2={a2y - d + 1}
        stroke={LED_ARROW} strokeWidth={1} />
      <line x1={a2x + d} y1={a2y - d} x2={a2x + d - 1} y2={a2y - d + 2.5}
        stroke={LED_ARROW} strokeWidth={1} />
    </g>
  )
}

/* ── Crystal: two plates flanking a rectangle, horizontal leads ──────────── */
function CrystalSymbol({ cx, cy, color }: { cx: number; cy: number; color: string }) {
  return (
    <g>
      <line x1={cx - 25} y1={cy} x2={cx - 8} y2={cy} stroke={color} strokeWidth={1} />
      <line x1={cx - 8} y1={cy - 7} x2={cx - 8} y2={cy + 7}
        stroke={COMP_STROKE} strokeWidth={1.5} />
      <rect x={cx - 5} y={cy - 5} width={10} height={10}
        fill="none" stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 8} y1={cy - 7} x2={cx + 8} y2={cy + 7}
        stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 8} y1={cy} x2={cx + 25} y2={cy} stroke={color} strokeWidth={1} />
    </g>
  )
}

/* ── VCC: vertical line up + horizontal bar + label ──────────────────────── */
function VCCSymbol({ x, y, label, color }: {
  x: number; y: number; label: string; color: string
}) {
  return (
    <g>
      <line x1={x} y1={y} x2={x} y2={y - 14} stroke={color} strokeWidth={2} />
      <polygon points={`${x},${y - 22} ${x - 5},${y - 14} ${x + 5},${y - 14}`}
        fill={color} stroke="none" />
      <text x={x} y={y - 26} textAnchor="middle"
        fill={color} fontSize={8} fontWeight={700} fontFamily={MONO}>{label}</text>
    </g>
  )
}

/* ── GND: three decreasing horizontal bars (KiCad standard) ──────────────── */
function GNDSymbol({ x, y }: { x: number; y: number }) {
  const c = '#64748b'
  return (
    <g>
      <line x1={x} y1={y} x2={x} y2={y + 6}  stroke={c} strokeWidth={2} />
      <line x1={x - 8} y1={y + 6}  x2={x + 8} y2={y + 6}  stroke={c} strokeWidth={2} />
      <line x1={x - 5} y1={y + 10} x2={x + 5} y2={y + 10} stroke={c} strokeWidth={2} />
      <line x1={x - 2} y1={y + 14} x2={x + 2} y2={y + 14} stroke={c} strokeWidth={2} />
    </g>
  )
}

/* ── MOSFET N-channel: insulated gate, body diode, source arrow ──────────── */
function MOSFETSymbol({ cx, cy, bx, by, bh, refDes, label }: {
  cx: number; cy: number; bx: number; by: number; bh: number
  refDes: string; label: string
}) {
  const gateX  = cx - 12
  const chanX  = cx - 8
  const dsX    = cx + 12
  const chTop  = cy - 18
  const chBot  = cy + 18

  return (
    <g>
      {/* Gate electrode (vertical) */}
      <line x1={gateX} y1={chTop} x2={gateX} y2={chBot}
        stroke={COMP_STROKE} strokeWidth={1.5} />
      {/* Gate stub */}
      <line x1={cx - 30} y1={cy} x2={gateX} y2={cy}
        stroke={COMP_STROKE} strokeWidth={1.5} />

      {/* Channel — three segments with insulated-gate gaps */}
      <line x1={chanX} y1={chTop} x2={chanX} y2={cy - 6}
        stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={chanX} y1={cy - 2} x2={chanX} y2={cy + 2}
        stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={chanX} y1={cy + 6} x2={chanX} y2={chBot}
        stroke={COMP_STROKE} strokeWidth={1.5} />

      {/* Drain: horizontal → vertical up */}
      <line x1={chanX} y1={chTop} x2={dsX} y2={chTop}
        stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={dsX} y1={chTop} x2={dsX} y2={cy - 40}
        stroke={COMP_STROKE} strokeWidth={1.5} />

      {/* Source: horizontal → vertical down */}
      <line x1={chanX} y1={chBot} x2={dsX} y2={chBot}
        stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={dsX} y1={chBot} x2={dsX} y2={cy + 40}
        stroke={COMP_STROKE} strokeWidth={1.5} />

      {/* Body connection: mid-channel → D/S vertical */}
      <line x1={chanX} y1={cy} x2={dsX} y2={cy}
        stroke={COMP_STROKE} strokeWidth={1.5} />

      {/* Source arrow (pointing inward toward channel) */}
      <polygon
        points={`${chanX},${chBot} ${chanX + 7},${chBot - 3.5} ${chanX + 7},${chBot + 3.5}`}
        fill={COMP_STROKE} stroke="none" />

      {/* Body diode (anode at source, cathode at drain) */}
      <polygon
        points={`${dsX - 3},${cy + 5} ${dsX + 3},${cy + 5} ${dsX},${cy - 1}`}
        fill="none" stroke={COMP_STROKE} strokeWidth={1} />
      <line x1={dsX - 3} y1={cy - 1} x2={dsX + 3} y2={cy - 1}
        stroke={COMP_STROKE} strokeWidth={1} />

      {/* Ref — 8px above box, left-aligned */}
      <text x={bx} y={by - 8} fill={TEXT_HI}
        fontSize={10} fontWeight={700} fontFamily={MONO}>{refDes}</text>
      {/* Value — 8px below box, left-aligned */}
      <text x={bx} y={by + bh + 16} fill={TEXT_MD}
        fontSize={9} fontFamily={MONO}>{label}</text>

      {/* Pin labels at exact pin endpoints */}
      <text x={cx - 33} y={cy + 4} textAnchor="end"
        fill={TEXT_MD} fontSize={9} fontFamily={MONO}>G</text>
      <text x={dsX + 5} y={cy - 38} fill={TEXT_MD}
        fontSize={9} fontFamily={MONO}>D</text>
      <text x={dsX + 5} y={cy + 44} fill={TEXT_MD}
        fontSize={9} fontFamily={MONO}>S</text>
    </g>
  )
}

/* ── Motor: 40px circle, "M" centred, vertical leads ─────────────────────── */
function MotorSymbol({ cx, cy, bx, by, bh, refDes, label }: {
  cx: number; cy: number; bx: number; by: number; bh: number
  refDes: string; label: string
}) {
  return (
    <g>
      <line x1={cx} y1={cy - 20} x2={cx} y2={cy - 35}
        stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx} y1={cy + 20} x2={cx} y2={cy + 35}
        stroke={COMP_STROKE} strokeWidth={1.5} />
      <circle cx={cx} cy={cy} r={20}
        fill="none" stroke={COMP_STROKE} strokeWidth={1.5} />
      <text x={cx} y={cy + 6} textAnchor="middle"
        fill={TEXT_HI} fontSize={16} fontWeight={700} fontFamily={MONO}>M</text>
      <text x={cx + 5} y={cy - 22} fill={TEXT_MD} fontSize={8} fontFamily={MONO}>+</text>
      <text x={cx + 5} y={cy + 28} fill={TEXT_MD} fontSize={8} fontFamily={MONO}>−</text>
      <text x={bx} y={by - 8} fill={TEXT_HI}
        fontSize={10} fontWeight={700} fontFamily={MONO}>{refDes}</text>
      <text x={bx} y={by + bh + 16} fill={TEXT_MD}
        fontSize={9} fontFamily={MONO}>{label}</text>
    </g>
  )
}

/* ── Connector: rectangle body, pin stubs, numbers left, names right ─────── */
function ConnectorSymbol({ x, y, node, color }: {
  x: number; y: number; node: SchematicNode; color: string
}) {
  const h = snap(Math.max(MIN_BOX_H, node.pins.length * 20 + 20))
  const w = 100
  return (
    <g>
      <rect x={x} y={y} width={w} height={h}
        fill={PANEL} stroke={color} strokeWidth={1.5} rx={2} />
      <text x={x} y={y - 8} fill={TEXT_HI}
        fontSize={10} fontWeight={700} fontFamily={MONO}>{node.id}</text>
      <text x={x} y={y + h + 16} fill={TEXT_MD}
        fontSize={9} fontFamily={MONO}>{node.label}</text>
      {node.pins.map((pin, i) => {
        const py = snap(y + 10 + i * 20 + 10)
        return (
          <g key={pin.id}>
            <line x1={x + w} y1={py} x2={x + w + STUB_LEN} y2={py}
              stroke={color} strokeWidth={1} />
            <line x1={x + 3} y1={py} x2={x + 10} y2={py}
              stroke={color} strokeWidth={1.5} />
            <text x={x + 14} y={py + 3} fill={TEXT_LO}
              fontSize={7} fontFamily={MONO}>{i + 1}</text>
            <text x={x + w - 6} y={py + 3} textAnchor="end" fill={TEXT_MD}
              fontSize={8} fontFamily={MONO}>{pin.label || pin.id}</text>
          </g>
        )
      })}
    </g>
  )
}

/* ── IC / MCU / Sensor / Regulator — KiCad style box ─────────────────────── */
function ICBoxSymbol({ x, y, w, h, node, color }: {
  x: number; y: number; w: number; h: number
  node: SchematicNode; color: string
}) {
  const lp = node.pins.filter(p => pinSide(p) === 'left')
  const rp = node.pins.filter(p => pinSide(p) === 'right')

  return (
    <g>
      <rect x={x} y={y} width={w} height={h}
        fill={PANEL} stroke={color} strokeWidth={1.5} rx={2} />

      {/* Pin-1 dot indicator */}
      <circle cx={x + 8} cy={y + 8} r={2} fill={TEXT_LO} />

      {/* Ref — 8px above box, left-aligned */}
      <text x={x} y={y - 8} fill={TEXT_HI}
        fontSize={10} fontWeight={700} fontFamily={MONO}>{node.id}</text>
      {/* Value — 8px below box, left-aligned */}
      <text x={x} y={y + h + 16} fill={TEXT_MD}
        fontSize={9} fontFamily={MONO}>{node.label}</text>

      {/* Left pins */}
      {lp.map((pin, i) => {
        const py = snap(y + 10 + i * PIN_PITCH + PIN_PITCH / 2)
        const pn = node.pins.indexOf(pin) + 1
        return (
          <g key={pin.id}>
            <line x1={x - STUB_LEN} y1={py} x2={x} y2={py}
              stroke={color} strokeWidth={1} />
            <text x={x - STUB_LEN - 3} y={py + 3} textAnchor="end"
              fill={TEXT_LO} fontSize={7} fontFamily={MONO}>{pn}</text>
            <text x={x + 4} y={py + 3}
              fill={TEXT_MD} fontSize={8} fontFamily={MONO}>{pin.label || pin.id}</text>
          </g>
        )
      })}

      {/* Right pins */}
      {rp.map((pin, i) => {
        const py = snap(y + 10 + i * PIN_PITCH + PIN_PITCH / 2)
        const pn = node.pins.indexOf(pin) + 1
        return (
          <g key={pin.id}>
            <line x1={x + w} y1={py} x2={x + w + STUB_LEN} y2={py}
              stroke={color} strokeWidth={1} />
            <text x={x + w + STUB_LEN + 3} y={py + 3}
              fill={TEXT_LO} fontSize={7} fontFamily={MONO}>{pn}</text>
            <text x={x + w - 4} y={py + 3} textAnchor="end"
              fill={TEXT_MD} fontSize={8} fontFamily={MONO}>{pin.label || pin.id}</text>
          </g>
        )
      })}
    </g>
  )
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* Inline passive symbol picker                                               */
/* ═══════════════════════════════════════════════════════════════════════════ */

function PassiveShape({ kind, cx, cy, color }: {
  kind: string; cx: number; cy: number; color: string
}) {
  switch (kind) {
    case 'resistor':              return <ResistorSymbol cx={cx} cy={cy} color={color} />
    case 'capacitor':             return <CapacitorSymbol cx={cx} cy={cy} color={color} />
    case 'polarized_capacitor':   return <PolarizedCapSymbol cx={cx} cy={cy} color={color} />
    case 'diode':                 return <DiodeSymbol cx={cx} cy={cy} color={color} />
    case 'led':                   return <LEDSymbol cx={cx} cy={cy} color={color} />
    case 'crystal':               return <CrystalSymbol cx={cx} cy={cy} color={color} />
    default:                      return null
  }
}

/* ═══════════════════════════════════════════════════════════════════════════ */
/* Main component                                                             */
/* ═══════════════════════════════════════════════════════════════════════════ */

export default function SchematicSymbols({ netlist }: { netlist: SchematicResult }) {
  const { nodes, nets, warnings = [], validation_errors: ve = [] } = netlist
  const lay = useMemo(() => computeLayout(nodes, nets), [nodes, nets])

  const getPin = (c: string): PinPt | undefined =>
    lay.pinRegistry.get(c) ?? lay.pinRegistryLC.get(c.toLowerCase())
  const hasPin = (c: string): boolean => getPin(c) !== undefined

  /* ── Step 2: Power stub locations (20px from every power/gnd pin) ──────── */
  const powerStubs = useMemo(() => {
    const stubs: { x: number; y: number; stubY: number; label: string; color: string; type: 'vcc' | 'gnd' }[] = []

    for (const vNet of lay.vccNets) {
      const color = vccColor(vNet.label || '')
      for (const conn of (vNet.connections ?? [])) {
        const pt = getPin(conn)
        if (pt) {
          stubs.push({ x: pt.x, y: pt.y, stubY: pt.y - STUB_LEN, label: vNet.label || 'VCC', color, type: 'vcc' })
        }
      }
    }

    if (lay.gndNet) {
      for (const conn of (lay.gndNet.connections ?? [])) {
        const pt = getPin(conn)
        if (pt) {
          stubs.push({ x: pt.x, y: pt.y, stubY: pt.y + STUB_LEN, label: 'GND', color: '#64748b', type: 'gnd' })
        }
      }
    }

    return stubs
  }, [lay])

  /* ── Junction dots (where 3+ wires meet at the same point) ──────────────── */
  const junctions = useMemo(() => {
    const pointData = new Map<string, { x: number; y: number; count: number; color: string }>()
    const addPt = (x: number, y: number, color: string) => {
      const key = `${Math.round(x)},${Math.round(y)}`
      const existing = pointData.get(key)
      if (existing) { existing.count++; existing.color = color }
      else pointData.set(key, { x, y, count: 1, color })
    }
    for (const net of nets) {
      const color = wireColor(net.type || '')
      for (const c of [...new Set(net.connections ?? [])]) {
        const pt = getPin(c)
        if (pt) addPt(pt.x, pt.y, color)
      }
    }
    return [...pointData.values()].filter(p => p.count >= 3)
  }, [nets, lay])

  /* ── Derived state ──────────────────────────────────────────────────────── */
  const hasMsg = warnings.length > 0 || ve.length > 0
  const unplacedPassives = lay.passivePlacements.filter(p => p.unplaced)

  /* ── Diagnostic logging ─────────────────────────────────────────────────── */
  useEffect(() => {
    let wiresDrawn = 0
    const lowEndpoint: string[] = []
    for (const net of lay.signalNets) {
      const pts = [...new Set(net.connections ?? [])].filter(c => hasPin(c))
      if (pts.length >= 2) wiresDrawn++
      else lowEndpoint.push(`${net.id} (${pts.length} endpoints)`)
    }
    console.log(`[Schematic] Total nets processed: ${nets.length}`)
    console.log(`[Schematic] Total wires drawn: ${wiresDrawn}`)
    if (lowEndpoint.length > 0)
      console.warn(`[Schematic] Nets with < 2 resolvable endpoints:`, lowEndpoint)
    if (unplacedPassives.length > 0)
      console.warn(`[Schematic] Unplaced passive nodes:`, unplacedPassives.map(p => ({
        id: p.node.id, label: p.node.label,
        reason: 'no resolvable IC pin endpoints on connected nets',
      })))
  }, [lay, nets, unplacedPassives])

  /* ── Empty state ────────────────────────────────────────────────────────── */
  if (nodes.length === 0) {
    return (
      <div className="schematic-viewer">
        <svg width={MIN_SVG_W} height={120} viewBox={`0 0 ${MIN_SVG_W} 120`} className="schematic-svg">
          <rect width={MIN_SVG_W} height={120} fill={BG} />
          <text x={MIN_SVG_W / 2} y={62} textAnchor="middle" fill={TEXT_LO}
            fontSize={13} fontFamily="system-ui">
            No components to display.
          </text>
        </svg>
      </div>
    )
  }

  /* ═══════════════════════════════════════════════════════════════════════════ */
  /* Render                                                                     */
  /* ═══════════════════════════════════════════════════════════════════════════ */
  return (
    <div className="schematic-viewer">
      {hasMsg && (
        <details className="schematic-messages">
          <summary>
            {[
              ve.length > 0 && `${ve.length} error${ve.length !== 1 ? 's' : ''}`,
              warnings.length > 0 && `${warnings.length} warning${warnings.length !== 1 ? 's' : ''}`,
            ].filter(Boolean).join(' | ')}
          </summary>
          <ul>
            {ve.map((e, i) => <li key={`e${i}`} className="schematic-msg-error">{e}</li>)}
            {warnings.map((w, i) => <li key={`w${i}`} className="schematic-msg-warning">{w}</li>)}
          </ul>
        </details>
      )}

      <div className="schematic-svg-wrap">
        <svg
          width={lay.svgW}
          height={lay.svgH}
          viewBox={`0 0 ${lay.svgW} ${lay.svgH}`}
          className="schematic-svg"
        >
          {/* ── Background ──────────────────────────────────────────────── */}
          <rect width={lay.svgW} height={lay.svgH} fill={BG} />

          {/* ── Zone column labels ──────────────────────────────────────── */}
          {MAIN_ZONES.map(zone => (
            <text key={zone}
              x={COL_X[zone] + 70} y={14}
              textAnchor="middle" fill={ZONE_CLR[zone]}
              fontSize={9} fontWeight={700} letterSpacing={2}
              fontFamily="system-ui,sans-serif">
              {ZONE_LABELS[zone]}
            </text>
          ))}

          {/* ── Step 2: Power stubs (20px from pin endpoints) ──────────── */}
          {powerStubs.map((loc, i) => (
            <g key={`pwr-${i}`}>
              <line x1={loc.x} y1={loc.y} x2={loc.x} y2={loc.stubY}
                stroke={loc.color} strokeWidth={1} />
              {loc.type === 'vcc'
                ? <VCCSymbol x={loc.x} y={loc.stubY} label={loc.label} color={loc.color} />
                : <GNDSymbol x={loc.x} y={loc.stubY} />}
            </g>
          ))}

          {/* ── Step 3: Signal wires (orthogonal elbow, midX routing) ──── */}
          {lay.signalNets.map(net => {
            const color = wireColor(net.type || '')
            const pts = [...new Set(net.connections ?? [])]
              .map(c => { const pt = getPin(c); return pt ? { key: c, ...pt } : null })
              .filter((p): p is { key: string; x: number; y: number } => p !== null)
              .sort((a, b) => a.x - b.x)
            if (pts.length < 2) return null

            const label = net.label || net.id
            const labelW = Math.max(30, label.length * 5 + 12)

            let longestIdx = 0
            let longestLen = 0
            for (let i = 0; i < pts.length - 1; i++) {
              const len = Math.abs(pts[i + 1].x - pts[i].x) + Math.abs(pts[i + 1].y - pts[i].y)
              if (len > longestLen) { longestLen = len; longestIdx = i }
            }

            return (
              <g key={net.id}>
                {pts.slice(0, -1).map((pa, i) => {
                  const pb = pts[i + 1]
                  return (
                    <g key={i}>
                      <path d={routeSignalWire(pa.x, pa.y, pb.x, pb.y)}
                        stroke={color} strokeWidth={1} fill="none" />
                      {i === longestIdx && (() => {
                        const mid = routeSignalMid(pa.x, pa.y, pb.x, pb.y)
                        const lx = Math.min(Math.max(mid.x, 40), lay.svgW - 40)
                        return (
                          <>
                            <rect
                              x={lx - labelW / 2} y={mid.y - 7}
                              width={labelW} height={14}
                              fill="#ffffff" rx={7} stroke={color}
                              strokeWidth={0.5} strokeOpacity={0.4} />
                            <text x={lx} y={mid.y + 3} textAnchor="middle"
                              fill={color} fontSize={8} fontFamily={MONO}>
                              {label}
                            </text>
                          </>
                        )
                      })()}
                    </g>
                  )
                })}
              </g>
            )
          })}

          {/* ── Step 3b: Power wires between IC components ──────────── */}
          {lay.powerWireNets.map((pw, idx) => {
            const net = pw.net
            const t = (net.type || '').toLowerCase()
            const color = t === 'power' ? vccColor(net.label || '') : '#64748b'
            const sorted = [...pw.pts].sort((a, b) => a.y - b.y || a.x - b.x)
            return (
              <g key={`pwr-wire-${idx}`}>
                {sorted.slice(0, -1).map((pa, i) => {
                  const pb = sorted[i + 1]
                  return (
                    <path key={i} d={elbowPath(pa.x, pa.y, pb.x, pb.y)}
                      stroke={color} strokeWidth={1} fill="none" />
                  )
                })}
              </g>
            )
          })}

          {/* ── Step 4: Passive symbols + labels ───────────────────────── */}
          {lay.passivePlacements.map(ps => {
            if (ps.unplaced) return null
            const { node, kind, cx, cy, color, netA, netB } = ps
            const isBelow = kind === 'diode' || kind === 'led'
            const hs = passiveHalfSpan(kind)

            let labelY = isBelow ? cy + 18 : cy - 14
            for (const pos of lay.boxPos.values()) {
              if (cx > pos.x - 30 && cx < pos.x + pos.w + 30 &&
                  labelY > pos.y - 10 && labelY < pos.y + pos.h + 10) {
                labelY = isBelow ? pos.y + pos.h + 16 : pos.y - 12
              }
            }

            const isAGnd = (netA?.type || '').toLowerCase() === 'ground' || (netA?.type || '').toLowerCase() === 'gnd'
            const isAPwr = (netA?.type || '').toLowerCase() === 'power'
            const isBGnd = (netB?.type || '').toLowerCase() === 'ground' || (netB?.type || '').toLowerCase() === 'gnd'
            const isBPwr = (netB?.type || '').toLowerCase() === 'power'

            return (
              <g key={`sym-${node.id}`}>
                <PassiveShape kind={kind} cx={cx} cy={cy} color={color} />
                <text
                  x={cx} y={labelY}
                  textAnchor="middle"
                  fill={TEXT_MD} fontSize={8} fontFamily={MONO}>
                  {passiveValueLabel(node.label)}
                </text>
                {isAGnd && <GNDSymbol x={cx - hs} y={cy} />}
                {isAPwr && <VCCSymbol x={cx - hs} y={cy} label={netA!.label || 'VCC'} color={vccColor(netA!.label || '')} />}
                {isBGnd && <GNDSymbol x={cx + hs} y={cy} />}
                {isBPwr && <VCCSymbol x={cx + hs} y={cy} label={netB!.label || 'VCC'} color={vccColor(netB!.label || '')} />}
              </g>
            )
          })}

          {/* ── Step 5: IC boxes AFTER wires so boxes sit on top ────────── */}
          {MAIN_ZONES.flatMap(zone =>
            lay.zones[zone].map(sym => {
              const pos = lay.boxPos.get(sym.node.id)!
              const color = ZONE_CLR[zone]

              if (sym.kind === 'mosfet') {
                const cx = snap(pos.x + pos.w / 2)
                const cy = snap(pos.y + pos.h / 2)
                return (
                  <MOSFETSymbol key={sym.node.id}
                    cx={cx} cy={cy}
                    bx={pos.x} by={pos.y} bh={pos.h}
                    refDes={sym.node.id} label={sym.node.label} />
                )
              }

              if (sym.kind === 'motor') {
                const cx = snap(pos.x + pos.w / 2)
                const cy = snap(pos.y + pos.h / 2)
                return (
                  <MotorSymbol key={sym.node.id}
                    cx={cx} cy={cy}
                    bx={pos.x} by={pos.y} bh={pos.h}
                    refDes={sym.node.id} label={sym.node.label} />
                )
              }

              if (sym.kind === 'connector') {
                return (
                  <ConnectorSymbol key={sym.node.id}
                    x={pos.x} y={pos.y} node={sym.node} color={color} />
                )
              }

              return (
                <ICBoxSymbol key={sym.node.id}
                  x={pos.x} y={pos.y} w={pos.w} h={pos.h}
                  node={sym.node} color={color} />
              )
            })
          )}

          {/* ── Junction dots (r=3 filled, where 3+ wires meet) ────────── */}
          {junctions.map((j, i) => (
            <circle key={`j-${i}`} cx={j.x} cy={j.y} r={3} fill={j.color} />
          ))}

          {/* ── Unplaced passives row ──────────────────────────────────── */}
          {unplacedPassives.length > 0 && (() => {
            let rowX = 24
            const rowY = lay.maxBoxBottom + 60
            return (
              <g>
                <text x={20} y={rowY - 10} fill={TEXT_LO} fontSize={7}
                  letterSpacing={1.5} fontFamily="system-ui">
                  UNPLACED
                </text>
                {unplacedPassives.map(ps => {
                  const x = rowX
                  const w = Math.max(80, (ps.node.id.length + ps.node.label.length + 2) * 6 + 30)
                  rowX += w + 16
                  return (
                    <g key={ps.node.id}>
                      <PassiveShape kind={ps.kind} cx={x + w / 2} cy={rowY + 10} color={TEXT_LO} />
                      <text x={x + w / 2} y={rowY - 4} textAnchor="middle"
                        fill={TEXT_LO} fontSize={10} fontWeight={700} fontFamily={MONO}>
                        {ps.node.id}
                      </text>
                      <text x={x + w / 2} y={rowY + 28} textAnchor="middle"
                        fill={TEXT_LO} fontSize={9} fontFamily={MONO}>
                        {ps.node.label}
                      </text>
                    </g>
                  )
                })}
              </g>
            )
          })()}
        </svg>
      </div>
    </div>
  )
}
