// Dev utility: SSR SchematicSymbols with the fixture netlist for layout inspection.
// Run inside the frontend container:  npx vite-node scripts/render-symbols-fixture.tsx
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { readFileSync, writeFileSync } from 'node:fs'
import SchematicSymbols from '../src/pages/SchematicSymbols'

const netlist = JSON.parse(readFileSync(new URL('./fixture-netlist.json', import.meta.url), 'utf8'))
const markup = renderToStaticMarkup(React.createElement(SchematicSymbols, { netlist }))
const html = `<!doctype html><html><head><meta charset="utf-8"></head>
<body style="margin:0;background:#0f172a">${markup}</body></html>`

const out = new URL('./symbols-fixture.html', import.meta.url).pathname
writeFileSync(out, html)
console.log(`wrote ${out} (${html.length} bytes)`)
