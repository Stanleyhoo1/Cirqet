// Dev utility: numeric audit of the SchematicSymbols layout for a netlist.
// HARD defects (crashes, body overlaps, wire-through-body, dangling/unrouted,
// undrawn parts, text-on-text/symbol, out-of-bounds) come from lib-audit.ts —
// the same checker the fuzz harness uses — so fixture reports and fuzz verdicts
// can't drift. The soft quality checks (glyph/stem crossings in full corridors,
// text-over-wire, crowding, flung labels, aspect, duplicate values, orphaned
// passives, wrong-side flybacks) stay here.
// Run inside the frontend container:  npx vite-node scripts/audit-symbols-layout.ts [netlist.json]
import { readFileSync } from 'node:fs'
import { computeLayout } from '../src/pages/SchematicSymbols'
import { hardDefects } from './lib-audit'

const netlistFile = process.argv[2] ?? './fixture-netlist.json'
const netlist = JSON.parse(readFileSync(new URL(netlistFile, import.meta.url), 'utf8'))
const layout = computeLayout(netlist)

type Rect = { id: string; x: number; y: number; w: number; h: number }

let issues = 0

// ── HARD defects (shared with the fuzz harness via lib-audit) ────────────────
console.log('── hard defects (lib-audit) ──')
const hard = hardDefects(netlist, layout)
for (const f of hard) console.log(`  ${f}`)
issues += hard.length

// ── Wire segments crossing power-flag glyphs/stems (soft: corridor residuals) ─
// Shrink rects 2px so wires that merely touch an edge don't count.
function segCrossesRect(x1: number, y1: number, x2: number, y2: number, r: Rect): boolean {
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

console.log('── wire-through-power-glyph crossings ──')
const glyphRects: Rect[] = layout.powerSymbols.map((ps, i) => ({
  id: `pwrglyph-${i}(${ps.label})`,
  x: ps.glyphX - 10,
  y: ps.type === 'vcc' ? ps.railY - 22 : ps.railY,
  w: 20,
  h: 22,
}))
// Pin→rail stems too: a wire running along/through another pin's flag stem
// reads as a tap onto that rail (relay COIL- drop overlaid COIL+'s 5V stem).
const stemRects: Rect[] = []
layout.powerSymbols.forEach((ps, i) => {
  for (const m of ps.members) {
    if (m.y === ps.railY) continue
    stemRects.push({
      id: `pwrstem-${i}(${ps.label})`,
      x: m.x - 3,
      y: Math.min(m.y, ps.railY),
      w: 6,
      h: Math.abs(m.y - ps.railY),
    })
  }
})
for (const w of layout.wires) {
  for (const s of w.segments) {
    for (const r of glyphRects) {
      if (segCrossesRect(s.x1, s.y1, s.x2, s.y2, r)) {
        console.log(
          `  GLYPH-CROSSING net=${w.net.id} seg=(${s.x1},${s.y1})→(${s.x2},${s.y2}) through ${r.id}`,
        )
        issues++
      }
    }
    for (const r of stemRects) {
      if (segCrossesRect(s.x1, s.y1, s.x2, s.y2, r)) {
        console.log(
          `  STEM-CROSSING net=${w.net.id} seg=(${s.x1},${s.y1})→(${s.x2},${s.y2}) through ${r.id}`,
        )
        issues++
      }
    }
  }
}

// ── Text crossing wires (soft — reported, not counted as hard issues) ────────
const visible = layout.labels.filter((l) => l.fontSize > 0)
const wireBlk = layout.labels.filter((l) => l.key.startsWith('wireblk'))
const lblOverlap = (a: (typeof visible)[0], b: (typeof visible)[0]) =>
  a.bx < b.bx + b.bw && b.bx < a.bx + a.bw && a.by < b.by + b.bh && b.by < a.by + a.bh
let wireCross = 0
for (const v of visible) {
  if (v.key.startsWith('pill-')) continue // pills intentionally ride wires
  if (wireBlk.some((b) => lblOverlap(v, b))) wireCross++
}
console.log(`  text-over-wire labels: ${wireCross} (soft)`)

// ── Label crowding (visible labels closer than PAD, not just overlapping) ────
// Hard overlap (lib-audit) misses labels that sit 1-5px apart and read as a
// single mangled line ("SW1 AMS1117-3.3"). Inflate each bbox by PAD/2 and look
// for overlap of the inflated boxes.
console.log('── label crowding (gap < 6px) ──')
const PAD = 6
const crowd = (a: (typeof visible)[0], b: (typeof visible)[0]) =>
  a.bx - PAD < b.bx + b.bw &&
  b.bx - PAD < a.bx + a.bw &&
  a.by - PAD < b.by + b.bh &&
  b.by - PAD < a.by + a.bh
for (let i = 0; i < visible.length; i++) {
  for (let j = i + 1; j < visible.length; j++) {
    if (!lblOverlap(visible[i], visible[j]) && crowd(visible[i], visible[j])) {
      console.log(`  CROWDED ${visible[i].key} × ${visible[j].key}`)
      issues++
    }
  }
}

// ── Flung value/ref labels (lost association with their owner) ───────────────
// A value or ref label whose anchor strays far from its component/passive body
// center has been marched away by collision avoidance — it no longer reads as
// belonging to that part. MAX_DRIFT is generous: a label should stay within a
// body-half-width + comfortable margin of its owner.
console.log('── flung labels ──')
const ownerCenter = new Map<string, { x: number; y: number; hw: number; hh: number }>()
for (const c of layout.components)
  ownerCenter.set(c.node.id, { x: c.cx, y: c.cy, hw: c.w / 2, hh: c.h / 2 })
for (const ip of layout.inlinePassives) {
  const hw = ip.vertical ? 8 : 37
  const hh = ip.vertical ? 37 : 8
  ownerCenter.set(ip.node.id, { x: ip.cx, y: ip.cy, hw, hh })
}
const MARGIN = 44
for (const lb of visible) {
  const m = /^(?:val|ref)-(.+)$/.exec(lb.key)
  if (!m) continue
  const o = ownerCenter.get(m[1])
  if (!o) continue
  const dx = Math.abs(lb.x - o.x),
    dy = Math.abs(lb.y - o.y)
  if (dx > o.hw + MARGIN || dy > o.hh + MARGIN) {
    console.log(
      `  FLUNG ${lb.key} at (${Math.round(lb.x)},${Math.round(lb.y)}) owner (${Math.round(o.x)},${Math.round(o.y)}) drift=(${Math.round(dx)},${Math.round(dy)}) allow=(${Math.round(o.hw + MARGIN)},${Math.round(o.hh + MARGIN)})`,
    )
    issues++
  }
}

// ── Rule 9: overall layout should read wide, not tall ─────────────────────────
console.log('── Rule 9: aspect ratio (want width ≥ height) ──')
{
  const bw = layout.bounds.maxX - layout.bounds.minX
  const bh = layout.bounds.maxY - layout.bounds.minY
  const ratio = bw / bh
  console.log(`  width=${Math.round(bw)} height=${Math.round(bh)} w:h=${ratio.toFixed(2)}`)
  if (ratio < 1.0) {
    console.log(`  TOO-TALL: aspect ${ratio.toFixed(2)} < 1.0`)
    issues++
  }
}

// ── Ambiguous duplicate value labels ──────────────────────────────────────────
// Two parts with DIFFERENT raw labels must not display the SAME truncated value
// text ("100nF Decoupling…" ×3) — the display has erased the distinguishing
// detail (e.g. the "(U2)" owner hint).
console.log('── duplicate displayed values ──')
{
  const vals = visible.filter((l) => l.key.startsWith('val-'))
  const byText = new Map<string, typeof vals>()
  for (const v of vals) {
    const arr = byText.get(v.text) ?? []
    arr.push(v)
    byText.set(v.text, arr)
  }
  for (const [text, arr] of byText) {
    const rawSet = new Set(arr.map((v) => v.title ?? v.text))
    if (arr.length > 1 && rawSet.size > 1) {
      console.log(
        `  DUP-VALUE "${text}" shown for: ${arr.map((v) => v.key).join(', ')} (raw labels differ)`,
      )
      issues++
    }
  }
}

// ── Owner-hinted passives far from their owner ───────────────────────────────
// A passive whose label names its owner ("100nF Decoupling Cap (U3)") must sit
// near that component — placed rail-flag caps have NO wire to their IC, so
// distance is the only thing tying them together visually.
console.log('── orphaned owner-hinted passives ──')
{
  const OWNER_MARGIN = 160
  for (const ip of layout.inlinePassives) {
    const m = /\(([A-Za-z]{1,4}\d+)\)/.exec(ip.node.label || '')
    if (!m) continue
    const owner = layout.components.find((c) => c.node.id.toLowerCase() === m[1].toLowerCase())
    if (!owner) continue
    const dx = Math.abs(ip.cx - owner.cx),
      dy = Math.abs(ip.cy - owner.cy)
    if (dx > owner.w / 2 + OWNER_MARGIN || dy > owner.h / 2 + OWNER_MARGIN) {
      console.log(
        `  ORPHANED ${ip.node.id} at (${Math.round(ip.cx)},${Math.round(ip.cy)}) owner ${owner.node.id} (${Math.round(owner.cx)},${Math.round(owner.cy)}) drift=(${Math.round(dx)},${Math.round(dy)})`,
      )
      issues++
    }
  }
}

// ── Flyback/protection diode docked on the wrong side of its span target ─────
// Phase 2d docks a 2-pin diode beside the component both its nets bridge. It
// must sit on the side where the bridged pins actually are (a relay-coil
// flyback beside the CONTACT pins reads as protection across the contacts).
console.log('── flyback diodes on wrong side ──')
for (const d of layout.components) {
  if (d.kind !== 'diode' || d.node.pins.length !== 2) continue
  const dNets = d.node.pins
    .map((p) => netlist.nets.find((n: any) => n.connections.includes(`${d.node.id}.${p.id}`)))
    .filter(Boolean)
  if (dNets.length !== 2) continue
  const [n1, n2] = dNets
  const common = [...new Set<string>(n1.connections.map((c: string) => c.split('.')[0]))].filter(
    (nid) =>
      nid !== d.node.id &&
      n2.connections.some((c: string) => c.split('.')[0] === nid) &&
      layout.components.some((c) => c.node.id === nid),
  )
  if (common.length === 0) continue
  const targetId = common.sort(
    (a, b) =>
      (netlist.nodes.find((n: any) => n.id === a)?.pins.length ?? 99) -
      (netlist.nodes.find((n: any) => n.id === b)?.pins.length ?? 99),
  )[0]
  const target = layout.components.find((c) => c.node.id === targetId)!
  const bridgedXs: number[] = []
  for (const net of [n1, n2]) {
    for (const conn of net.connections as string[]) {
      if (conn.split('.')[0] !== targetId) continue
      const pt = layout.pinPos.get(conn)
      if (pt) bridgedXs.push(pt.x)
    }
  }
  if (bridgedXs.length === 0) continue
  const meanX = bridgedXs.reduce((a, b) => a + b, 0) / bridgedXs.length
  const pinSide = meanX - target.cx
  const diodeSide = d.cx - target.cx
  if (Math.abs(pinSide) > 10 && Math.sign(pinSide) !== Math.sign(diodeSide)) {
    console.log(
      `  WRONG-SIDE ${d.node.id} at x=${Math.round(d.cx)} but ${targetId}'s bridged pins are on the ${pinSide < 0 ? 'left' : 'right'} (meanX=${Math.round(meanX)}, body cx=${Math.round(target.cx)})`,
    )
    issues++
  }
}

console.log(`\nTOTAL ISSUES: ${issues}`)
