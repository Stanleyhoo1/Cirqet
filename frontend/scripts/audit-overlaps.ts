// Dev utility: audit a layout for (a) pins that never got a routed position
// (unroutable → invisible wires) and (b) rendered text labels overlapping wire
// segments, power stems, or each other.
// Run:  npx vite-node scripts/audit-overlaps.ts [netlist.json]
import { readFileSync } from 'node:fs'
import { computeLayout } from '../src/pages/SchematicSymbols'

const file = process.argv[2] ?? './repro-issues.json'
const netlist = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
const layout = computeLayout(netlist)

let issues = 0

// (a) unplaced pins: a pin referenced by a net but absent from pinPos
console.log('── unplaced pins (net-connected but no layout position) ──')
const compIds = new Set(layout.components.map((c) => c.node.id))
for (const net of netlist.nets) {
  for (const conn of net.connections) {
    const [nid] = conn.split('.')
    if (!compIds.has(nid)) continue // inline passives handled separately
    if (!layout.pinPos.has(conn)) {
      console.log('  UNPLACED:', conn, 'on net', net.id)
      issues++
    }
  }
}

// (b) text labels overlapping wires / power stems / other text
type Rect = { x1: number; y1: number; x2: number; y2: number; what: string }
const wireRects: Rect[] = []
for (const w of layout.wires) {
  for (const s of w.segments) {
    wireRects.push({
      x1: Math.min(s.x1, s.x2) - 1,
      y1: Math.min(s.y1, s.y2) - 1,
      x2: Math.max(s.x1, s.x2) + 1,
      y2: Math.max(s.y1, s.y2) + 1,
      what: `wire ${w.net.id}`,
    })
  }
}
for (const ps of layout.powerSymbols) {
  // stem from each member pin to the rail/glyph plus the glyph column itself
  for (const m of ps.members) {
    wireRects.push({
      x1: m.x - 1,
      y1: Math.min(m.y, ps.railY) - 1,
      x2: m.x + 1,
      y2: Math.max(m.y, ps.railY) + 1,
      what: `pwr-stem ${ps.label}`,
    })
  }
  const gy = ps.type === 'vcc' ? ps.railY - 22 : ps.railY
  wireRects.push({
    x1: ps.glyphX - 8,
    y1: gy,
    x2: ps.glyphX + 8,
    y2: gy + 22,
    what: `pwr-glyph ${ps.label}`,
  })
}

const texts = layout.labels.filter((l) => l.fontSize > 0 && l.text)
console.log('── text labels overlapping wires/power stems ──')
for (const t of texts) {
  for (const r of wireRects) {
    if (t.bx < r.x2 && t.bx + t.bw > r.x1 && t.by < r.y2 && t.by + t.bh > r.y1) {
      console.log(
        `  ON-WIRE: "${t.text}" (${t.key}) bbox[${Math.round(t.bx)},${Math.round(t.by)},${Math.round(t.bw)}x${Math.round(t.bh)}] × ${r.what}`,
      )
      issues++
    }
  }
}

console.log('── text labels overlapping each other ──')
for (let i = 0; i < texts.length; i++)
  for (let j = i + 1; j < texts.length; j++) {
    const a = texts[i],
      b = texts[j]
    if (a.bx < b.bx + b.bw && a.bx + a.bw > b.bx && a.by < b.by + b.bh && a.by + a.bh > b.by) {
      console.log(`  TEXT×TEXT: "${a.text}" (${a.key}) × "${b.text}" (${b.key})`)
      issues++
    }
  }

console.log(`\nOVERLAP ISSUES: ${issues}`)
