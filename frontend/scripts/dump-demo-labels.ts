import { readFileSync } from 'node:fs'
import { computeLayout } from '../src/pages/SchematicSymbols'
const netlist = JSON.parse(readFileSync(new URL('./demo-netlist.json', import.meta.url), 'utf8'))
const l = computeLayout(netlist)
console.log('── components ──')
for (const c of l.components)
  console.log(
    'COMP',
    c.node.id.padEnd(4),
    'cx',
    Math.round(c.cx),
    'cy',
    Math.round(c.cy),
    'w',
    c.w,
    'h',
    c.h,
  )
console.log('── inline passives ──')
for (const ip of l.inlinePassives)
  console.log(
    'PASS',
    ip.node.id.padEnd(4),
    'cx',
    Math.round(ip.cx),
    'cy',
    Math.round(ip.cy),
    ip.vertical ? 'V' : 'H',
  )
console.log('── visible labels (final positions) ──')
for (const lb of l.labels) {
  if (lb.fontSize === 0) continue
  console.log(
    'LBL',
    lb.key.padEnd(16),
    'x',
    Math.round(lb.x),
    'y',
    Math.round(lb.y),
    'bbox',
    `[${Math.round(lb.bx)},${Math.round(lb.by)} ${Math.round(lb.bw)}x${Math.round(lb.bh)}]`,
    JSON.stringify(lb.text),
  )
}
