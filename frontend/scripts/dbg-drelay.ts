import { readFileSync } from 'node:fs'
import { computeLayout } from '../src/pages/SchematicSymbols'
const netlist = JSON.parse(readFileSync('./scripts/repro-issues.json', 'utf8'))
const layout = computeLayout(netlist)
const d = layout.components.find((c) => c.node.id === 'D_RELAY_U4')!
console.log('D_RELAY_U4 comp:', d.cx, d.cy, d.w, d.h)
for (const l of layout.labels) {
  const near = Math.abs(l.x - d.cx) < 120 && Math.abs(l.y - d.cy) < 120
  if (near)
    console.log(
      `${l.key.padEnd(28)} text="${l.text}" x=${Math.round(l.x)} y=${Math.round(l.y)} bbox=[${Math.round(l.bx)},${Math.round(l.by)},${Math.round(l.bw)}x${Math.round(l.bh)}] w=${l.weight ?? '-'} fs=${l.fontSize}`,
    )
}
for (const ps of layout.powerSymbols) {
  if (Math.abs(ps.glyphX - d.cx) < 120 && Math.abs(ps.railY - d.cy) < 120)
    console.log(
      'powerSym',
      ps.type,
      ps.label,
      'glyph',
      ps.glyphX,
      ps.railY,
      'single',
      ps.single,
      'members',
      JSON.stringify(ps.members),
    )
}
