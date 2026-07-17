// Dev utility: SSR-render SchematicSymbols and confirm power flags are labelled.
// Confirms items 5/6: every VCC/power rail symbol shows a name, and a single
// ground net stays unlabelled (standard EDA).
//   npx vite-node scripts/audit-power-labels.ts [netlist.json]
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { readFileSync } from 'node:fs'
import SchematicSymbols from '../src/pages/SchematicSymbols'

const file = process.argv[2] ?? './round2-netlist.json'
const netlist = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
const html = renderToStaticMarkup(React.createElement(SchematicSymbols, { netlist }))

const visibleText = (inner: string) =>
  inner
    .replace(/<title>[\s\S]*?<\/title>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()

const texts = [...html.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)]
  .map((m) => visibleText(m[1]))
  .filter(Boolean)

// Power rail labels we expect to see for this netlist.
const powerNets = netlist.nets.filter((n: any) => {
  const t = (n.type || '').toLowerCase()
  return t === 'power'
})
console.log('── power rail labels rendered as visible text ──')
for (const n of powerNets) {
  const lbl = (n.label || n.id || '').replace(/\s*\([^)]*\)/g, '').trim()
  const seen = texts.some((t) => t === lbl || t.startsWith(lbl))
  console.log(`  ${seen ? 'OK ' : 'MISSING'}  ${lbl}`)
}

const groundNets = netlist.nets.filter((n: any) => {
  const t = (n.type || '').toLowerCase()
  return t === 'ground' || t === 'gnd'
}).length
console.log(
  `\nground nets: ${groundNets} -> ground labels ${groundNets > 1 ? 'shown' : 'suppressed'}`,
)
console.log('GND text present:', texts.includes('GND'))
