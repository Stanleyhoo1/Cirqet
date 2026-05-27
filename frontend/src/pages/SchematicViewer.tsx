import { useMemo } from 'react'
import type { SchematicResult, SchematicNode, SchematicNet } from '../lib/schematic'
import './schematic.css'

/* ── Layout constants ── */
const SVG_W = 860
const BOX_W = 120
const BOX_H = 50
const BOX_GAP = 14
const HEADER_Y = 16
const FIRST_BOX_Y = 34

// Left-edge x of boxes in each main zone
const ZONE_BOX_X: Record<string, number> = {
  power: 35,
  microcontroller: 285,
  sensors: 555,
}
// Center-x of each zone (for column headers)
const ZONE_CENTER_X: Record<string, number> = {
  power: 95,
  microcontroller: 360,
  sensors: 645,
}
const ZONE_HEADER: Record<string, string> = {
  power: 'POWER',
  microcontroller: 'MCU',
  sensors: 'SENSORS / DISPLAYS',
}
// Divider lines between zones
const ZONE_DIVIDERS = [200, 510]

// Passive zone
const PASSIVE_BOX_W = 140
const PASSIVE_BOX_H = 56
const PASSIVE_V_GAP = 10
const PASSIVE_SECTION_PAD = 48
const PASSIVE_HEADER_H = 22
// 3 passive columns spread evenly across SVG width
const PASSIVE_COL_X = [110, 360, 610]

/* ── Colors ── */
const NET_COLORS: Record<string, string> = {
  power: '#f59e0b',
  ground: '#64748b',
  gnd: '#64748b',
  signal: '#6366f1',
  i2c: '#3b82f6',
  spi: '#8b5cf6',
  uart: '#ec4899',
}
const NODE_BORDER_COLORS: Record<string, string> = {
  power: '#f59e0b',
  microcontroller: '#6366f1',
  sensor: '#22c55e',
  display: '#10b981',
  passive: '#94a3b8',
  other: '#94a3b8',
}

function netColor(type: string): string {
  return NET_COLORS[(type || '').toLowerCase()] ?? '#94a3b8'
}
function nodeBorderColor(type: string): string {
  return NODE_BORDER_COLORS[(type || '').toLowerCase()] ?? '#94a3b8'
}

/* ── Zone assignment ── */
type Zone = 'power' | 'microcontroller' | 'sensors' | 'passive'

function assignZone(node: SchematicNode): Zone {
  const t = (node.type || '').toLowerCase()
  if (t === 'power') return 'power'
  if (t === 'microcontroller') return 'microcontroller'
  if (t === 'sensor' || t === 'display') return 'sensors'
  return 'passive'
}

/* ── Position type ── */
interface BoxPos {
  x: number; y: number
  cx: number; cy: number
  w: number; h: number
}

/* ── Layout computation ── */
interface Layout {
  zones: Record<Zone, SchematicNode[]>
  mainPositions: Map<string, BoxPos>
  passivePositions: Map<string, BoxPos>
  nodeNets: Map<string, SchematicNet[]>
  passiveStartY: number
  svgHeight: number
}

function computeLayout(nodes: SchematicNode[], nets: SchematicNet[]): Layout {
  const zones: Record<Zone, SchematicNode[]> = {
    power: [], microcontroller: [], sensors: [], passive: [],
  }
  for (const n of nodes) zones[assignZone(n)].push(n)

  // Main column positions — nodes stacked vertically within each zone
  const mainPositions = new Map<string, BoxPos>()
  const colBottoms: number[] = []
  for (const zone of ['power', 'microcontroller', 'sensors'] as const) {
    const bx = ZONE_BOX_X[zone]
    let y = FIRST_BOX_Y
    for (const node of zones[zone]) {
      mainPositions.set(node.id, {
        x: bx, y,
        cx: bx + BOX_W / 2,
        cy: y + BOX_H / 2,
        w: BOX_W, h: BOX_H,
      })
      y += BOX_H + BOX_GAP
    }
    colBottoms.push(y)
  }
  const maxColY = Math.max(FIRST_BOX_Y + 60, ...colBottoms)

  // Passive zone — 3-column grid laid out below the main columns
  const passiveStartY = maxColY + PASSIVE_SECTION_PAD
  const passivePositions = new Map<string, BoxPos>()
  zones.passive.forEach((node, i) => {
    const col = i % 3
    const row = Math.floor(i / 3)
    const bx = PASSIVE_COL_X[col]
    const by = passiveStartY + PASSIVE_HEADER_H + row * (PASSIVE_BOX_H + PASSIVE_V_GAP)
    passivePositions.set(node.id, {
      x: bx, y: by,
      cx: bx + PASSIVE_BOX_W / 2,
      cy: by + PASSIVE_BOX_H / 2,
      w: PASSIVE_BOX_W, h: PASSIVE_BOX_H,
    })
  })

  // nodeId → nets lookup (for passive context labels)
  const nodeNets = new Map<string, SchematicNet[]>()
  for (const net of nets) {
    for (const conn of (net.connections || [])) {
      const nid = conn.split('.')[0]
      if (!nodeNets.has(nid)) nodeNets.set(nid, [])
      nodeNets.get(nid)!.push(net)
    }
  }

  const passiveRows = Math.ceil(zones.passive.length / 3)
  const passiveZoneH = zones.passive.length > 0
    ? PASSIVE_HEADER_H + passiveRows * (PASSIVE_BOX_H + PASSIVE_V_GAP) + 20
    : 0
  const svgHeight = passiveStartY + passiveZoneH + 24

  return { zones, mainPositions, passivePositions, nodeNets, passiveStartY, svgHeight }
}

/* ── Net line geometry ── */
function edgePoints(
  p1: BoxPos,
  p2: BoxPos,
): { x1: number; y1: number; x2: number; y2: number } {
  const dx = p2.cx - p1.cx
  const dy = p2.cy - p1.cy
  if (Math.abs(dx) >= Math.abs(dy)) {
    // Horizontal dominant: exit right/enter left (or reversed)
    return dx >= 0
      ? { x1: p1.x + p1.w, y1: p1.cy, x2: p2.x, y2: p2.cy }
      : { x1: p1.x, y1: p1.cy, x2: p2.x + p2.w, y2: p2.cy }
  }
  // Vertical dominant: exit bottom/enter top (or reversed)
  return dy >= 0
    ? { x1: p1.cx, y1: p1.y + p1.h, x2: p2.cx, y2: p2.y }
    : { x1: p1.cx, y1: p1.y, x2: p2.cx, y2: p2.y + p2.h }
}

/* ── Main component ── */
export default function SchematicViewer({ netlist }: { netlist: SchematicResult }) {
  const { nodes, nets, warnings = [], validation_errors: validationErrors = [] } = netlist

  const layout = useMemo(() => computeLayout(nodes, nets), [nodes, nets])

  // Net lines between non-passive nodes in different columns
  const netLines = useMemo(() => {
    type Line = {
      key: string
      x1: number; y1: number; x2: number; y2: number
      color: string; label: string
      lx: number; ly: number
    }
    const lines: Line[] = []

    for (const net of nets) {
      // Unique node IDs connected to this net, restricted to main zones
      const mainNodeIds = [
        ...new Set((net.connections || []).map(c => c.split('.')[0])),
      ].filter(id => layout.mainPositions.has(id))

      if (mainNodeIds.length < 2) continue

      // Draw a line for each consecutive pair
      for (let i = 0; i < mainNodeIds.length - 1; i++) {
        const pa = layout.mainPositions.get(mainNodeIds[i])!
        const pb = layout.mainPositions.get(mainNodeIds[i + 1])!
        const { x1, y1, x2, y2 } = edgePoints(pa, pb)
        lines.push({
          key: `${net.id}-${i}`,
          x1, y1, x2, y2,
          color: netColor(net.type),
          label: net.label || net.id,
          lx: (x1 + x2) / 2,
          ly: (y1 + y2) / 2,
        })
      }
    }
    return lines
  }, [nets, layout.mainPositions])

  const passiveCount = layout.zones.passive.length
  const hasMessages = warnings.length > 0 || validationErrors.length > 0

  if (nodes.length === 0) {
    return (
      <div className="schematic-viewer">
        <svg width={SVG_W} height={100} viewBox={`0 0 ${SVG_W} 100`} className="schematic-svg">
          <text x={SVG_W / 2} y={55} textAnchor="middle" fill="#94a3b8" fontSize={13} fontFamily="system-ui, sans-serif">
            No components to display.
          </text>
        </svg>
      </div>
    )
  }

  return (
    <div className="schematic-viewer">
      {hasMessages && (
        <details className="schematic-messages">
          <summary>
            {[
              validationErrors.length > 0 && `${validationErrors.length} validation error${validationErrors.length !== 1 ? 's' : ''}`,
              warnings.length > 0 && `${warnings.length} warning${warnings.length !== 1 ? 's' : ''}`,
            ].filter(Boolean).join(' | ')}
          </summary>
          <ul>
            {validationErrors.map((e, i) => <li key={`ve${i}`} className="schematic-msg-error">{e}</li>)}
            {warnings.map((w, i) => <li key={`w${i}`} className="schematic-msg-warning">{w}</li>)}
          </ul>
        </details>
      )}

      <div className="schematic-svg-wrap">
        <svg
          width={SVG_W}
          height={layout.svgHeight}
          viewBox={`0 0 ${SVG_W} ${layout.svgHeight}`}
          className="schematic-svg"
        >
          {/* Zone divider lines */}
          {ZONE_DIVIDERS.map(dx => (
            <line
              key={dx}
              x1={dx} y1={6}
              x2={dx} y2={layout.passiveStartY - 22}
              stroke="#e2e8f0" strokeWidth={1} strokeDasharray="4 3"
            />
          ))}

          {/* Column headers */}
          {(['power', 'microcontroller', 'sensors'] as const).map(zone => (
            <text
              key={zone}
              x={ZONE_CENTER_X[zone]} y={HEADER_Y}
              textAnchor="middle"
              fill="#94a3b8"
              fontSize={9} fontWeight={600}
              letterSpacing={1.5}
              fontFamily="system-ui, sans-serif"
            >
              {ZONE_HEADER[zone]}
            </text>
          ))}

          {/* Net lines */}
          {netLines.map(l => (
            <g key={l.key}>
              <line
                x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2}
                stroke={l.color} strokeWidth={1.5} strokeOpacity={0.65}
              />
              <rect
                x={l.lx - 26} y={l.ly - 7}
                width={52} height={13}
                fill="white" fillOpacity={0.92} rx={2}
              />
              <text
                x={l.lx} y={l.ly + 4}
                textAnchor="middle"
                fill={l.color}
                fontSize={8}
                fontFamily="ui-monospace, monospace"
              >
                {l.label.length > 12 ? l.label.slice(0, 11) + '…' : l.label}
              </text>
            </g>
          ))}

          {/* Main zone node boxes */}
          {(['power', 'microcontroller', 'sensors'] as const).map(zone =>
            layout.zones[zone].map(node => {
              const p = layout.mainPositions.get(node.id)!
              const color = nodeBorderColor(node.type)
              const idText = node.id.length > 14 ? node.id.slice(0, 13) + '…' : node.id
              const lblText = (node.label || '').length > 17
                ? (node.label || '').slice(0, 16) + '…'
                : (node.label || '')
              return (
                <g key={node.id}>
                  <rect
                    x={p.x} y={p.y} width={BOX_W} height={BOX_H}
                    fill="white" stroke={color} strokeWidth={1.5} rx={4}
                  />
                  <text
                    x={p.cx} y={p.y + 18}
                    textAnchor="middle"
                    fill="#1e293b"
                    fontSize={10} fontWeight={700}
                    fontFamily="ui-monospace, monospace"
                  >
                    {idText}
                  </text>
                  <text
                    x={p.cx} y={p.y + 33}
                    textAnchor="middle"
                    fill="#64748b"
                    fontSize={9}
                    fontFamily="system-ui, sans-serif"
                  >
                    {lblText}
                  </text>
                </g>
              )
            })
          )}

          {/* Passive zone separator + header */}
          {passiveCount > 0 && (
            <>
              <line
                x1={10} y1={layout.passiveStartY - 20}
                x2={SVG_W - 10} y2={layout.passiveStartY - 20}
                stroke="#e2e8f0" strokeWidth={1}
              />
              <text
                x={SVG_W / 2} y={layout.passiveStartY - 5}
                textAnchor="middle"
                fill="#94a3b8"
                fontSize={9} fontWeight={600}
                letterSpacing={1.5}
                fontFamily="system-ui, sans-serif"
              >
                {`AUTO-ADDED PASSIVES - ${passiveCount} component${passiveCount !== 1 ? 's' : ''}`}
              </text>
            </>
          )}

          {/* Passive node boxes */}
          {layout.zones.passive.map(node => {
            const p = layout.passivePositions.get(node.id)!
            const myNets = layout.nodeNets.get(node.id) || []
            const ctxLabel = myNets
              .map(n => n.label || n.id)
              .slice(0, 2)
              .join(', ')
            const idText = node.id.length > 20 ? node.id.slice(0, 19) + '…' : node.id
            const lblText = (node.label || '').length > 22
              ? (node.label || '').slice(0, 21) + '…'
              : (node.label || '')
            const ctxText = ctxLabel.length > 24 ? ctxLabel.slice(0, 23) + '…' : ctxLabel
            return (
              <g key={node.id}>
                <rect
                  x={p.x} y={p.y} width={PASSIVE_BOX_W} height={PASSIVE_BOX_H}
                  fill="white" stroke="#94a3b8" strokeWidth={1.5} rx={4}
                />
                <text
                  x={p.cx} y={p.y + 16}
                  textAnchor="middle"
                  fill="#1e293b"
                  fontSize={9} fontWeight={700}
                  fontFamily="ui-monospace, monospace"
                >
                  {idText}
                </text>
                <text
                  x={p.cx} y={p.y + 28}
                  textAnchor="middle"
                  fill="#64748b"
                  fontSize={8}
                  fontFamily="system-ui, sans-serif"
                >
                  {lblText}
                </text>
                {ctxText && (
                  <text
                    x={p.cx} y={p.y + 44}
                    textAnchor="middle"
                    fill="#94a3b8"
                    fontSize={7.5}
                    fontFamily="system-ui, sans-serif"
                  >
                    {ctxText}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}
