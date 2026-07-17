import { readFileSync } from 'node:fs'
import { computeLayout } from '../src/pages/SchematicSymbols'
const netlist = JSON.parse(readFileSync(new URL('./fixture-netlist.json', import.meta.url), 'utf8'))
const l = computeLayout(netlist)
for (const c of l.components)
  console.log('COMP', c.node.id, 'cx', c.cx, 'cy', c.cy, 'w', c.w, 'h', c.h)
for (const ip of l.inlinePassives)
  console.log('PASS', ip.node.id, 'cx', ip.cx, 'cy', ip.cy, ip.vertical ? 'V' : 'H')
