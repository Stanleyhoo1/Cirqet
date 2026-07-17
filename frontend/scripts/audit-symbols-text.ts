// Dev utility: SSR-render SchematicSymbols and audit the ACTUAL displayed text
// (Rules 1/2/3/10). Tooltip <title> content is intentionally full text and is
// excluded. Run:  npx vite-node scripts/audit-symbols-text.ts [netlist.json]
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { readFileSync } from 'node:fs'
import SchematicSymbols from '../src/pages/SchematicSymbols'

const file = process.argv[2] ?? './stress-netlist.json'
const netlist = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
const html = renderToStaticMarkup(React.createElement(SchematicSymbols, { netlist }))

let issues = 0

// Visible text of one <text> element: drop the <title> tooltip and any child
// tags (tspan), decode the few entities React emits.
const visibleText = (inner: string) =>
  inner
    .replace(/<title>[\s\S]*?<\/title>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()

const blocks = [...html.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)]
  .map((m) => visibleText(m[1]))
  .filter((t) => t.length > 0)

// ── Rule 2: parenthetical detail must be stripped from every displayed label ──
console.log('── Rule 2: parentheticals in displayed text ──')
for (const t of blocks) {
  // Trailing refdes hint "(U2)" is allowed — deliberately re-appended to
  // owner-hinted passives (decoupling caps) as the ownership cue.
  const t2 = t.replace(/\s*\([A-Za-z]{1,6}\d{0,4}\)$/, '')
  if (t2.includes('(') || t2.includes(')')) {
    console.log('  PAREN:', JSON.stringify(t))
    issues++
  }
}

// ── Rule 10: no displayed label exceeds the longest allowed budget (26) ───────
// Component description is the longest at 26 (pills 20, pins 12); anything past
// 26 means truncation was skipped or two labels were concatenated (Rules 1/3).
console.log('── Rule 10: displayed text length ≤ 26 ──')
for (const t of blocks) {
  if (t.length > 26) {
    console.log(`  LONG(${t.length}):`, JSON.stringify(t))
    issues++
  }
}

// ── Rules 1/3: a label must not contain two component/pin names joined ────────
// Heuristic: a displayed label that contains another node's full id+description
// or two parenthetical-stripped pin labels run together. The length cap above
// catches most; here we flag the explicit "/"+"+" join artifact across words
// that survived stripping (e.g. "Pump V+Pump GND").
console.log('── Rules 1/3: concatenated labels ──')
const nodeLabels: string[] = [
  ...new Set(
    netlist.nodes
      .map((n: any) => (n.label || '').replace(/\s*\([^)]*\)/g, '').trim())
      .filter((l: string) => l.length >= 4),
  ),
]
for (const t of blocks) {
  const hits = nodeLabels.filter((l) => t.includes(l))
  // Two parts can legitimately share a substring ("Flyback Diode" vs "Relay
  // Flyback Diode") — only distinct MAXIMAL matches indicate a concatenation.
  const maximal = hits.filter((l) => !hits.some((o) => o !== l && o.includes(l)))
  if (maximal.length >= 2) {
    console.log('  TWO-DESC:', JSON.stringify(t), '←', maximal)
    issues++
  }
}

console.log(`\nTEXT ISSUES: ${issues}`)
