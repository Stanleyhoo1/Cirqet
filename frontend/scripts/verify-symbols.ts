// Rule verification (per the spec): log every rendered node with its rendered
// label, zone, geometry and net-neighbours, then assert the invariants:
//   - no rendered label contains two component names (Rule 1)
//   - no pin label contains a join artifact across two pins (Rule 3)
//   - aspect ratio width:height > 1 (Rule 9)
// Run:  npx vite-node scripts/verify-symbols.ts [netlist.json]
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { readFileSync } from 'node:fs'
import SchematicSymbols, {
  computeLayout,
  displayName,
  isProgrammingInterface,
} from '../src/pages/SchematicSymbols'

const file = process.argv[2] ?? './stress-netlist.json'
const netlist = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
const layout = computeLayout(netlist)

// neighbours per node, from the nets
const neighbours = new Map<string, Set<string>>()
for (const net of netlist.nets) {
  const ids = [...new Set(net.connections.map((c: string) => c.split('.')[0]))] as string[]
  for (const a of ids)
    for (const b of ids)
      if (a !== b) {
        if (!neighbours.has(a)) neighbours.set(a, new Set())
        neighbours.get(a)!.add(b)
      }
}

console.log('id    label(rendered)        zone        x      y     w    h    neighbours')
const rows = [
  ...layout.components.map((c) => ({
    id: c.node.id,
    label: displayName(c.node.label, 18),
    zone: c.zone,
    x: c.cx,
    y: c.cy,
    w: c.w,
    h: c.h,
  })),
  ...layout.inlinePassives.map((ip) => ({
    id: ip.node.id,
    label: displayName(ip.node.label, 18),
    zone: '(passive)',
    x: ip.cx,
    y: ip.cy,
    w: 0,
    h: 0,
  })),
]
for (const r of rows) {
  console.log(
    r.id.padEnd(5),
    r.label.padEnd(22),
    String(r.zone).padEnd(11),
    String(Math.round(r.x)).padStart(5),
    String(Math.round(r.y)).padStart(6),
    String(r.w).padStart(4),
    String(r.h).padStart(4),
    '  ' + [...(neighbours.get(r.id) ?? [])].join(','),
  )
}

// ── Assertions ────────────────────────────────────────────────────────────────
let fail = 0
const html = renderToStaticMarkup(React.createElement(SchematicSymbols, { netlist }))
const visibleText = (inner: string) =>
  inner
    .replace(/<title>[\s\S]*?<\/title>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
const texts = [...html.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)]
  .map((m) => visibleText(m[1]))
  .filter(Boolean)

const descs = [
  ...new Set(
    netlist.nodes.map((n: any) => stripParens(n.label)).filter((s: string) => s.length >= 4),
  ),
] as string[]
function stripParens(s: string) {
  return (s || '').replace(/\s*\([^)]*\)/g, '').trim()
}
for (const t of texts) {
  // Two parts can legitimately share a substring ("Flyback Diode" vs "Relay
  // Flyback Diode") — only distinct MAXIMAL matches indicate a concatenation.
  const hits = descs.filter((d) => t.includes(d))
  const maximal = hits.filter((d) => !hits.some((o) => o !== d && o.includes(d)))
  if (maximal.length >= 2) {
    console.log(`FAIL Rule 1: label has two component names: ${JSON.stringify(t)}`)
    fail++
  }
  // Exception: a trailing refdes hint "(U2)" is deliberately re-appended to
  // owner-hinted passives (decoupling caps) — it is the only ownership cue.
  const t2 = t.replace(/\s*\([A-Za-z]{1,6}\d{0,4}\)$/, '')
  if (t2.includes('(') || t2.includes(')')) {
    console.log(`FAIL Rule 2/3: parenthetical/join leaked: ${JSON.stringify(t)}`)
    fail++
  }
  if (t.length > 26) {
    console.log(`FAIL Rule 10: label > 26 chars: ${JSON.stringify(t)}`)
    fail++
  }
}

const bw = layout.bounds.maxX - layout.bounds.minX
const bh = layout.bounds.maxY - layout.bounds.minY
console.log(`\naspect width:height = ${(bw / bh).toFixed(2)} (${Math.round(bw)}×${Math.round(bh)})`)
if (bw / bh <= 1) {
  console.log('FAIL Rule 9: layout is taller than wide')
  fail++
}

const renderedDebug = layout.components.filter((c) => isProgrammingInterface(c.node))
if (renderedDebug.length) {
  console.log(`FAIL Rule 5: programming interface rendered: ${renderedDebug.map((c) => c.node.id)}`)
  fail++
}

console.log(fail === 0 ? '\n✅ all assertions pass' : `\n❌ ${fail} assertion failures`)
