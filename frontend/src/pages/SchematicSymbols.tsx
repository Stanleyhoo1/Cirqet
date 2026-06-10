import { useMemo, useState, useCallback, useRef } from 'react'
import type { SchematicResult, SchematicNode, SchematicNet, SchematicPin } from '../lib/schematic'
import './schematic.css'

// ─── Types ────────────────────────────────────────────────────────────────────

type Zone = 'power' | 'mcu' | 'sensors' | 'actuators'
type ComponentKind =
  | 'mcu' | 'resistor' | 'capacitor' | 'led' | 'diode'
  | 'mosfet_n' | 'mosfet_p' | 'crystal' | 'button'
  | 'voltage_regulator' | 'sensor' | 'connector'
  | 'vcc' | 'gnd' | 'power_flag'
type PassiveRole = 'decoupling' | 'crystal-load' | 'pull-up' | 'pull-down' | 'series' | 'unknown'

interface Point { x: number; y: number }
interface Seg { x1: number; y1: number; x2: number; y2: number }

interface PlacedNode {
  node: SchematicNode; kind: ComponentKind; zone: Zone
  cx: number; cy: number; w: number; h: number
}

interface InlinePassive {
  node: SchematicNode; kind: ComponentKind
  cx: number; cy: number; vertical: boolean
  powerEnd: 'pin1' | 'pin2' | null
  powerType: 'vcc' | 'gnd' | null
  powerLabel: string; color: string
}

interface WireRoute {
  net: SchematicNet; segments: Seg[]
  junctions: Point[]; labelPos: Point; color: string
}

interface PowerStub {
  x: number; y: number; type: 'vcc' | 'gnd'; label: string; color: string
}

interface Label {
  key: string; text: string; x: number; y: number
  anchor: 'start' | 'middle' | 'end'
  fontSize: number; fill: string; fontFamily: string
  fontWeight?: number; priority: number
  bx: number; by: number; bw: number; bh: number
}

interface LayoutData {
  components: PlacedNode[]
  inlinePassives: InlinePassive[]
  pinPos: Map<string, Point>
  wires: WireRoute[]
  powerStubs: PowerStub[]
  junctions: Point[]
  labels: Label[]
  bounds: { minX: number; minY: number; maxX: number; maxY: number }
}

// ─── Constants ────────────────────────────────────────────────────────────────

const BG = '#0f172a'
const COMP_BODY = '#1e293b'
const COMP_STROKE = '#94a3b8'
const WIRE_SIG = '#38bdf8'
const WIRE_PWR = '#f472b6'
const WIRE_GND = '#a78bfa'
const REF_CLR = '#e2e8f0'
const PIN_CLR = '#94a3b8'
const HIGHLIGHT = '#7dd3fc'
const LED_EMIT = '#fbbf24'
const MONO = 'ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace'
const SANS = 'system-ui,sans-serif'

const ZONES: Zone[] = ['power', 'mcu', 'sensors', 'actuators']
const ZONE_LABEL: Record<Zone, string> = { power: 'POWER', mcu: 'MCU', sensors: 'SENSORS', actuators: 'ACTUATORS' }
const ZONE_CLR: Record<Zone, string> = { power: '#fbbf24', mcu: '#818cf8', sensors: '#34d399', actuators: '#fb923c' }
const POWER_TYPES = new Set(['power', 'ground', 'gnd'])
const MCU_X = 250
const MCU_TOP_Y = 60
const WIRE_GAP = 100
const POWER_X = 60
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
  if (u.includes('3V3') || u.includes('3.3')) return '#22c55e'
  if (u.includes('12')) return '#ef4444'
  return WIRE_PWR
}

// ─── Demo Netlist ─────────────────────────────────────────────────────────────

const DEMO: SchematicResult = {
  nodes: [
    { id: 'U1', label: 'ATmega328P', type: 'mcu', pins: [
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
    ]},
    { id: 'U2', label: 'AMS1117-3.3', type: 'voltage_regulator', pins: [
      { id: 'IN', label: 'IN', side: 'left' },
      { id: 'OUT', label: 'OUT', side: 'right' },
      { id: 'GND', label: 'GND', side: 'left' },
    ]},
    { id: 'C1', label: '100nF', type: 'capacitor', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'C2', label: '100nF', type: 'capacitor', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'Y1', label: '16MHz', type: 'crystal', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'C3', label: '22pF', type: 'capacitor', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'C4', label: '22pF', type: 'capacitor', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'D1', label: 'Red LED', type: 'led', pins: [
      { id: 'anode', label: 'A' }, { id: 'cathode', label: 'K' },
    ]},
    { id: 'R1', label: '330Ω', type: 'resistor', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'SW1', label: 'Reset', type: 'button', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'R2', label: '10kΩ', type: 'resistor', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'U3', label: 'BME280', type: 'sensor', pins: [
      { id: 'VCC', label: 'VCC', side: 'left' },
      { id: 'GND', label: 'GND', side: 'left' },
      { id: 'SDA', label: 'SDA', side: 'right' },
      { id: 'SCL', label: 'SCL', side: 'right' },
    ]},
    { id: 'R3', label: '4.7kΩ', type: 'resistor', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'R4', label: '4.7kΩ', type: 'resistor', pins: [{ id: '1' }, { id: '2' }] },
    { id: 'J1', label: 'Power In', type: 'connector', pins: [
      { id: 'VIN', label: 'VIN' }, { id: 'GND', label: 'GND' },
    ]},
  ],
  nets: [
    { id: 'VCC', label: 'VCC', type: 'power', connections: [
      'U1.VCC', 'U2.OUT', 'C1.1', 'C2.1', 'R2.1', 'R3.1', 'R4.1', 'U3.VCC',
    ]},
    { id: 'GND', label: 'GND', type: 'ground', connections: [
      'U1.GND', 'U2.GND', 'C1.2', 'C2.2', 'C3.2', 'C4.2',
      'D1.cathode', 'SW1.2', 'U3.GND', 'J1.GND',
    ]},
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
  if (['motor', 'pump', 'relay', 'actuator', 'speaker'].includes(t)) return 'sensor'
  if (['header', 'terminal', 'barrel_jack'].includes(t)) return 'connector'
  if (t === 'vcc' || (t === 'power' && node.pins.length <= 1)) return 'vcc'
  if (t === 'gnd' || t === 'ground') return 'gnd'
  if (t === 'power_flag') return 'power_flag'
  const id = node.id
  if (/^R\d/i.test(id)) return 'resistor'
  if (/^C\d/i.test(id)) return 'capacitor'
  if (/^D\d/i.test(id)) return /led/i.test(node.label) ? 'led' : 'diode'
  if (/^Q\d/i.test(id)) return 'mosfet_n'
  if (/^Y\d/i.test(id) || /^X\d/i.test(id)) return 'crystal'
  if (/^SW\d/i.test(id) || /^S\d/i.test(id)) return 'button'
  if (/^U\d/i.test(id) && node.pins.length > 6) return 'mcu'
  if (/^U\d/i.test(id)) return 'sensor'
  if (/^J\d/i.test(id)) return 'connector'
  if (/crystal|xtal|osc/i.test(node.label)) return 'crystal'
  if (/mosfet/i.test(node.label)) return 'mosfet_n'
  if (/motor|pump/i.test(node.label)) return 'sensor'
  return 'sensor'
}

const INLINE_KINDS = new Set<ComponentKind>(['resistor', 'capacitor'])
const ZONE_PLACED = new Set<ComponentKind>([
  'mcu', 'voltage_regulator', 'sensor', 'connector', 'led', 'diode',
  'mosfet_n', 'mosfet_p', 'crystal', 'button',
])

function assignZone(kind: ComponentKind, node: SchematicNode, nets: SchematicNet[], zoneMap: Map<string, Zone>): Zone {
  const t = node.type.toLowerCase()
  const label = node.label.toLowerCase()

  if (['vcc', 'gnd', 'power_flag', 'voltage_regulator', 'power_supply', 'regulator'].includes(t)
      || label.includes('regulator') || label.includes('power supply'))
    return 'power'

  if (t === 'mcu' || t === 'microcontroller'
      || label.includes('arduino') || label.includes('atmega') || label.includes('esp'))
    return 'mcu'

  if (['motor', 'pump', 'relay', 'speaker', 'actuator', 'mosfet_n', 'mosfet_p'].includes(t)
      || label.includes('motor') || label.includes('pump') || label.includes('driver')
      || label.includes('mosfet'))
    return 'actuators'

  if (['sensor', 'crystal', 'oscillator'].includes(t)
      || label.includes('sensor') || label.includes('moisture') || label.includes('temp'))
    return 'sensors'

  if (kind === 'led' || kind === 'diode' || t === 'led' || t === 'diode'
      || label.includes('led') || label.includes('diode'))
    return 'actuators'

  if (kind === 'vcc' || kind === 'gnd' || kind === 'power_flag' || kind === 'voltage_regulator') return 'power'
  if (kind === 'mcu') return 'mcu'
  if (kind === 'sensor' || kind === 'button') return 'sensors'
  if (kind === 'crystal') return 'sensors'
  if (kind === 'mosfet_n' || kind === 'mosfet_p') return 'actuators'

  if (kind === 'connector' || ['connector', 'barrel_jack', 'header', 'terminal'].includes(t)) {
    const allPower = node.pins.every(p => {
      const conn = `${node.id}.${p.id}`
      return nets.some(n => POWER_TYPES.has(n.type.toLowerCase()) && n.connections.includes(conn))
    })
    return allPower ? 'power' : 'actuators'
  }

  for (const net of nets) {
    if (!net.connections.some(c => c.startsWith(node.id + '.'))) continue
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

// ─── Component Geometry ───────────────────────────────────────────────────────

function compDims(node: SchematicNode, kind: ComponentKind): { w: number; h: number } {
  switch (kind) {
    case 'mcu': {
      const lp = node.pins.filter(p => getPinSide(p) === 'left').length
      const rp = node.pins.filter(p => getPinSide(p) === 'right').length
      const maxP = Math.max(lp, rp)
      const maxLbl = Math.max(...node.pins.map(p => (p.label || p.id).length), 0)
      return { w: Math.max(150, maxLbl * 7 + 60), h: maxP * PIN_PITCH + PIN_PAD * 2 }
    }
    case 'voltage_regulator': return { w: 100, h: 60 }
    case 'sensor': {
      const lp = node.pins.filter(p => getPinSide(p) === 'left').length
      const rp = node.pins.filter(p => getPinSide(p) === 'right').length
      return { w: 100, h: Math.max(lp, rp) * PIN_PITCH + PIN_PAD * 2 }
    }
    case 'connector': return { w: 60, h: node.pins.length * PIN_PITCH + 20 }
    case 'mosfet_n': case 'mosfet_p': return { w: 60, h: 70 }
    case 'crystal': return { w: 50, h: 24 }
    case 'button': return { w: 40, h: 24 }
    case 'led': case 'diode': return { w: 50, h: 24 }
    case 'resistor': return { w: 70, h: 20 }
    case 'capacitor': return { w: 34, h: 20 }
    default: return { w: 80, h: 60 }
  }
}

const HALF_SPAN: Partial<Record<ComponentKind, number>> = {
  resistor: 35, capacitor: 17, led: 25, diode: 25, crystal: 25, button: 20,
}

function compPinOffsets(node: SchematicNode, kind: ComponentKind, w: number, h: number): Map<string, Point> {
  const pins = new Map<string, Point>()
  switch (kind) {
    case 'mcu': case 'sensor': {
      const lp = node.pins.filter(p => getPinSide(p) === 'left')
      const rp = node.pins.filter(p => getPinSide(p) === 'right')
      lp.forEach((p, i) => pins.set(p.id, { x: -w / 2 - STUB, y: -h / 2 + PIN_PAD + i * PIN_PITCH }))
      rp.forEach((p, i) => pins.set(p.id, { x: w / 2 + STUB, y: -h / 2 + PIN_PAD + i * PIN_PITCH }))
      break
    }
    case 'voltage_regulator': {
      const inp = node.pins.find(p => /^in$/i.test(p.id))
      const outp = node.pins.find(p => /^out$/i.test(p.id))
      const gndp = node.pins.find(p => /^gnd$/i.test(p.id))
      if (inp) pins.set(inp.id, { x: -w / 2 - STUB, y: 0 })
      if (outp) pins.set(outp.id, { x: w / 2 + STUB, y: 0 })
      if (gndp) pins.set(gndp.id, { x: -w / 2 - STUB, y: 20 })
      break
    }
    case 'connector':
      node.pins.forEach((p, i) => pins.set(p.id, { x: w / 2 + STUB, y: -h / 2 + 10 + i * PIN_PITCH }))
      break
    case 'mosfet_n': case 'mosfet_p': {
      const gate = node.pins.find(p => /gate/i.test(p.id) || /gate/i.test(p.label || '')) || node.pins[0]
      const drain = node.pins.find(p => /drain/i.test(p.id) || /drain/i.test(p.label || '')) || node.pins[1]
      const source = node.pins.find(p => /source/i.test(p.id) || /source/i.test(p.label || '')) || node.pins[2]
      if (gate) pins.set(gate.id, { x: -30, y: 0 })
      if (drain) pins.set(drain.id, { x: 10, y: -35 })
      if (source) pins.set(source.id, { x: 10, y: 35 })
      break
    }
    case 'led': case 'diode': {
      const a = node.pins.find(p => /anode/i.test(p.id)) || node.pins[0]
      const k = node.pins.find(p => /cathode/i.test(p.id)) || node.pins[1]
      if (a) pins.set(a.id, { x: -25, y: 0 })
      if (k) pins.set(k.id, { x: 25, y: 0 })
      break
    }
    case 'crystal': case 'button':
      if (node.pins[0]) pins.set(node.pins[0].id, { x: -(HALF_SPAN[kind] ?? 20), y: 0 })
      if (node.pins[1]) pins.set(node.pins[1].id, { x: (HALF_SPAN[kind] ?? 20), y: 0 })
      break
    case 'resistor':
      if (node.pins[0]) pins.set(node.pins[0].id, { x: -35, y: 0 })
      if (node.pins[1]) pins.set(node.pins[1].id, { x: 35, y: 0 })
      break
    case 'capacitor':
      if (node.pins[0]) pins.set(node.pins[0].id, { x: -17, y: 0 })
      if (node.pins[1]) pins.set(node.pins[1].id, { x: 17, y: 0 })
      break
    default: {
      const lp = node.pins.filter(p => getPinSide(p) === 'left')
      const rp = node.pins.filter(p => getPinSide(p) === 'right')
      lp.forEach((p, i) => pins.set(p.id, { x: -w / 2 - STUB, y: -h / 2 + PIN_PAD + i * PIN_PITCH }))
      rp.forEach((p, i) => pins.set(p.id, { x: w / 2 + STUB, y: -h / 2 + PIN_PAD + i * PIN_PITCH }))
    }
  }
  return pins
}

// ─── Layout Engine ────────────────────────────────────────────────────────────

function computeLayout(result: SchematicResult): LayoutData {
  const { nodes, nets } = result
  const classified = nodes.map(n => ({ node: n, kind: detectKind(n) }))
  const kindMap = new Map<string, ComponentKind>()
  for (const c of classified) kindMap.set(c.node.id, c.kind)

  // Detect LED series chains: MCU → resistor → LED → GND
  // Try BOTH LED pins — skip pins on power/ground nets (the cathode→GND path)
  const ledChainIds = new Set<string>()
  const ledChains: { led: typeof classified[0]; res: typeof classified[0]; mcuConn: string; resPin1Id: string; resPin2Id: string }[] = []
  for (const c of classified) {
    if (c.kind !== 'led') continue
    for (const ledPin of c.node.pins) {
      if (ledChainIds.has(c.node.id)) break
      const ledPinConn = `${c.node.id}.${ledPin.id}`
      const ledPinNet = nets.find(n => n.connections.includes(ledPinConn))
      if (!ledPinNet || POWER_TYPES.has(ledPinNet.type.toLowerCase())) continue
      for (const rc of ledPinNet.connections) {
        if (rc === ledPinConn) continue
        const rNid = rc.split('.')[0]
        if (kindMap.get(rNid) !== 'resistor') continue
        const rNode = nodes.find(n => n.id === rNid)
        if (!rNode || rNode.pins.length !== 2) continue
        const rPinId = rc.split('.')[1]
        const otherRPin = rNode.pins.find(p => p.id !== rPinId)
        if (!otherRPin) continue
        const otherRConn = `${rNid}.${otherRPin.id}`
        const otherRNet = nets.find(n => n.connections.includes(otherRConn))
        if (!otherRNet || POWER_TYPES.has(otherRNet.type.toLowerCase())) continue
        for (const mc of otherRNet.connections) {
          if (mc === otherRConn) continue
          if (kindMap.get(mc.split('.')[0]) !== 'mcu') continue
          ledChains.push({ led: c, res: { node: rNode, kind: 'resistor' }, mcuConn: mc, resPin1Id: otherRPin.id, resPin2Id: rPinId })
          ledChainIds.add(c.node.id)
          ledChainIds.add(rNid)
          break
        }
        if (ledChainIds.has(c.node.id)) break
      }
    }
  }

  const passiveCandidates = classified.filter(c => INLINE_KINDS.has(c.kind) && !ledChainIds.has(c.node.id))

  const zoneMap = new Map<string, Zone>()
  for (const c of classified) {
    if (!INLINE_KINDS.has(c.kind) && !ledChainIds.has(c.node.id)) {
      zoneMap.set(c.node.id, assignZone(c.kind, c.node, nets, zoneMap))
    }
  }

  // Detect MCU-adjacent crystals for special placement
  const mcuEntry = classified.find(c => c.kind === 'mcu')
  const mcuAdjacentCrystalIds = new Set<string>()
  if (mcuEntry) {
    for (const c of classified) {
      if (c.kind !== 'crystal') continue
      const connToMCU = nets.some(n => {
        const hasCrystal = n.connections.some(cn => cn.startsWith(c.node.id + '.'))
        const hasMCU = n.connections.some(cn => cn.split('.')[0] === mcuEntry.node.id)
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

  function registerPins(node: SchematicNode, kind: ComponentKind, cx: number, cy: number, w: number, h: number) {
    const offsets = compPinOffsets(node, kind, w, h)
    for (const [pid, off] of offsets) {
      pinPos.set(`${node.id}.${pid}`, { x: cx + off.x, y: cy + off.y })
    }
  }

  if (mcuEntry) {
    const dims = compDims(mcuEntry.node, 'mcu')
    const cx = MCU_X
    const cy = MCU_TOP_Y + dims.h / 2
    mcuComp = { node: mcuEntry.node, kind: 'mcu' as ComponentKind, zone: 'mcu' as Zone, cx, cy, w: dims.w, h: dims.h }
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

      const net = nets.find(n => n.connections.some(c => c === pinConn || c.toLowerCase() === pinConn.toLowerCase()))
      if (!net || POWER_TYPES.has(net.type.toLowerCase())) continue

      const side = getPinSide(pin)

      for (const conn of net.connections) {
        const nid = conn.split('.')[0]
        if (nid === mcuComp.node.id || ledChainIds.has(nid) || mcuAdjacentCrystalIds.has(nid)) continue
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

        const passiveNode = nodes.find(n => n.id === nid)
        if (!passiveNode || passiveNode.pins.length !== 2) continue

        const passivePinId = conn.split('.')[1]
        const otherPin = passiveNode.pins.find(p => p.id !== passivePinId)
        if (!otherPin) continue

        const otherNet = nets.find(n => n.connections.includes(`${nid}.${otherPin.id}`))
        if (!otherNet || POWER_TYPES.has(otherNet.type.toLowerCase())) continue

        for (const conn2 of otherNet.connections) {
          const nid2 = conn2.split('.')[0]
          if (nid2 === nid || nid2 === mcuComp.node.id || ledChainIds.has(nid2) || mcuAdjacentCrystalIds.has(nid2)) continue
          const nk2 = kindMap.get(nid2)
          if (!nk2 || INLINE_KINDS.has(nk2) || ['vcc', 'gnd', 'power_flag', 'mcu'].includes(nk2)) continue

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
      const entry = classified.find(c => c.node.id === targetId)
      if (!entry) continue

      const dims = compDims(entry.node, entry.kind)
      const avgY = info.pinYs.reduce((s, y) => s + y, 0) / info.pinYs.length
      const zone = zoneMap.get(targetId) || 'sensors' as Zone

      components.push({ node: entry.node, kind: entry.kind, zone, cx: rightColumnX, cy: avgY, w: dims.w, h: dims.h })
      registerPins(entry.node, entry.kind, rightColumnX, avgY, dims.w, dims.h)
      placedIds.add(targetId)
    }

    // Resolve right-side vertical overlaps
    const rightComps = components.filter(c => c.node.id !== mcuComp!.node.id && c.cx > mcuComp!.cx)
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
      const entry = classified.find(c => c.node.id === targetId)
      if (!entry) continue

      const dims = compDims(entry.node, entry.kind)
      const avgY = info.pinYs.reduce((s, y) => s + y, 0) / info.pinYs.length
      const zone = zoneMap.get(targetId) || 'sensors' as Zone

      components.push({ node: entry.node, kind: entry.kind, zone, cx: leftConnX, cy: avgY, w: dims.w, h: dims.h })
      registerPins(entry.node, entry.kind, leftConnX, avgY, dims.w, dims.h)
      placedIds.add(targetId)
    }
  }

  // ── Phase 3: Place crystals adjacent to MCU ───────────────────────────────

  for (const crystalId of mcuAdjacentCrystalIds) {
    const c = classified.find(cc => cc.node.id === crystalId)
    if (!c || !mcuComp) continue
    const crystalNets = nets.filter(n => n.connections.some(cn => cn.startsWith(c.node.id + '.')))
    const mcuPinYs: number[] = []
    let mcuPinSide: 'left' | 'right' = 'right'
    for (const net of crystalNets) {
      for (const conn of net.connections) {
        if (conn.startsWith(mcuComp.node.id + '.')) {
          const pt = pinPos.get(conn)
          if (pt) { mcuPinYs.push(pt.y); mcuPinSide = pt.x < mcuComp.cx ? 'left' : 'right' }
        }
      }
    }
    const dims = compDims(c.node, c.kind)
    const avgY = mcuPinYs.length > 0 ? mcuPinYs.reduce((s, y) => s + y, 0) / mcuPinYs.length : mcuComp.cy
    const cx = mcuPinSide === 'right'
      ? mcuComp.cx + mcuComp.w / 2 + STUB + 75
      : mcuComp.cx - mcuComp.w / 2 - STUB - 75
    const comp: PlacedNode = { node: c.node, kind: c.kind, zone: 'sensors' as Zone, cx, cy: avgY, w: dims.w, h: dims.h }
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
    components.push({ node: c.node, kind: c.kind, zone: 'power', cx: POWER_X, cy: powerY + dims.h / 2, w: dims.w, h: dims.h })
    registerPins(c.node, c.kind, POWER_X, powerY + dims.h / 2, dims.w, dims.h)
    placedIds.add(c.node.id)
    powerY += dims.h + 40
  }

  // ── Phase 5: Place remaining unplaced non-passive components ──────────────

  let remainingY = Math.max(powerY, mcuComp ? mcuComp.cy + mcuComp.h / 2 + SPACING : MCU_TOP_Y)
  for (const c of classified) {
    if (placedIds.has(c.node.id) || ledChainIds.has(c.node.id) || mcuAdjacentCrystalIds.has(c.node.id)) continue
    if (INLINE_KINDS.has(c.kind)) continue

    const dims = compDims(c.node, c.kind)
    const zone = zoneMap.get(c.node.id) || 'sensors' as Zone
    const cx = mcuComp ? mcuComp.cx + mcuComp.w / 2 + STUB + WIRE_GAP : 300
    components.push({ node: c.node, kind: c.kind, zone, cx, cy: remainingY + dims.h / 2, w: dims.w, h: dims.h })
    registerPins(c.node, c.kind, cx, remainingY + dims.h / 2, dims.w, dims.h)
    placedIds.add(c.node.id)
    remainingY += dims.h + SPACING
  }

  // Register label-based pin aliases for all placed components
  for (const comp of components) {
    for (const pin of comp.node.pins) {
      if (pin.label && pin.label !== pin.id) {
        const pt = pinPos.get(`${comp.node.id}.${pin.id}`)
        if (pt && !pinPos.has(`${comp.node.id}.${pin.label}`)) pinPos.set(`${comp.node.id}.${pin.label}`, pt)
      }
    }
  }

  const pinPosLC = new Map<string, Point>()
  for (const [k, v] of pinPos) pinPosLC.set(k.toLowerCase(), v)
  const getPin = (c: string): Point | undefined => pinPos.get(c) ?? pinPosLC.get(c.toLowerCase())
  const setPin = (c: string, p: Point) => { pinPos.set(c, p); pinPosLC.set(c.toLowerCase(), p) }

  const inlinePassives: InlinePassive[] = []
  const placedPassiveIds = new Set<string>()
  const powerStubs: PowerStub[] = []

  function findNetForConn(conn: string): SchematicNet | undefined {
    return nets.find(n => n.connections.some(c => c === conn || c.toLowerCase() === conn.toLowerCase()))
  }

  // ── Phase 2c: Place LED chains inline from MCU pins ─────────────────────

  for (const chain of ledChains) {
    const mcuPt = getPin(chain.mcuConn)
    if (!mcuPt || !mcuComp) continue
    const resCy = mcuPt.y
    // Resistor pin1 (MCU side) at MCU_pin + 20, pin2 at MCU_pin + 90
    const resPin1X = mcuPt.x + 20
    const resPin2X = mcuPt.x + 90
    const resCx = (resPin1X + resPin2X) / 2
    setPin(`${chain.res.node.id}.${chain.resPin1Id}`, { x: resPin1X, y: resCy })
    setPin(`${chain.res.node.id}.${chain.resPin2Id}`, { x: resPin2X, y: resCy })
    inlinePassives.push({
      node: chain.res.node, kind: 'resistor', cx: resCx, cy: resCy, vertical: false,
      powerEnd: null, powerType: null, powerLabel: '', color: WIRE_SIG,
    })
    placedPassiveIds.add(chain.res.node.id)
    // LED anode at resistor_pin2 + 20, cathode 50px further
    const ledAnodeX = resPin2X + 20
    const ledCx = ledAnodeX + 25
    const ledCy = resCy
    const ledDims = compDims(chain.led.node, chain.led.kind)
    components.push({ node: chain.led.node, kind: chain.led.kind, zone: 'actuators', cx: ledCx, cy: ledCy, w: ledDims.w, h: ledDims.h })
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
    for (const cn of dn1.connections) {
      if (flybackIds.has(c.node.id)) break
      const nid = cn.split('.')[0]
      const nidKind = kindMap.get(nid)
      if (nid === c.node.id || (nidKind && INLINE_KINDS.has(nidKind))) continue
      if (!dn2.connections.some(cn2 => cn2.split('.')[0] === nid)) continue
      const target = components.find(comp => comp.node.id === nid)
      if (!target) continue
      const existing = components.find(comp => comp.node.id === c.node.id)
      if (!existing) continue
      existing.cx = target.cx + target.w / 2 + 60
      existing.cy = target.cy
      existing.zone = target.zone
      registerPins(c.node, c.kind, existing.cx, existing.cy, existing.w, existing.h)
      flybackIds.add(c.node.id)
    }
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
      return (pwNet.type.toLowerCase() === 'ground' || pwNet.type.toLowerCase() === 'gnd') ? 'pull-down' : 'pull-up'
    }
    return 'series'
  }

  function findSigAnchor(sigNet: SchematicNet, excludeId: string, preferKind?: ComponentKind): Point | null {
    if (preferKind) {
      for (const cn of sigNet.connections) {
        const nid = cn.split('.')[0]
        if (nid === excludeId) continue
        if (kindMap.get(nid) === preferKind) { const pt = getPin(cn); if (pt) return pt }
      }
    }
    for (const cn of sigNet.connections) {
      if (cn.startsWith(excludeId + '.')) continue
      const pt = getPin(cn)
      if (pt) return pt
    }
    return null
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
      const pw2 = POWER_TYPES.has(net2.type.toLowerCase())

      switch (role) {
        case 'decoupling': {
          let targetComp: PlacedNode | null = null
          const labelHint = c.node.label.match(/\(([^)]+)\)/i)
          if (labelHint) {
            const hint = labelHint[1].toLowerCase()
            targetComp = components.find(comp =>
              comp.node.label.toLowerCase().includes(hint)
              || comp.node.id.toLowerCase() === hint
            ) ?? null
          }
          if (!targetComp) {
            const candidateIds: string[] = []
            for (const net of [net1, net2]) {
              if (!net) continue
              for (const cn of net.connections) {
                const nid = cn.split('.')[0]
                if (nid === c.node.id) continue
                const nk = kindMap.get(nid)
                if (nk && !INLINE_KINDS.has(nk) && !candidateIds.includes(nid)) candidateIds.push(nid)
              }
            }
            for (const cid of candidateIds) {
              const comp = components.find(cc => cc.node.id === cid)
              if (comp && !decoupPerComp.has(comp.node.id)) { targetComp = comp; break }
            }
            if (!targetComp) {
              for (const cid of candidateIds) {
                const comp = components.find(cc => cc.node.id === cid)
                if (comp) { targetComp = comp; break }
              }
            }
          }
          if (!targetComp) targetComp = mcuComp
          if (!targetComp) continue

          const tcId = targetComp.node.id
          const dcIdx = decoupPerComp.get(tcId) ?? 0
          decoupPerComp.set(tcId, dcIdx + 1)

          const cx = targetComp.cx - targetComp.w / 2 - STUB - 30
          const baseY = targetComp.cy - targetComp.h / 2 + 20
          const cy = baseY + dcIdx * 50

          const isGnd1 = net1.type.toLowerCase() === 'ground' || net1.type.toLowerCase() === 'gnd'
          setPin(conn1, { x: cx, y: cy - 17 })
          setPin(conn2, { x: cx, y: cy + 17 })

          inlinePassives.push({
            node: c.node, kind: c.kind, cx, cy, vertical: true,
            powerEnd: null, powerType: null, powerLabel: '', color: WIRE_PWR,
          })
          powerStubs.push({ x: cx, y: cy - 17, type: isGnd1 ? 'gnd' : 'vcc', label: isGnd1 ? 'GND' : net1.label || 'VCC', color: isGnd1 ? WIRE_GND : vccColor(net1.label || '') })
          powerStubs.push({ x: cx, y: cy + 17, type: isGnd1 ? 'vcc' : 'gnd', label: isGnd1 ? net2.label || 'VCC' : 'GND', color: isGnd1 ? vccColor(net2.label || '') : WIRE_GND })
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

          const cx = crystalPinPt.x
          const cy = crystalPinPt.y + 50
          const sigPinPos = { x: cx, y: cy - 17 }
          const gndPinPos = { x: cx, y: cy + 17 }

          if (pw1) { setPin(conn1, gndPinPos); setPin(conn2, sigPinPos) }
          else { setPin(conn1, sigPinPos); setPin(conn2, gndPinPos) }

          inlinePassives.push({
            node: c.node, kind: c.kind, cx, cy, vertical: true,
            powerEnd: pw1 ? 'pin1' : 'pin2', powerType: 'gnd', powerLabel: 'GND', color: WIRE_SIG,
          })
          placedPassiveIds.add(c.node.id)
          break
        }

        case 'pull-up': {
          const sigNet = pw1 ? net2 : net1
          const anchor = findSigAnchor(sigNet, c.node.id, 'sensor') ?? findSigAnchor(sigNet, c.node.id)
          if (!anchor) continue

          const anchorKey = `${Math.round(anchor.x)}`
          const offset = pullUpOffsets.get(anchorKey) ?? 0
          pullUpOffsets.set(anchorKey, offset + 1)

          const cx = anchor.x + 30 + offset * 35
          const botY = anchor.y
          const topY = botY - 70
          const cy = (topY + botY) / 2
          const vccPinPos = { x: cx, y: topY }
          const sigPinPos = { x: cx, y: botY }

          if (pw1) { setPin(conn1, vccPinPos); setPin(conn2, sigPinPos) }
          else { setPin(conn1, sigPinPos); setPin(conn2, vccPinPos) }

          const pwNet = pw1 ? net1 : net2
          inlinePassives.push({
            node: c.node, kind: c.kind, cx, cy, vertical: true,
            powerEnd: pw1 ? 'pin1' : 'pin2', powerType: 'vcc',
            powerLabel: pwNet.label || 'VCC',
            color: wireColor(sigNet.type),
          })
          placedPassiveIds.add(c.node.id)
          break
        }

        case 'pull-down': {
          const sigNet = pw1 ? net2 : net1
          const anchor = findSigAnchor(sigNet, c.node.id)
          if (!anchor) continue

          const cx = anchor.x + 30
          const topY = anchor.y
          const botY = anchor.y + 70
          const cy = (topY + botY) / 2
          const sigPinPos = { x: cx, y: topY }
          const gndPinPos = { x: cx, y: botY }

          if (pw1) { setPin(conn1, gndPinPos); setPin(conn2, sigPinPos) }
          else { setPin(conn1, sigPinPos); setPin(conn2, gndPinPos) }

          inlinePassives.push({
            node: c.node, kind: c.kind, cx, cy, vertical: true,
            powerEnd: pw1 ? 'pin1' : 'pin2', powerType: 'gnd', powerLabel: 'GND',
            color: wireColor(sigNet.type),
          })
          placedPassiveIds.add(c.node.id)
          break
        }

        case 'series': {
          const a1 = findSigAnchor(net1, c.node.id)
          const a2 = findSigAnchor(net2, c.node.id)
          if (!a1 && !a2) continue

          let cx: number, cy: number
          if (a1 && a2) { cx = (a1.x + a2.x) / 2; cy = (a1.y + a2.y) / 2 }
          else { const a = (a1 ?? a2)!; cx = a.x + 60; cy = a.y }

          const hs = HALF_SPAN[c.kind] ?? 35
          setPin(conn1, { x: cx - hs, y: cy })
          setPin(conn2, { x: cx + hs, y: cy })

          inlinePassives.push({
            node: c.node, kind: c.kind, cx, cy, vertical: false,
            powerEnd: null, powerType: null, powerLabel: '',
            color: wireColor(net1.type),
          })
          placedPassiveIds.add(c.node.id)
          break
        }
        default: break
      }
    }
  }

  // ── Phase 4: Power stubs with deduplication ──────────────────────────────

  for (const net of nets) {
    if (!POWER_TYPES.has(net.type.toLowerCase())) continue
    const isGnd = net.type.toLowerCase() === 'ground' || net.type.toLowerCase() === 'gnd'
    for (const conn of net.connections) {
      const nid = conn.split('.')[0]
      if (placedPassiveIds.has(nid)) continue
      const pt = getPin(conn)
      if (!pt) continue
      powerStubs.push({
        x: pt.x, y: pt.y,
        type: isGnd ? 'gnd' : 'vcc',
        label: isGnd ? 'GND' : net.label || 'VCC',
        color: isGnd ? WIRE_GND : vccColor(net.label || ''),
      })
    }
  }

  // Deduplicate: merge stubs at same approximate position with same type+label
  const stubDedup = new Map<string, PowerStub>()
  for (const s of powerStubs) {
    const key = `${Math.round(s.x / 25) * 25},${Math.round(s.y / 25) * 25},${s.type},${s.label}`
    if (!stubDedup.has(key)) stubDedup.set(key, s)
  }
  const dedupedStubs = [...stubDedup.values()]

  // ── Phase 5: Wire routing ────────────────────────────────────────────────

  const signalNets = nets.filter(n => !POWER_TYPES.has(n.type.toLowerCase()))
  const wires: WireRoute[] = []

  for (const net of signalNets) {
    const pts = [...new Set(net.connections)]
      .map(c => ({ key: c, pt: getPin(c) }))
      .filter((p): p is { key: string; pt: Point } => p.pt !== undefined)
      .sort((a, b) => a.pt.x - b.pt.x || a.pt.y - b.pt.y)

    if (pts.length < 2) continue
    const color = wireColor(net.type)
    const segments: Seg[] = []
    const junctionPts: Point[] = []

    if (pts.length === 2) {
      segments.push(...manhattanRoute(pts[0].pt, pts[1].pt))
    } else {
      const trunkY = Math.round(pts.reduce((s, p) => s + p.pt.y, 0) / pts.length)
      const minX = Math.min(...pts.map(p => p.pt.x))
      const maxX = Math.max(...pts.map(p => p.pt.x))
      segments.push({ x1: minX, y1: trunkY, x2: maxX, y2: trunkY })
      for (const p of pts) {
        if (Math.abs(p.pt.y - trunkY) < 2) {
          junctionPts.push({ x: p.pt.x, y: trunkY })
        } else {
          segments.push({ x1: p.pt.x, y1: trunkY, x2: p.pt.x, y2: p.pt.y })
          junctionPts.push({ x: p.pt.x, y: trunkY })
        }
      }
    }

    const longest = segments.reduce((best, s) => {
      const len = Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1)
      return len > best.len ? { s, len } : best
    }, { s: segments[0], len: 0 })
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
  function charW(fontSize: number) { return fontSize >= 12 ? 7 : 5.5 }

  for (const comp of components) {
    const cw = charW(12)
    labels.push({
      key: `ref-${comp.node.id}`, text: comp.node.id,
      x: comp.cx, y: comp.cy - comp.h / 2 - 10,
      anchor: 'middle', fontSize: 12, fill: REF_CLR, fontFamily: SANS, fontWeight: 700,
      priority: 0,
      bx: comp.cx - comp.node.id.length * cw / 2,
      by: comp.cy - comp.h / 2 - 24,
      bw: comp.node.id.length * cw, bh: 16,
    })
    const vw = charW(10)
    const valText = comp.node.label
    const valDispLen = Math.min(valText.length, 20)
    const valLines = valText.length > 20 && valText.lastIndexOf(' ', 20) > 5 ? 2 : 1
    labels.push({
      key: `val-${comp.node.id}`, text: valText,
      x: comp.cx, y: comp.cy + comp.h / 2 + 16,
      anchor: 'middle', fontSize: 10, fill: PIN_CLR, fontFamily: MONO,
      priority: 2,
      bx: comp.cx - valDispLen * vw / 2,
      by: comp.cy + comp.h / 2 + 4,
      bw: valDispLen * vw, bh: 14 * valLines,
    })
  }

  for (const ip of inlinePassives) {
    const rw = charW(10)
    const refX = ip.vertical ? ip.cx - 12 : ip.cx
    const refY = ip.vertical ? ip.cy : ip.cy - 16
    labels.push({
      key: `ref-${ip.node.id}`, text: ip.node.id,
      x: refX, y: refY,
      anchor: ip.vertical ? 'end' : 'middle',
      fontSize: 10, fill: REF_CLR, fontFamily: MONO, fontWeight: 700,
      priority: 0,
      bx: refX - ip.node.id.length * rw / 2, by: refY - 12,
      bw: ip.node.id.length * rw, bh: 14,
    })
    const vw = charW(9)
    const valX = ip.vertical ? ip.cx + 12 : ip.cx
    const valY = ip.vertical ? ip.cy : ip.cy + 20
    labels.push({
      key: `val-${ip.node.id}`, text: ip.node.label,
      x: valX, y: valY,
      anchor: ip.vertical ? 'start' : 'middle',
      fontSize: 9, fill: PIN_CLR, fontFamily: MONO,
      priority: 2,
      bx: valX - ip.node.label.length * vw / 2, by: valY - 10,
      bw: ip.node.label.length * vw, bh: 13,
    })
  }

  // Net label pill bounding boxes for collision detection
  for (const w of wires) {
    const lbl = w.net.label || w.net.id
    const lw = Math.max(30, lbl.length * 5.5 + 16)
    labels.push({
      key: `pill-${w.net.id}`, text: '', x: w.labelPos.x, y: w.labelPos.y,
      anchor: 'middle', fontSize: 0, fill: 'none', fontFamily: MONO,
      priority: 1,
      bx: w.labelPos.x - lw / 2, by: w.labelPos.y - 12,
      bw: lw, bh: 20,
    })
  }

  avoidLabelCollisions(labels)

  // ── Phase 7: Bounds (include all content + labels) ───────────────────────

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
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
  for (const l of labels) {
    if (l.fontSize === 0) continue
    minX = Math.min(minX, l.bx - 4)
    maxX = Math.max(maxX, l.bx + l.bw + 4)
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

  return {
    components, inlinePassives, pinPos, wires,
    powerStubs: dedupedStubs, junctions, labels,
    bounds: { minX: minX - 60, minY: minY - 60, maxX: maxX + 80, maxY: maxY + 60 },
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
    const chain: Point[] = [{ x: segs[start].x1, y: segs[start].y1 }, { x: segs[start].x2, y: segs[start].y2 }]
    let extended = true
    while (extended) {
      extended = false
      for (let i = 0; i < segs.length; i++) {
        if (used[i]) continue
        const s = segs[i]
        const last = chain[chain.length - 1], first = chain[0]
        if (Math.abs(s.x1 - last.x) < 1 && Math.abs(s.y1 - last.y) < 1) {
          chain.push({ x: s.x2, y: s.y2 }); used[i] = true; extended = true
        } else if (Math.abs(s.x2 - last.x) < 1 && Math.abs(s.y2 - last.y) < 1) {
          chain.push({ x: s.x1, y: s.y1 }); used[i] = true; extended = true
        } else if (Math.abs(s.x2 - first.x) < 1 && Math.abs(s.y2 - first.y) < 1) {
          chain.unshift({ x: s.x1, y: s.y1 }); used[i] = true; extended = true
        } else if (Math.abs(s.x1 - first.x) < 1 && Math.abs(s.y1 - first.y) < 1) {
          chain.unshift({ x: s.x2, y: s.y2 }); used[i] = true; extended = true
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
    const prev = pts[i - 1], curr = pts[i], next = pts[i + 1]
    const dx1 = curr.x - prev.x, dy1 = curr.y - prev.y
    const dx2 = next.x - curr.x, dy2 = next.y - curr.y
    const len1 = Math.sqrt(dx1 * dx1 + dy1 * dy1)
    const len2 = Math.sqrt(dx2 * dx2 + dy2 * dy2)
    if (len1 < 1 || len2 < 1) { d += ` L${curr.x},${curr.y}`; continue }
    const dot = (dx1 * dx2 + dy1 * dy2) / (len1 * len2)
    if (Math.abs(dot) > 0.1) { d += ` L${curr.x},${curr.y}`; continue }
    const radius = Math.min(r, len1 / 2, len2 / 2)
    if (radius < 1) { d += ` L${curr.x},${curr.y}`; continue }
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

function avoidLabelCollisions(labels: Label[]): void {
  labels.sort((a, b) => a.priority - b.priority)
  for (let i = 0; i < labels.length; i++) {
    if (labels[i].fontSize === 0) continue
    let hasCollision = false
    for (let j = 0; j < i; j++) {
      if (bboxOverlap(labels[i], labels[j])) { hasCollision = true; break }
    }
    if (!hasCollision) continue

    const { bh, bw } = labels[i]
    const nudges: [number, number][] = [
      [0, -(bh + 6)], [0, bh + 6],
      [-(bw + 8), 0], [bw + 8, 0],
      [bw / 2 + 4, -(bh + 4)],
    ]
    let fixed = false
    for (const [dx, dy] of nudges) {
      labels[i].x += dx; labels[i].y += dy
      labels[i].bx += dx; labels[i].by += dy
      const still = labels.slice(0, i).some(l => bboxOverlap(labels[i], l))
      if (!still) { fixed = true; break }
      labels[i].x -= dx; labels[i].y -= dy
      labels[i].bx -= dx; labels[i].by -= dy
    }
    if (!fixed) { labels[i].y -= bh + 10; labels[i].by -= bh + 10 }
  }
}

// ─── Symbol Components ────────────────────────────────────────────────────────

function ResistorSym({ cx, cy, color, vertical }: { cx: number; cy: number; color: string; vertical?: boolean }) {
  if (vertical) {
    return (
      <g>
        <line x1={cx} y1={cy - 35} x2={cx} y2={cy - 20} stroke={color} strokeWidth={1.5} />
        <rect x={cx - 6} y={cy - 20} width={12} height={40} fill="none" stroke={COMP_STROKE} strokeWidth={1.5} />
        <line x1={cx} y1={cy + 20} x2={cx} y2={cy + 35} stroke={color} strokeWidth={1.5} />
        <circle cx={cx} cy={cy - 35} r={PIN_DOT_R} fill={color} />
        <circle cx={cx} cy={cy + 35} r={PIN_DOT_R} fill={color} />
      </g>
    )
  }
  return (
    <g>
      <line x1={cx - 35} y1={cy} x2={cx - 20} y2={cy} stroke={color} strokeWidth={1.5} />
      <rect x={cx - 20} y={cy - 6} width={40} height={12} fill="none" stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 20} y1={cy} x2={cx + 35} y2={cy} stroke={color} strokeWidth={1.5} />
      <circle cx={cx - 35} cy={cy} r={PIN_DOT_R} fill={color} />
      <circle cx={cx + 35} cy={cy} r={PIN_DOT_R} fill={color} />
    </g>
  )
}

function CapacitorSym({ cx, cy, color, vertical }: { cx: number; cy: number; color: string; vertical?: boolean }) {
  if (vertical) {
    return (
      <g>
        <line x1={cx} y1={cy - 17} x2={cx} y2={cy - 2} stroke={color} strokeWidth={1.5} />
        <line x1={cx - 8} y1={cy - 2} x2={cx + 8} y2={cy - 2} stroke={COMP_STROKE} strokeWidth={1.5} />
        <line x1={cx - 8} y1={cy + 2} x2={cx + 8} y2={cy + 2} stroke={COMP_STROKE} strokeWidth={1.5} />
        <line x1={cx} y1={cy + 2} x2={cx} y2={cy + 17} stroke={color} strokeWidth={1.5} />
        <circle cx={cx} cy={cy - 17} r={PIN_DOT_R} fill={color} />
        <circle cx={cx} cy={cy + 17} r={PIN_DOT_R} fill={color} />
      </g>
    )
  }
  return (
    <g>
      <line x1={cx - 17} y1={cy} x2={cx - 2} y2={cy} stroke={color} strokeWidth={1.5} />
      <line x1={cx - 2} y1={cy - 8} x2={cx - 2} y2={cy + 8} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 2} y1={cy - 8} x2={cx + 2} y2={cy + 8} stroke={COMP_STROKE} strokeWidth={1.5} />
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
      <polygon points={`${cx - 8},${cy - 7} ${cx - 8},${cy + 7} ${cx + 6},${cy}`} fill="none" stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 6} y1={cy - 7} x2={cx + 6} y2={cy + 7} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 6} y1={cy} x2={cx + 25} y2={cy} stroke={color} strokeWidth={1.5} />
      <line x1={cx} y1={cy - 10} x2={cx + 5} y2={cy - 15} stroke={LED_EMIT} strokeWidth={1} />
      <line x1={cx + 5} y1={cy - 15} x2={cx + 3} y2={cy - 13} stroke={LED_EMIT} strokeWidth={0.8} />
      <line x1={cx + 5} y1={cy - 15} x2={cx + 3.5} y2={cy - 15} stroke={LED_EMIT} strokeWidth={0.8} />
      <line x1={cx + 4} y1={cy - 8} x2={cx + 9} y2={cy - 13} stroke={LED_EMIT} strokeWidth={1} />
      <line x1={cx + 9} y1={cy - 13} x2={cx + 7} y2={cy - 11} stroke={LED_EMIT} strokeWidth={0.8} />
      <line x1={cx + 9} y1={cy - 13} x2={cx + 7.5} y2={cy - 13} stroke={LED_EMIT} strokeWidth={0.8} />
      <circle cx={cx - 25} cy={cy} r={PIN_DOT_R} fill={color} />
      <circle cx={cx + 25} cy={cy} r={PIN_DOT_R} fill={color} />
    </g>
  )
}

function DiodeSym({ cx, cy, color }: { cx: number; cy: number; color: string }) {
  return (
    <g>
      <line x1={cx - 25} y1={cy} x2={cx - 8} y2={cy} stroke={color} strokeWidth={1.5} />
      <polygon points={`${cx - 8},${cy - 7} ${cx - 8},${cy + 7} ${cx + 6},${cy}`} fill="none" stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 6} y1={cy - 7} x2={cx + 6} y2={cy + 7} stroke={COMP_STROKE} strokeWidth={1.5} />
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
      <line x1={cx - 8} y1={cy - 8} x2={cx - 8} y2={cy + 8} stroke={COMP_STROKE} strokeWidth={1.5} />
      <rect x={cx - 5} y={cy - 6} width={10} height={12} fill="none" stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx + 8} y1={cy - 8} x2={cx + 8} y2={cy + 8} stroke={COMP_STROKE} strokeWidth={1.5} />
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
  const gateX = cx - 12, chanX = cx - 8, dsX = cx + 10
  const chT = cy - 18, chB = cy + 18
  return (
    <g>
      <line x1={gateX} y1={chT} x2={gateX} y2={chB} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={cx - 30} y1={cy} x2={gateX} y2={cy} stroke={COMP_STROKE} strokeWidth={1.5} />
      {isP && <circle cx={gateX + 3} cy={cy} r={3} fill="none" stroke={COMP_STROKE} strokeWidth={1} />}
      <line x1={chanX} y1={chT} x2={chanX} y2={cy - 5} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={chanX} y1={cy - 2} x2={chanX} y2={cy + 2} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={chanX} y1={cy + 5} x2={chanX} y2={chB} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={chanX} y1={chT} x2={dsX} y2={chT} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={dsX} y1={chT} x2={dsX} y2={cy - 35} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={chanX} y1={chB} x2={dsX} y2={chB} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={dsX} y1={chB} x2={dsX} y2={cy + 35} stroke={COMP_STROKE} strokeWidth={1.5} />
      <line x1={chanX} y1={cy} x2={dsX} y2={cy} stroke={COMP_STROKE} strokeWidth={1.5} />
      {isP
        ? <polygon points={`${chanX + 6},${chB} ${chanX},${chB - 4} ${chanX},${chB + 4}`} fill={COMP_STROKE} />
        : <polygon points={`${chanX},${chB} ${chanX + 6},${chB - 3.5} ${chanX + 6},${chB + 3.5}`} fill={COMP_STROKE} />}
      <circle cx={cx - 30} cy={cy} r={PIN_DOT_R} fill={WIRE_SIG} />
      <circle cx={dsX} cy={cy - 35} r={PIN_DOT_R} fill={WIRE_SIG} />
      <circle cx={dsX} cy={cy + 35} r={PIN_DOT_R} fill={WIRE_SIG} />
      <text x={cx - 33} y={cy + 4} textAnchor="end" fill={PIN_CLR} fontSize={8} fontFamily={MONO}>G</text>
      <text x={dsX + 5} y={cy - 33} fill={PIN_CLR} fontSize={8} fontFamily={MONO}>D</text>
      <text x={dsX + 5} y={cy + 39} fill={PIN_CLR} fontSize={8} fontFamily={MONO}>S</text>
    </g>
  )
}

function VCCSym({ x, y, label, color }: { x: number; y: number; label: string; color: string }) {
  return (
    <g>
      <line x1={x} y1={y} x2={x} y2={y - 14} stroke={color} strokeWidth={2} />
      <polygon points={`${x},${y - 22} ${x - 5},${y - 14} ${x + 5},${y - 14}`} fill={color} />
      <text x={x} y={y - 26} textAnchor="middle" fill={color} fontSize={8} fontWeight={700} fontFamily={MONO}>{label}</text>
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

function ICBoxShape({ cx, cy, w, h, node, color, pinHighlight }: {
  cx: number; cy: number; w: number; h: number
  node: SchematicNode; color: string; pinHighlight?: Set<string>
}) {
  const x = cx - w / 2, y = cy - h / 2
  const lp = node.pins.filter(p => getPinSide(p) === 'left')
  const rp = node.pins.filter(p => getPinSide(p) === 'right')
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} fill={COMP_BODY} stroke={color} strokeWidth={1.5} rx={2} />
      <circle cx={x + 8} cy={y + 8} r={2} fill={PIN_CLR} />
      {lp.map((pin, i) => {
        const py = y + PIN_PAD + i * PIN_PITCH
        const hi = pinHighlight?.has(pin.id)
        return (
          <g key={pin.id}>
            <line x1={x - STUB} y1={py} x2={x} y2={py} stroke={hi ? HIGHLIGHT : color} strokeWidth={1.5} />
            <circle cx={x - STUB} cy={py} r={PIN_DOT_R} fill={hi ? HIGHLIGHT : WIRE_SIG} />
            <text x={x + 4} y={py + 3} fill={PIN_CLR} fontSize={8} fontFamily={MONO}>{pin.label || pin.id}</text>
          </g>
        )
      })}
      {rp.map((pin, i) => {
        const py = y + PIN_PAD + i * PIN_PITCH
        const hi = pinHighlight?.has(pin.id)
        return (
          <g key={pin.id}>
            <line x1={x + w} y1={py} x2={x + w + STUB} y2={py} stroke={hi ? HIGHLIGHT : color} strokeWidth={1.5} />
            <circle cx={x + w + STUB} cy={py} r={PIN_DOT_R} fill={hi ? HIGHLIGHT : WIRE_SIG} />
            <text x={x + w - 4} y={py + 3} textAnchor="end" fill={PIN_CLR} fontSize={8} fontFamily={MONO}>{pin.label || pin.id}</text>
          </g>
        )
      })}
    </g>
  )
}

function ConnectorShape({ cx, cy, w, h, node, color }: {
  cx: number; cy: number; w: number; h: number; node: SchematicNode; color: string
}) {
  const x = cx - w / 2, y = cy - h / 2
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} fill={COMP_BODY} stroke={color} strokeWidth={1.5} rx={2} />
      {node.pins.map((pin, i) => {
        const py = y + 10 + i * PIN_PITCH
        return (
          <g key={pin.id}>
            <circle cx={x + 10} cy={py} r={3} fill={color} />
            <line x1={x + w} y1={py} x2={x + w + STUB} y2={py} stroke={color} strokeWidth={1.5} />
            <circle cx={x + w + STUB} cy={py} r={PIN_DOT_R} fill={WIRE_SIG} />
            <text x={x + w - 4} y={py + 3} textAnchor="end" fill={PIN_CLR} fontSize={8} fontFamily={MONO}>{pin.label || pin.id}</text>
          </g>
        )
      })}
    </g>
  )
}

function VRegShape({ cx, cy, w, h, node, color }: {
  cx: number; cy: number; w: number; h: number; node: SchematicNode; color: string
}) {
  const x = cx - w / 2, y = cy - h / 2
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} fill={COMP_BODY} stroke={color} strokeWidth={1.5} rx={2} />
      {node.pins.map(pin => {
        const isIn = /^in$/i.test(pin.id), isOut = /^out$/i.test(pin.id), isGnd = /^gnd$/i.test(pin.id)
        let px: number, py: number
        if (isIn) { px = x - STUB; py = cy }
        else if (isOut) { px = x + w + STUB; py = cy }
        else if (isGnd) { px = x - STUB; py = cy + 20 }
        else { px = x + w + STUB; py = cy }
        const lx = (isIn || isGnd) ? x + 4 : x + w - 4
        const anc = (isIn || isGnd) ? 'start' as const : 'end' as const
        return (
          <g key={pin.id}>
            {(isIn || isGnd) && <line x1={px} y1={py} x2={x} y2={py} stroke={color} strokeWidth={1.5} />}
            {isOut && <line x1={x + w} y1={py} x2={px} y2={py} stroke={color} strokeWidth={1.5} />}
            {!isIn && !isOut && !isGnd && <line x1={x + w} y1={py} x2={px} y2={py} stroke={color} strokeWidth={1.5} />}
            <circle cx={px} cy={py} r={PIN_DOT_R} fill={WIRE_SIG} />
            <text x={lx} y={py + 3} textAnchor={anc} fill={PIN_CLR} fontSize={8} fontFamily={MONO}>{pin.label || pin.id}</text>
          </g>
        )
      })}
    </g>
  )
}

function renderSymbol(comp: PlacedNode, color: string, pinHighlight?: Set<string>) {
  const { cx, cy, w, h, node, kind } = comp
  switch (kind) {
    case 'mcu': case 'sensor':
      return <ICBoxShape cx={cx} cy={cy} w={w} h={h} node={node} color={color} pinHighlight={pinHighlight} />
    case 'voltage_regulator':
      return <VRegShape cx={cx} cy={cy} w={w} h={h} node={node} color={color} />
    case 'connector':
      return <ConnectorShape cx={cx} cy={cy} w={w} h={h} node={node} color={color} />
    case 'mosfet_n': return <MOSFETSym cx={cx} cy={cy} />
    case 'mosfet_p': return <MOSFETSym cx={cx} cy={cy} isP />
    case 'led': return <LEDSym cx={cx} cy={cy} color={WIRE_SIG} />
    case 'diode': return <DiodeSym cx={cx} cy={cy} color={WIRE_SIG} />
    case 'crystal': return <CrystalSym cx={cx} cy={cy} color={WIRE_SIG} />
    case 'button': return <ButtonSym cx={cx} cy={cy} color={WIRE_SIG} />
    default:
      return <ICBoxShape cx={cx} cy={cy} w={w} h={h} node={node} color={color} pinHighlight={pinHighlight} />
  }
}

function renderInlinePassive(ip: InlinePassive) {
  switch (ip.kind) {
    case 'resistor': return <ResistorSym cx={ip.cx} cy={ip.cy} color={ip.color} vertical={ip.vertical} />
    case 'capacitor': return <CapacitorSym cx={ip.cx} cy={ip.cy} color={ip.color} vertical={ip.vertical} />
    default: return <ResistorSym cx={ip.cx} cy={ip.cy} color={ip.color} vertical={ip.vertical} />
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
    console.log('SchematicSymbols rendering:', {
      nodeCount: data.nodes.length,
      netCount: data.nets.length,
      nodeTypes: data.nodes.map(n => `${n.id}:${n.type}`),
      placedComponents: result.components.map(c => `${c.node.id}(${c.kind})@${c.zone}`),
      inlinePassives: result.inlinePassives.map(ip => `${ip.node.id}(${ip.kind})`),
      powerStubCount: result.powerStubs.length,
    })
    return result
  }, [data])

  const [hoveredNode, setHoveredNode] = useState<string | null>(null)
  const [hoveredNet, setHoveredNet] = useState<string | null>(null)
  const [tooltip, setTooltip] = useState<{ nodeId: string; x: number; y: number } | null>(null)

  const { bounds } = layout
  const contentW = bounds.maxX - bounds.minX
  const contentH = bounds.maxY - bounds.minY
  const [vb, setVb] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const viewBox = vb ?? { x: bounds.minX, y: bounds.minY, w: contentW, h: contentH }

  const svgRef = useRef<SVGSVGElement>(null)
  const panRef = useRef({ active: false, sx: 0, sy: 0, svb: viewBox })

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.stopPropagation()
    const factor = e.deltaY > 0 ? 1.1 : 0.9
    const svg = svgRef.current
    if (!svg) return
    const rect = svg.getBoundingClientRect()
    const mx = ((e.clientX - rect.left) / rect.width) * viewBox.w + viewBox.x
    const my = ((e.clientY - rect.top) / rect.height) * viewBox.h + viewBox.y
    setVb({ x: mx - (mx - viewBox.x) * factor, y: my - (my - viewBox.y) * factor, w: viewBox.w * factor, h: viewBox.h * factor })
  }, [viewBox])

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return
    panRef.current = { active: true, sx: e.clientX, sy: e.clientY, svb: { ...viewBox } }
  }, [viewBox])

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!panRef.current.active) return
    const svg = svgRef.current
    if (!svg) return
    const rect = svg.getBoundingClientRect()
    const dx = (e.clientX - panRef.current.sx) / rect.width * panRef.current.svb.w
    const dy = (e.clientY - panRef.current.sy) / rect.height * panRef.current.svb.h
    setVb({ ...panRef.current.svb, x: panRef.current.svb.x - dx, y: panRef.current.svb.y - dy })
  }, [])

  const handleMouseUp = useCallback(() => { panRef.current.active = false }, [])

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

  const handleNodeEnter = useCallback((id: string) => { setHoveredNode(id); setHoveredNet(null) }, [])
  const handleNodeLeave = useCallback(() => setHoveredNode(null), [])
  const handleWireEnter = useCallback((id: string) => { setHoveredNet(id); setHoveredNode(null) }, [])
  const handleWireLeave = useCallback(() => setHoveredNet(null), [])
  const handleClick = useCallback((nodeId: string, x: number, y: number) => {
    if (onNodeClick) onNodeClick(nodeId)
    setTooltip(prev => prev?.nodeId === nodeId ? null : { nodeId, x, y })
  }, [onNodeClick])

  const hasMsg = warnings.length > 0 || ve.length > 0

  if (nodes.length === 0) {
    return (
      <div className="schematic-viewer">
        <svg width={1100} height={120} viewBox="0 0 1100 120" className="schematic-svg">
          <rect width={1100} height={120} fill={BG} />
          <text x={550} y={62} textAnchor="middle" fill={PIN_CLR} fontSize={13} fontFamily={SANS}>No components to display.</text>
        </svg>
      </div>
    )
  }

  const tooltipNode = tooltip ? nodes.find(n => n.id === tooltip.nodeId) : null

  return (
    <div className="schematic-viewer">
      {hasMsg && (
        <details className="schematic-messages">
          <summary>
            {[ve.length > 0 && `${ve.length} error${ve.length !== 1 ? 's' : ''}`, warnings.length > 0 && `${warnings.length} warning${warnings.length !== 1 ? 's' : ''}`].filter(Boolean).join(' | ')}
          </summary>
          <ul>
            {ve.map((e, i) => <li key={`e${i}`} className="schematic-msg-error">{e}</li>)}
            {warnings.map((w, i) => <li key={`w${i}`} className="schematic-msg-warning">{w}</li>)}
          </ul>
        </details>
      )}

      <div className="schematic-svg-wrap" style={{ position: 'relative' }}>
        <svg
          ref={svgRef} width="100%" height={Math.max(500, contentH)}
          viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
          className="schematic-svg" style={{ cursor: 'grab' }}
          onWheel={handleWheel} onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove} onMouseUp={handleMouseUp} onMouseLeave={handleMouseUp}
        >
          <rect x={viewBox.x} y={viewBox.y} width={viewBox.w} height={viewBox.h} fill={BG} />

          {ZONES.map(zone => {
            const compsInZone = layout.components.filter(c => c.zone === zone)
            if (compsInZone.length === 0) return null
            const avgX = compsInZone.reduce((s, c) => s + c.cx, 0) / compsInZone.length
            return (
              <text key={zone} x={avgX} y={bounds.minY + 16} textAnchor="middle" fill={ZONE_CLR[zone]}
                fontSize={10} fontWeight={700} letterSpacing={2} fontFamily={SANS}>{ZONE_LABEL[zone]}</text>
            )
          })}

          {layout.wires.map(w => {
            const hi = highlightedNets?.has(w.net.id) || hoveredNet === w.net.id
            const dim = hoveredNet && !hi
            return (
              <g key={`wire-${w.net.id}`} onMouseEnter={() => handleWireEnter(w.net.id)} onMouseLeave={handleWireLeave} style={{ cursor: 'pointer' }}>
                {buildChains(w.segments).map((chain, i) => (
                  <path key={i} d={chainToPath(chain)}
                    stroke={hi ? HIGHLIGHT : w.color} strokeWidth={1.5}
                    strokeLinecap="round" strokeLinejoin="round" fill="none" opacity={dim ? 0.3 : 1} />
                ))}
              </g>
            )
          })}

          {layout.components.map(comp => {
            const hi = highlightedNodes?.has(comp.node.id) || hoveredNode === comp.node.id
            const dim = hoveredNode && !hi && !highlightedNodes?.has(comp.node.id)
            const color = hi ? HIGHLIGHT : ZONE_CLR[comp.zone]
            const pinHi = highlightedNets ? new Set<string>() : undefined
            if (highlightedNets && pinHi) {
              for (const net of nets) {
                if (!highlightedNets.has(net.id)) continue
                for (const c of net.connections) { if (c.startsWith(comp.node.id + '.')) pinHi.add(c.split('.')[1]) }
              }
            }
            return (
              <g key={comp.node.id} opacity={dim ? 0.3 : 1}
                onMouseEnter={() => handleNodeEnter(comp.node.id)} onMouseLeave={handleNodeLeave}
                onClick={() => handleClick(comp.node.id, comp.cx, comp.cy + comp.h / 2 + 30)}
                style={{ cursor: 'pointer' }}>
                {renderSymbol(comp, color, pinHi)}
              </g>
            )
          })}

          {layout.inlinePassives.map(ip => {
            const hi = highlightedNodes?.has(ip.node.id)
            return (
              <g key={`ip-${ip.node.id}`} opacity={hoveredNode && !hi ? 0.3 : 1}
                onMouseEnter={() => handleNodeEnter(ip.node.id)} onMouseLeave={handleNodeLeave}
                onClick={() => handleClick(ip.node.id, ip.cx, ip.cy + 30)} style={{ cursor: 'pointer' }}>
                {renderInlinePassive(ip)}
                {ip.powerEnd && ip.powerType && (() => {
                  const hs = HALF_SPAN[ip.kind] ?? 20
                  const px = ip.vertical ? ip.cx : (ip.powerEnd === 'pin1' ? ip.cx - hs : ip.cx + hs)
                  const py = ip.vertical ? (ip.powerEnd === 'pin1' ? ip.cy - hs : ip.cy + hs) : ip.cy
                  return ip.powerType === 'vcc'
                    ? <VCCSym x={px} y={py} label={ip.powerLabel} color={vccColor(ip.powerLabel)} />
                    : <GNDSym x={px} y={py} />
                })()}
              </g>
            )
          })}

          {(() => {
            const renderedPwr = new Set<string>()
            return layout.powerStubs.map((s, i) => {
              const symKey = `${Math.round(s.x / 100)}:${s.type}:${s.label}`
              const showSym = !renderedPwr.has(symKey)
              if (showSym) renderedPwr.add(symKey)
              return (
                <g key={`ps-${i}`}>
                  <line x1={s.x} y1={s.y} x2={s.x} y2={s.type === 'vcc' ? s.y - 20 : s.y + 6} stroke={s.color} strokeWidth={2} />
                  {showSym && (s.type === 'vcc'
                    ? <VCCSym x={s.x} y={s.y - 20} label={s.label} color={s.color} />
                    : <GNDSym x={s.x} y={s.y} />)}
                </g>
              )
            })
          })()}

          {layout.junctions.map((j, i) => (
            <circle key={`j-${i}`} cx={j.x} cy={j.y} r={JUNC_DOT_R} fill={WIRE_SIG} />
          ))}

          {layout.labels.filter(l => l.fontSize > 0).map(l => {
            const text = l.text
            const needsSplit = text.length > 20
            const sp = needsSplit ? text.lastIndexOf(' ', 20) : -1
            if (sp > 5) {
              const line1 = text.slice(0, sp)
              const line2 = text.slice(sp + 1)
              return (
                <text key={l.key} x={l.x} y={l.y} textAnchor={l.anchor}
                  fill={l.fill} fontSize={l.fontSize} fontFamily={l.fontFamily} fontWeight={l.fontWeight}>
                  <tspan x={l.x} dy="0">{line1}</tspan>
                  <tspan x={l.x} dy={l.fontSize + 2}>{line2.length > 20 ? line2.slice(0, 17) + '…' : line2}</tspan>
                  <title>{text}</title>
                </text>
              )
            }
            const display = needsSplit ? text.slice(0, 17) + '…' : text
            return (
              <text key={l.key} x={l.x} y={l.y} textAnchor={l.anchor}
                fill={l.fill} fontSize={l.fontSize} fontFamily={l.fontFamily} fontWeight={l.fontWeight}>
                {display}
                {needsSplit && <title>{text}</title>}
              </text>
            )
          })}

          {layout.wires.map(w => {
            const lbl = w.net.label || w.net.id
            const totalLen = w.segments.reduce((sum, s) => sum + Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1), 0)
            if (totalLen < 50) return null
            const lw = Math.max(30, lbl.length * 5.5 + 16)
            return (
              <g key={`nlp-${w.net.id}`}>
                <rect x={w.labelPos.x - lw / 2} y={w.labelPos.y - 8} width={lw} height={16}
                  rx={PILL_RX} fill={BG} stroke={w.color} strokeWidth={1} />
                <text x={w.labelPos.x} y={w.labelPos.y + 4} textAnchor="middle"
                  fill={w.color} fontSize={8} fontFamily={MONO}>{lbl}</text>
              </g>
            )
          })}

          {tooltip && tooltipNode && (() => {
            const tw = 180
            const lines = [
              tooltipNode.label, `Type: ${tooltipNode.type}`, `Pins: ${tooltipNode.pins.length}`,
              ...tooltipNode.pins.slice(0, 8).map(p => `  ${p.id}${p.label && p.label !== p.id ? ` (${p.label})` : ''}`),
              ...(tooltipNode.pins.length > 8 ? [`  ... +${tooltipNode.pins.length - 8} more`] : []),
            ]
            const th = lines.length * 14 + 16
            const tx = Math.min(tooltip.x - tw / 2, bounds.maxX - tw - 10)
            const ty = tooltip.y + 5
            return (
              <g onClick={e => { e.stopPropagation(); setTooltip(null) }}>
                <rect x={tx} y={ty} width={tw} height={th} rx={4} fill="#1e293b" stroke="#475569" strokeWidth={1} />
                <text x={tx + 8} y={ty + 14} fill={REF_CLR} fontSize={10} fontWeight={700} fontFamily={MONO}>{tooltipNode.id}</text>
                {lines.map((line, i) => (
                  <text key={i} x={tx + 8} y={ty + 28 + i * 14} fill={PIN_CLR} fontSize={8} fontFamily={MONO}>{line}</text>
                ))}
              </g>
            )
          })()}
        </svg>
      </div>
    </div>
  )
}
