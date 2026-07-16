// Hard-defect audit shared by audit-symbols-layout.ts (fixture reports) and
// fuzz-symbols.ts (the reliability harness) so the two verdicts can't drift.
// A HARD defect means the schematic is broken or misleading — a layout crash,
// overlapping bodies, a wire through a component, a dangling endpoint, an
// unrouted net, an undrawn component, text printed on text or on a symbol,
// content outside the sheet bounds — as opposed to soft crowding (labels a few
// px apart), which is a quality issue reported separately by the layout audit.
import {
  computeLayout,
  isProgrammingInterface,
  isElectrical,
  pillMinLen,
} from '../src/pages/SchematicSymbols'

export type Netlist = Parameters<typeof computeLayout>[0]
export type Layout = ReturnType<typeof computeLayout>

const POWER = new Set(['power', 'ground', 'gnd'])

type Rect = { id: string; x: number; y: number; w: number; h: number }

function segCrossesRect(x1: number, y1: number, x2: number, y2: number, r: Rect): boolean {
  // 2px shrink so wires that merely touch a body edge or pin stub don't count.
  const rx1 = r.x + 2,
    ry1 = r.y + 2,
    rx2 = r.x + r.w - 2,
    ry2 = r.y + r.h - 2
  if (Math.abs(y1 - y2) < 0.5) {
    // horizontal
    if (y1 <= ry1 || y1 >= ry2) return false
    return Math.min(x1, x2) < rx2 && Math.max(x1, x2) > rx1
  }
  if (Math.abs(x1 - x2) < 0.5) {
    // vertical
    if (x1 <= rx1 || x1 >= rx2) return false
    return Math.min(y1, y2) < ry2 && Math.max(y1, y2) > ry1
  }
  return false
}

export function passiveFootprint(ip: Layout['inlinePassives'][0]): Rect {
  const span = ip.kind === 'capacitor' ? 38 : 74
  const bw = ip.vertical ? 16 : span
  const bh = ip.vertical ? span : 16
  return { id: ip.node.id, x: ip.cx - bw / 2, y: ip.cy - bh / 2, w: bw, h: bh }
}

// Runs computeLayout (unless a layout is supplied) and returns one line per
// hard defect; an empty array means the netlist renders hard-clean.
export function hardDefects(netlist: Netlist, layoutIn?: Layout): string[] {
  const fails: string[] = []
  let layout: Layout
  try {
    layout = layoutIn ?? computeLayout(netlist)
  } catch (e) {
    return [`CRASH: ${(e as Error)?.message ?? String(e)}`]
  }

  const omitIds = new Set<string>(
    netlist.nodes.filter((n) => isProgrammingInterface(n) || !isElectrical(n)).map((n) => n.id),
  )
  const omitted = (conn: string) => omitIds.has(conn.split('.')[0])

  // ── 0. Non-finite coordinates ─────────────────────────────────────────────
  const finite = (...ns: number[]) => ns.every(Number.isFinite)
  for (const c of layout.components) {
    if (!finite(c.cx, c.cy, c.w, c.h)) fails.push(`NONFINITE component ${c.node.id}`)
  }
  for (const [k, p] of layout.pinPos) {
    if (!finite(p.x, p.y)) fails.push(`NONFINITE pin ${k}`)
  }
  for (const w of layout.wires) {
    for (const s of w.segments) {
      if (!finite(s.x1, s.y1, s.x2, s.y2)) {
        fails.push(`NONFINITE wire net=${w.net.id}`)
        break
      }
    }
  }
  for (const l of layout.labels) {
    if (l.fontSize > 0 && !finite(l.x, l.y, l.bx, l.by, l.bw, l.bh))
      fails.push(`NONFINITE label ${l.key}`)
  }
  const { bounds } = layout
  if (!finite(bounds.minX, bounds.minY, bounds.maxX, bounds.maxY)) fails.push('NONFINITE bounds')
  if (fails.length) return fails // geometry below is meaningless on NaNs

  // ── 1. Every non-omitted node must actually be drawn ─────────────────────
  // A passive that fails every placement pass (or a node no phase claims) is
  // simply absent from the sheet — the circuit silently loses a part.
  const drawn = new Set<string>([
    ...layout.components.map((c) => c.node.id),
    ...layout.inlinePassives.map((ip) => ip.node.id),
  ])
  for (const n of netlist.nodes) {
    if (!omitIds.has(n.id) && !drawn.has(n.id))
      fails.push(`MISSING-COMPONENT ${n.id} (${n.type}) never placed`)
  }

  // ── 2. Body-body overlaps ─────────────────────────────────────────────────
  const bodies: Rect[] = [
    ...layout.components.map((c) => ({
      id: c.node.id,
      x: c.cx - c.w / 2,
      y: c.cy - c.h / 2,
      w: c.w,
      h: c.h,
    })),
    ...layout.inlinePassives.map(passiveFootprint),
  ]
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i],
        b = bodies[j]
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) {
        fails.push(`OVERLAP ${a.id} × ${b.id}`)
      }
    }
  }

  // ── 3. Wire segments crossing bodies ──────────────────────────────────────
  for (const w of layout.wires) {
    const netOwners = new Set(w.net.connections.map((c: string) => c.split('.')[0]))
    for (const s of w.segments) {
      for (const r of bodies) {
        if (netOwners.has(r.id)) {
          // A wire may cross its OWN component only as a pin lead — at least
          // one segment endpoint within stub reach of the body. A full
          // traversal (both ends outside) hides under the opaque box.
          const m = 16
          const inReach = (x: number, y: number) =>
            x >= r.x - m && x <= r.x + r.w + m && y >= r.y - m && y <= r.y + r.h + m
          if (inReach(s.x1, s.y1) || inReach(s.x2, s.y2)) continue
        }
        if (segCrossesRect(s.x1, s.y1, s.x2, s.y2, r)) {
          fails.push(
            `CROSSING net=${w.net.id} seg=(${s.x1},${s.y1})→(${s.x2},${s.y2}) through ${r.id}`,
          )
        }
      }
    }
  }

  // ── 4. Dangling wire endpoints ────────────────────────────────────────────
  // Every degree-1 endpoint of a net's segment graph must sit on one of the
  // net's pin positions (T-junction endpoints on a segment interior are OK).
  const pinLC = new Map<string, { x: number; y: number }>()
  for (const [k, v] of layout.pinPos) pinLC.set(k.toLowerCase(), v)
  const getPin = (c: string) => layout.pinPos.get(c) ?? pinLC.get(c.toLowerCase())
  for (const w of layout.wires) {
    const key = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`
    const degree = new Map<string, { x: number; y: number; n: number }>()
    for (const s of w.segments) {
      for (const [x, y] of [
        [s.x1, s.y1],
        [s.x2, s.y2],
      ] as const) {
        const k = key(x, y)
        const e = degree.get(k)
        if (e) e.n++
        else degree.set(k, { x, y, n: 1 })
      }
    }
    const pinPts = w.net.connections
      .map((c: string) => getPin(c))
      .filter((p): p is { x: number; y: number } => !!p)
    // 0.5px interior margin: a T whose bar lands a hair inside another
    // segment's end is still visually attached (degree-1 points only reach
    // here, so a true corner has already been excluded by the degree test).
    const onSegInterior = (x: number, y: number) =>
      w.segments.some((s) => {
        if (Math.abs(s.y1 - s.y2) < 0.5 && Math.abs(y - s.y1) < 1)
          return x > Math.min(s.x1, s.x2) + 0.5 && x < Math.max(s.x1, s.x2) - 0.5
        if (Math.abs(s.x1 - s.x2) < 0.5 && Math.abs(x - s.x1) < 1)
          return y > Math.min(s.y1, s.y2) + 0.5 && y < Math.max(s.y1, s.y2) - 0.5
        return false
      })
    for (const e of degree.values()) {
      if (e.n > 1) continue
      const onPin = pinPts.some((p) => Math.abs(p.x - e.x) < 2 && Math.abs(p.y - e.y) < 2)
      if (!onPin && !onSegInterior(e.x, e.y))
        fails.push(`DANGLING net=${w.net.id} at (${e.x},${e.y})`)
    }
  }

  // ── 5. Unrouted nets / unplaced pins ──────────────────────────────────────
  for (const net of netlist.nets) {
    const isPower = POWER.has(net.type.toLowerCase())
    if (!isPower) {
      const pts = net.connections.filter((c: string) => getPin(c))
      if (pts.length >= 2 && !layout.wires.some((w) => w.net.id === net.id)) {
        fails.push(`UNROUTED net=${net.id}`)
      }
    }
    for (const c of net.connections) {
      if (omitted(c)) continue
      if (!drawn.has(c.split('.')[0])) continue // already MISSING-COMPONENT
      if (!getPin(c)) fails.push(`UNPLACED pin ${c} (net=${net.id})`)
    }
  }

  // ── 6. Hard label collisions (visible text on text / on a symbol) ─────────
  const visible = layout.labels.filter((l) => l.fontSize > 0 && l.bw > 0)
  const blockers = layout.labels.filter((l) => l.fontSize === 0 && !l.key.startsWith('wireblk'))
  const lblOverlap = (a: (typeof visible)[0], b: (typeof visible)[0]) =>
    a.bx < b.bx + b.bw && b.bx < a.bx + a.bw && a.by < b.by + b.bh && b.by < a.by + a.bh
  for (let i = 0; i < visible.length; i++) {
    for (let j = i + 1; j < visible.length; j++) {
      if (lblOverlap(visible[i], visible[j]))
        fails.push(`LABEL×LABEL ${visible[i].key} × ${visible[j].key}`)
    }
    for (const b of blockers) {
      if (lblOverlap(visible[i], b)) fails.push(`LABEL×BODY ${visible[i].key} × ${b.key}`)
    }
  }

  // ── 7. Floating net pills (a rendered pill must sit on its wire) ──────────
  const distToSeg = (
    px: number,
    py: number,
    s: { x1: number; y1: number; x2: number; y2: number },
  ) => {
    const vx = s.x2 - s.x1,
      vy = s.y2 - s.y1
    const len2 = vx * vx + vy * vy
    const t =
      len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - s.x1) * vx + (py - s.y1) * vy) / len2))
    return Math.hypot(px - (s.x1 + t * vx), py - (s.y1 + t * vy))
  }
  for (const w of layout.wires) {
    if (w.hideLabel) continue // suppressed pills aren't drawn
    const totalLen = w.segments.reduce(
      (s, g) => s + Math.abs(g.x2 - g.x1) + Math.abs(g.y2 - g.y1),
      0,
    )
    if (totalLen < pillMinLen(w.net)) continue
    const d = Math.min(...w.segments.map((s) => distToSeg(w.labelPos.x, w.labelPos.y, s)))
    if (d > 20) fails.push(`FLOATING-PILL net=${w.net.id} dist=${Math.round(d)}`)
  }

  // ── 8. Out-of-bounds content (would clip at the sheet edge) ───────────────
  const oob = (x1: number, y1: number, x2: number, y2: number) =>
    Math.min(x1, x2) < bounds.minX ||
    Math.max(x1, x2) > bounds.maxX ||
    Math.min(y1, y2) < bounds.minY ||
    Math.max(y1, y2) > bounds.maxY
  for (const l of visible) {
    if (oob(l.bx, l.by, l.bx + l.bw, l.by + l.bh)) fails.push(`OUT-OF-BOUNDS label ${l.key}`)
  }
  for (const w of layout.wires) {
    for (const s of w.segments) {
      if (oob(s.x1, s.y1, s.x2, s.y2)) {
        fails.push(`OUT-OF-BOUNDS wire net=${w.net.id}`)
        break
      }
    }
  }
  for (const ps of layout.powerSymbols) {
    const gy1 = ps.type === 'vcc' ? ps.railY - 22 : ps.railY
    const gy2 = ps.type === 'vcc' ? ps.railY : ps.railY + 18
    if (oob(ps.railMinX - 10, gy1, ps.railMaxX + 10, gy2))
      fails.push(`OUT-OF-BOUNDS power symbol "${ps.label}"`)
  }

  return fails
}
