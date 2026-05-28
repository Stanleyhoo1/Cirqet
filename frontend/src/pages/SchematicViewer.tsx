import { useMemo } from 'react'
import type { SchematicResult, SchematicNode, SchematicNet, SchematicPin } from '../lib/schematic'
import './schematic.css'

// ─── Constants ─────────────────────────────────────────────────────────────────

const SVG_W        = 1450
const BOX_W        = 240
const PIN_PITCH    = 22
const HEADER_H     = 52
const STUB_LEN     = 30
const VCC_Y_BASE   = 30
const VCC_RAIL_GAP = 28
const BOX_GAP      = 60
const MIN_BOX_H    = 80
const PASSIVE_BH   = 22
const PASSIVE_CH   = 6

const COL_X: Record<string, number> = {
  power: 60, microcontroller: 420, sensors: 780, actuators: 1140,
}
const ZONE_LABELS: Record<string, string> = {
  power: 'POWER', microcontroller: 'MCU', sensors: 'SENSORS', actuators: 'ACTUATORS',
}

// ─── Colours ───────────────────────────────────────────────────────────────────

const BG      = '#0f172a'
const PANEL   = '#1e293b'
const BORDER  = '#334155'
const TEXT_HI = '#f1f5f9'
const TEXT_MD = '#94a3b8'
const TEXT_LO = '#475569'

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

// ─── Types ─────────────────────────────────────────────────────────────────────

type Zone = 'power' | 'microcontroller' | 'sensors' | 'actuators'
const MAIN_ZONES: Zone[] = ['power', 'microcontroller', 'sensors', 'actuators']
const POWER_NET_TYPES = new Set(['power', 'ground', 'gnd'])

interface BoxPos { x: number; y: number; w: number; h: number }
interface PinPt  { x: number; y: number }
interface VccRail { netId: string; label: string; color: string; y: number; conns: string[] }
interface PassiveEntry {
  bx: number; by: number; bw: number; bh: number
  aA: PinPt; aB: PinPt
  isVertical: boolean; color: string; label: string
  unplaced: boolean
}

interface Layout {
  icNodes: SchematicNode[]; passiveNodes: SchematicNode[]
  zones: Record<Zone, SchematicNode[]>
  boxPos: Map<string, BoxPos>
  pinRegistry: Map<string, PinPt>
  vccRails: VccRail[]; gndNet: SchematicNet | null
  gndY: number; firstBoxY: number; signalNets: SchematicNet[]; svgH: number
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

function zoneOf(node: SchematicNode): Zone {
  const t = (node.type || '').toLowerCase()
  if (t === 'power' || t === 'connector' || t === 'battery') return 'power'
  if (t === 'microcontroller')                                return 'microcontroller'
  if (t === 'sensor' || t === 'display')                     return 'sensors'
  return 'actuators'
}

function pinSide(pin: SchematicPin): 'left' | 'right' {
  const t = (pin.type || '').toLowerCase()
  const s = (pin.side || '').toLowerCase()
  if (['power_in', 'ground', 'reset', 'enable'].includes(t)) return 'left'
  if (s === 'left' || s === 'bottom')                        return 'left'
  return 'right'
}

function boxH(node: SchematicNode): number {
  const lc = node.pins.filter(p => pinSide(p) === 'left').length
  const rc = node.pins.filter(p => pinSide(p) === 'right').length
  return Math.max(MIN_BOX_H, HEADER_H + Math.max(lc, rc) * PIN_PITCH + 8)
}

function elbowD(x1: number, y1: number, x2: number, y2: number): string {
  if (Math.abs(y1 - y2) < 2) return `M${x1} ${y1}H${x2}`
  if (Math.abs(x1 - x2) < 2) return `M${x1} ${y1}V${y2}`
  return `M${x1} ${y1}H${x2}V${y2}`
}

function elbowMid(x1: number, y1: number, x2: number, y2: number): PinPt {
  if (Math.abs(y1 - y2) < 2) return { x: (x1 + x2) / 2, y: y1 }
  if (Math.abs(x1 - x2) < 2) return { x: x1, y: (y1 + y2) / 2 }
  return { x: x2, y: (y1 + y2) / 2 }
}

// Push `y` above any IC box that the rect (natX, y, bw, bh) collides with (15px clearance).
function pushAboveBoxes(natX: number, bw: number, bh: number, initY: number, boxPos: Map<string, BoxPos>): number {
  let y = initY
  for (let iter = 0; iter < 20; iter++) {
    let topmost: BoxPos | null = null
    for (const pos of boxPos.values()) {
      if (natX + bw > pos.x - 15 && natX < pos.x + pos.w + 15 &&
          y + bh > pos.y && y < pos.y + pos.h) {
        if (!topmost || pos.y < topmost.y) topmost = pos
      }
    }
    if (!topmost) break
    y = topmost.y - bh - 15
  }
  return y
}

// ─── Layout ────────────────────────────────────────────────────────────────────

function computeLayout(nodes: SchematicNode[], nets: SchematicNet[]): Layout {
  const icNodes      = nodes.filter(n => n.type !== 'passive')
  const passiveNodes = nodes.filter(n => n.type === 'passive')

  const zones: Record<Zone, SchematicNode[]> = {
    power: [], microcontroller: [], sensors: [], actuators: [],
  }
  for (const n of icNodes) zones[zoneOf(n)].push(n)

  const vccRails: VccRail[] = []
  let ri = 0
  for (const net of nets) {
    if ((net.type || '').toLowerCase() !== 'power') continue
    vccRails.push({
      netId: net.id, label: net.label || net.id,
      color: vccColor(net.label || ''),
      y: VCC_Y_BASE + ri * VCC_RAIL_GAP,
      conns: net.connections ?? [],
    })
    ri++
  }

  // 40px hard gap between last rail and first IC box
  const firstBoxY = VCC_Y_BASE + Math.max(1, vccRails.length) * VCC_RAIL_GAP + 40

  const boxPos = new Map<string, BoxPos>()
  for (const zone of MAIN_ZONES) {
    let y = firstBoxY
    for (const node of zones[zone]) {
      const h = boxH(node)
      boxPos.set(node.id, { x: COL_X[zone], y, w: BOX_W, h })
      y += h + BOX_GAP
    }
  }

  const pinRegistry = new Map<string, PinPt>()
  for (const node of icNodes) {
    const pos = boxPos.get(node.id)
    if (!pos) continue
    node.pins.filter(p => pinSide(p) === 'left').forEach((pin, i) => {
      const py = pos.y + HEADER_H + i * PIN_PITCH + PIN_PITCH / 2
      pinRegistry.set(`${node.id}.${pin.id}`, { x: pos.x - STUB_LEN, y: py })
    })
    node.pins.filter(p => pinSide(p) === 'right').forEach((pin, i) => {
      const py = pos.y + HEADER_H + i * PIN_PITCH + PIN_PITCH / 2
      pinRegistry.set(`${node.id}.${pin.id}`, { x: pos.x + BOX_W + STUB_LEN, y: py })
    })
  }

  const gndNet = nets.find(n => {
    const t = (n.type || '').toLowerCase(); return t === 'ground' || t === 'gnd'
  }) ?? null

  let maxBottom = firstBoxY + MIN_BOX_H
  for (const pos of boxPos.values()) maxBottom = Math.max(maxBottom, pos.y + pos.h)
  const gndY = maxBottom + 50

  const signalNets = nets.filter(n => !POWER_NET_TYPES.has((n.type || '').toLowerCase()))

  return {
    icNodes, passiveNodes, zones, boxPos, pinRegistry,
    vccRails, gndNet, gndY, firstBoxY, signalNets,
    svgH: gndY + 120,   // 120px below GND: room for GND label + UNPLACED row
  }
}

// ─── Component ─────────────────────────────────────────────────────────────────

export default function SchematicViewer({ netlist }: { netlist: SchematicResult }) {
  const { nodes, nets, warnings = [], validation_errors: ve = [] } = netlist
  const lay = useMemo(() => computeLayout(nodes, nets), [nodes, nets])

  // passive node id → {netA, netB}
  const passiveNetMap = useMemo(() => {
    const map = new Map<string, { netA: SchematicNet | null; netB: SchematicNet | null }>()
    for (const node of lay.passiveNodes) {
      const [pinA, pinB] = node.pins
      const connA = pinA ? `${node.id}.${pinA.id}` : ''
      const connB = pinB ? `${node.id}.${pinB.id}` : ''
      map.set(node.id, {
        netA: connA ? (nets.find(n => (n.connections ?? []).includes(connA)) ?? null) : null,
        netB: connB ? (nets.find(n => (n.connections ?? []).includes(connB)) ?? null) : null,
      })
    }
    return map
  }, [lay, nets])

  // "nodeId.pinId" → net type, for per-stub wire coloring
  const pinNetTypeMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const net of nets) {
      for (const conn of (net.connections ?? [])) {
        map.set(conn, net.type || 'signal')
      }
    }
    return map
  }, [nets])

  // Passive placement rules:
  //   VCC-connected  → in the gap between last VCC rail and first IC box (above boxes)
  //   GND-connected  → in the gap between last IC box and GND rail (below boxes)
  //   series         → midpoint; pushed above any colliding IC box (15px clearance)
  //   no IC endpoints → unplaced (rendered in UNPLACED row below GND rail)
  const passiveLayout = useMemo(() => {
    const result        = new Map<string, PassiveEntry>()
    const xSlots        = new Map<number, number>()
    const lastBoxBottom = lay.gndY - 50
    const lastRailY     = lay.vccRails.length > 0
      ? Math.max(...lay.vccRails.map(r => r.y))
      : VCC_Y_BASE

    for (const node of lay.passiveNodes) {
      const { netA, netB } = passiveNetMap.get(node.id) ?? { netA: null, netB: null }
      const isAPower = POWER_NET_TYPES.has((netA?.type || '').toLowerCase())
      const isBPower = POWER_NET_TYPES.has((netB?.type || '').toLowerCase())

      const sigNet  = isAPower ? netB : netA
      const pwrNet  = isAPower ? netA : isBPower ? netB : null
      const sigConn = sigNet?.connections?.find(c => lay.pinRegistry.has(c))
      const sigPt   = sigConn ? lay.pinRegistry.get(sigConn)! : null

      const lbl   = `${node.id} ${node.label}`
      const bw    = Math.max(84, lbl.length * PASSIVE_CH + 12)
      const bh    = PASSIVE_BH
      const color = wireColor((isAPower ? netB : netA)?.type ?? 'signal')

      // Defaults — overwritten in each branch
      let aA: PinPt = { x: 0, y: 0 }
      let aB: PinPt = { x: 0, y: 0 }
      let by        = 0
      let unplaced  = false

      if (sigPt && pwrNet) {
        // One end on a power or ground rail
        const t     = (pwrNet.type || '').toLowerCase()
        const isVcc = t === 'power'
        const ry    = isVcc
          ? (lay.vccRails.find(r => r.netId === pwrNet.id)?.y ?? VCC_Y_BASE)
          : lay.gndY

        if (isAPower) { aA = { x: sigPt.x, y: ry }; aB = sigPt }
        else          { aA = sigPt; aB = { x: sigPt.x, y: ry } }

        if (isVcc) {
          // Gap between last VCC rail and first IC box (always ≥40px)
          by = lastRailY + (lay.firstBoxY - lastRailY - bh) / 2
        } else {
          // Gap between last IC box and GND rail (always 50px)
          by = lastBoxBottom + (lay.gndY - lastBoxBottom - bh) / 2
        }
      } else {
        // Series passive: find IC pin anchors on each signal net
        const cA = netA?.connections?.find(c => lay.pinRegistry.has(c))
        const cB = netB?.connections?.find(c => lay.pinRegistry.has(c))

        if (!cA && !cB) {
          unplaced = true
        } else {
          const ptA = cA ? lay.pinRegistry.get(cA)! : lay.pinRegistry.get(cB!)!
          const ptB = cB ? lay.pinRegistry.get(cB)! : lay.pinRegistry.get(cA!)!
          aA = ptA
          aB = ptB
          by = (aA.y + aB.y) / 2 - bh / 2

          if (!cA || !cB) {
            // Partial route: only one anchor found — mark unplaced so no misleading wire
            unplaced = true
          } else {
            // Both anchors found — push above any IC box the passive would land in
            const natX = (aA.x + aB.x) / 2 - bw / 2
            by = pushAboveBoxes(natX, bw, bh, by, lay.boxPos)
          }
        }
      }

      let bx = (aA.x + aB.x) / 2 - bw / 2

      if (!unplaced) {
        const xKey = Math.round(bx / 10) * 10
        const slot = xSlots.get(xKey) ?? 0
        xSlots.set(xKey, slot + 1)
        bx += slot * (bw + 10)
        bx = Math.max(20, Math.min(SVG_W - bw - 20, bx))
      }

      const isVertical = !unplaced && Math.abs(aA.x - aB.x) < 8
      result.set(node.id, { bx, by, bw, bh, aA, aB, isVertical, color, label: lbl, unplaced })
    }
    return result
  }, [lay, passiveNetMap])

  const hasMsg        = warnings.length > 0 || ve.length > 0
  const unplacedNodes = lay.passiveNodes.filter(n => passiveLayout.get(n.id)?.unplaced)

  if (nodes.length === 0) {
    return (
      <div className="schematic-viewer">
        <svg width={SVG_W} height={120} viewBox={`0 0 ${SVG_W} 120`} className="schematic-svg">
          <rect width={SVG_W} height={120} fill={BG} />
          <text x={SVG_W / 2} y={62} textAnchor="middle" fill={TEXT_LO} fontSize={13} fontFamily="system-ui">
            No components to display.
          </text>
        </svg>
      </div>
    )
  }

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
        <svg width={SVG_W} height={lay.svgH} viewBox={`0 0 ${SVG_W} ${lay.svgH}`} className="schematic-svg">

          {/* Background */}
          <rect width={SVG_W} height={lay.svgH} fill={BG} />

          {/* Zone labels — fixed at y=14, just above the rail area */}
          {MAIN_ZONES.map(zone => (
            <text key={zone}
              x={COL_X[zone] + BOX_W / 2} y={14}
              textAnchor="middle" fill={ZONE_CLR[zone]}
              fontSize={9} fontWeight={700} letterSpacing={2} fontFamily="system-ui, sans-serif">
              {ZONE_LABELS[zone]}
            </text>
          ))}

          {/* VCC Rails — label above rail line at left start */}
          {lay.vccRails.map(rail => {
            const tapPts = rail.conns
              .filter(c => lay.boxPos.has(c.split('.')[0]))
              .map(c => lay.pinRegistry.get(c))
              .filter((p): p is PinPt => !!p)
            const minTapX    = tapPts.length > 0 ? Math.min(...tapPts.map(p => p.x)) - 20 : 20
            const railStartX = Math.max(20, minTapX)
            return (
              <g key={rail.netId}>
                <line x1={railStartX} y1={rail.y} x2={SVG_W - 20} y2={rail.y}
                  stroke={rail.color} strokeWidth={3} />
                <text x={railStartX + 4} y={rail.y - 3} textAnchor="start"
                  fill={rail.color} fontSize={8} fontWeight={700} fontFamily="ui-monospace, monospace">
                  {rail.label}
                </text>
                {tapPts.map((pt, i) => (
                  <g key={i}>
                    <line x1={pt.x} y1={pt.y} x2={pt.x} y2={rail.y}
                      stroke={rail.color} strokeWidth={1.5} strokeOpacity={0.7} />
                    <circle cx={pt.x} cy={rail.y} r={4} fill={rail.color} />
                  </g>
                ))}
              </g>
            )
          })}

          {/* GND Rail */}
          {lay.gndNet && (() => {
            const gnd    = lay.gndNet!
            const tapPts = (gnd.connections ?? [])
              .filter(c => lay.boxPos.has(c.split('.')[0]))
              .map(c => lay.pinRegistry.get(c))
              .filter((p): p is PinPt => !!p)
            const minTapX    = tapPts.length > 0 ? Math.min(...tapPts.map(p => p.x)) - 20 : 20
            const railStartX = Math.max(20, minTapX)
            return (
              <g>
                <line x1={railStartX} y1={lay.gndY} x2={SVG_W - 20} y2={lay.gndY}
                  stroke="#64748b" strokeWidth={3} strokeDasharray="6 3" />
                <text x={railStartX + 4} y={lay.gndY - 4} textAnchor="start"
                  fill="#64748b" fontSize={8} fontWeight={700} fontFamily="ui-monospace, monospace">
                  GND
                </text>
                {tapPts.map((pt, i) => (
                  <g key={i}>
                    <line x1={pt.x} y1={pt.y} x2={pt.x} y2={lay.gndY}
                      stroke="#64748b" strokeWidth={1.5} strokeOpacity={0.7} />
                    <circle cx={pt.x} cy={lay.gndY} r={4} fill="#64748b" />
                  </g>
                ))}
              </g>
            )
          })()}

          {/* Signal wires — below IC boxes */}
          {lay.signalNets.map(net => {
            const color = wireColor(net.type || '')
            const pts = [...new Set(net.connections ?? [])]
              .filter(c => lay.pinRegistry.has(c))
              .map(c => ({ key: c, ...lay.pinRegistry.get(c)! }))
              .sort((a, b) => a.x - b.x)
            if (pts.length < 2) return null
            const label    = net.label || net.id
            const shortLbl = label.length > 14 ? label.slice(0, 13) + '…' : label
            return (
              <g key={net.id}>
                {pts.slice(0, -1).map((pa, i) => {
                  const pb  = pts[i + 1]
                  const mid = elbowMid(pa.x, pa.y, pb.x, pb.y)
                  return (
                    <g key={i}>
                      <path d={elbowD(pa.x, pa.y, pb.x, pb.y)}
                        stroke={color} strokeWidth={1.5} strokeOpacity={0.8} fill="none" />
                      <rect x={mid.x - 26} y={mid.y - 7} width={52} height={14}
                        fill={BG} fillOpacity={0.92} rx={2} />
                      <text x={mid.x} y={mid.y + 4} textAnchor="middle"
                        fill={color} fontSize={7.5} fontFamily="ui-monospace, monospace">
                        {shortLbl}
                      </text>
                    </g>
                  )
                })}
              </g>
            )
          })}

          {/* IC Boxes — on top of signal wires */}
          {MAIN_ZONES.flatMap(zone =>
            lay.zones[zone].map(node => {
              const pos   = lay.boxPos.get(node.id)!
              const color = ZONE_CLR[zone] ?? BORDER
              const lp    = node.pins.filter(p => pinSide(p) === 'left')
              const rp    = node.pins.filter(p => pinSide(p) === 'right')
              return (
                <g key={node.id}>
                  <rect x={pos.x} y={pos.y} width={BOX_W} height={pos.h}
                    fill={PANEL} stroke={color} strokeWidth={1.5} rx={4} />
                  <line x1={pos.x + 1} y1={pos.y + HEADER_H - 4}
                    x2={pos.x + BOX_W - 1} y2={pos.y + HEADER_H - 4}
                    stroke={BORDER} strokeWidth={0.5} />

                  <text x={pos.x + BOX_W / 2} y={pos.y + 18}
                    textAnchor="middle" fill={TEXT_HI} fontSize={11} fontWeight={700}
                    fontFamily="ui-monospace, monospace">{node.id}</text>
                  <text x={pos.x + BOX_W / 2} y={pos.y + 32}
                    textAnchor="middle" fill={TEXT_MD} fontSize={9}
                    fontFamily="ui-monospace, monospace">{node.label}</text>
                  <text x={pos.x + BOX_W / 2} y={pos.y + 44}
                    textAnchor="middle" fill={TEXT_LO} fontSize={8}
                    fontFamily="system-ui, sans-serif">{node.type}</text>

                  {/* Left stubs — colored by connected net type */}
                  {lp.map((pin, i) => {
                    const py   = pos.y + HEADER_H + i * PIN_PITCH + PIN_PITCH / 2
                    const ex   = pos.x - STUB_LEN
                    const conn = `${node.id}.${pin.id}`
                    const sc   = pinNetTypeMap.has(conn) ? wireColor(pinNetTypeMap.get(conn)!) : color
                    return (
                      <g key={pin.id}>
                        <line x1={ex} y1={py} x2={pos.x} y2={py} stroke={sc} strokeWidth={1.5} />
                        <circle cx={ex} cy={py} r={3} fill={BG} stroke={sc} strokeWidth={1} />
                        <text x={pos.x + 5} y={py + 4} textAnchor="start"
                          fill={TEXT_MD} fontSize={8.5} fontFamily="ui-monospace, monospace">
                          {pin.label || pin.id}
                        </text>
                      </g>
                    )
                  })}

                  {/* Right stubs — colored by connected net type */}
                  {rp.map((pin, i) => {
                    const py   = pos.y + HEADER_H + i * PIN_PITCH + PIN_PITCH / 2
                    const ex   = pos.x + BOX_W + STUB_LEN
                    const conn = `${node.id}.${pin.id}`
                    const sc   = pinNetTypeMap.has(conn) ? wireColor(pinNetTypeMap.get(conn)!) : color
                    return (
                      <g key={pin.id}>
                        <line x1={pos.x + BOX_W} y1={py} x2={ex} y2={py} stroke={sc} strokeWidth={1.5} />
                        <circle cx={ex} cy={py} r={3} fill={BG} stroke={sc} strokeWidth={1} />
                        <text x={pos.x + BOX_W - 5} y={py + 4} textAnchor="end"
                          fill={TEXT_MD} fontSize={8.5} fontFamily="ui-monospace, monospace">
                          {pin.label || pin.id}
                        </text>
                      </g>
                    )
                  })}
                </g>
              )
            })
          )}

          {/* Passive wires — AFTER IC boxes so they render over opaque fills */}
          {lay.passiveNodes.map(node => {
            const pp = passiveLayout.get(node.id)
            if (!pp || pp.unplaced) return null
            const { bx, by, bw, bh, aA, aB, isVertical, color } = pp
            const cx = bx + bw / 2
            const cy = by + bh / 2

            let dA: string, dB: string
            if (isVertical) {
              if (aA.y <= aB.y) {
                dA = elbowD(aA.x, aA.y, cx, by)
                dB = elbowD(cx, by + bh, aB.x, aB.y)
              } else {
                dA = elbowD(aA.x, aA.y, cx, by + bh)
                dB = elbowD(cx, by, aB.x, aB.y)
              }
            } else {
              dA = elbowD(aA.x, aA.y, bx, cy)
              dB = elbowD(bx + bw, cy, aB.x, aB.y)
            }
            return (
              <g key={`pw-${node.id}`}>
                <path d={dA} stroke={color} strokeWidth={1.5} strokeOpacity={0.9} fill="none" />
                <path d={dB} stroke={color} strokeWidth={1.5} strokeOpacity={0.9} fill="none" />
              </g>
            )
          })}

          {/* Placed passive boxes — top layer */}
          {lay.passiveNodes.map(node => {
            const pp = passiveLayout.get(node.id)
            if (!pp || pp.unplaced) return null
            const { bx, by, bw, bh, color, label } = pp
            return (
              <g key={node.id}>
                <rect x={bx} y={by} width={bw} height={bh}
                  fill={PANEL} stroke={color} strokeWidth={1.5} rx={3} />
                <text x={bx + bw / 2} y={by + 14} textAnchor="middle"
                  fill={TEXT_HI} fontSize={8} fontFamily="ui-monospace, monospace">
                  {label}
                </text>
              </g>
            )
          })}

          {/* UNPLACED row — passives with no resolvable IC pin endpoints */}
          {unplacedNodes.length > 0 && (() => {
            let rowX = 24
            const rowY = lay.gndY + 36
            return (
              <g>
                <text x={20} y={lay.gndY + 28} fill={TEXT_LO} fontSize={7}
                  letterSpacing={1.5} fontFamily="system-ui">
                  UNPLACED
                </text>
                {unplacedNodes.map(node => {
                  const pp  = passiveLayout.get(node.id)!
                  const bx  = rowX
                  rowX += pp.bw + 8
                  return (
                    <g key={node.id}>
                      <rect x={bx} y={rowY} width={pp.bw} height={pp.bh}
                        fill={PANEL} stroke={pp.color} strokeWidth={1}
                        strokeDasharray="4 2" rx={3} />
                      <text x={bx + pp.bw / 2} y={rowY + 14} textAnchor="middle"
                        fill={TEXT_LO} fontSize={8} fontFamily="ui-monospace, monospace">
                        {pp.label}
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
