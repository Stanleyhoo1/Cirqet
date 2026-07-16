import { readFileSync } from 'node:fs'
import { computeLayout } from '../src/pages/SchematicSymbols'
const netlist = JSON.parse(readFileSync('./scripts/live2.json', 'utf8'))
const layout = computeLayout(netlist)
const u2 = layout.components.find((c) => c.node.id === 'U2')!
console.log('U2 placed at', u2.cx, u2.cy, 'w', u2.w, 'h', u2.h, 'kind', u2.kind)
for (const [k, v] of layout.pinPos)
  if (k.startsWith('U2.') || k === 'U1.A0') console.log(' pinPos', k, JSON.stringify(v))
for (const w of layout.wires)
  if (w.net.id === 'net_moisture_signal') console.log('moisture segs', JSON.stringify(w.segments))
