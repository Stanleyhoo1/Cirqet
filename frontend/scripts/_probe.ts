// Throwaway debug probe for fuzz-fail repros.
// Usage: npx vite-node scripts/_probe.ts <netlist.json> [netId] [compIds...]
import { readFileSync } from 'node:fs'
import { computeLayout } from '../src/pages/SchematicSymbols'
const nl = JSON.parse(readFileSync(new URL(process.argv[2], import.meta.url), 'utf8'))
const layout = computeLayout(nl)
const netid = process.argv[3]
if (netid) {
  const net = nl.nets.find((n: any) => n.id === netid)
  console.log('net:', JSON.stringify(net))
  for (const c of net?.connections ?? []) {
    const p = layout.pinPos.get(c)
    console.log('pin', c, p ? `${Math.round(p.x)},${Math.round(p.y)}` : 'NONE')
  }
  const w = layout.wires.find((w) => w.net.id === netid)
  if (w) for (const s of w.segments) console.log('seg', s.x1, s.y1, '->', s.x2, s.y2)
}
for (const c of layout.components)
  console.log('comp', c.node.id, c.kind, Math.round(c.cx), Math.round(c.cy), c.w, c.h)
for (const ip of layout.inlinePassives)
  console.log(
    'pass',
    ip.node.id,
    Math.round(ip.cx),
    Math.round(ip.cy),
    'v=',
    ip.vertical,
    (ip.node.label || '').slice(0, 26),
  )
for (const key of process.argv.slice(4)) {
  const l = layout.labels.find((l) => l.key === key)
  if (l)
    console.log(
      'label',
      key,
      Math.round(l.x),
      Math.round(l.y),
      `bbox[${Math.round(l.bx)},${Math.round(l.by)},${Math.round(l.bw)}x${l.bh}]`,
      l.anchor,
      JSON.stringify(l.text),
    )
}
