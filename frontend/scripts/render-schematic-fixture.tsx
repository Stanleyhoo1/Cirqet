// Dev utility: SSR SchematicViewer with a fixture netlist so the layout can be
// screenshotted/inspected without driving the full app. Run inside the frontend
// container:  npx vite-node scripts/render-schematic-fixture.tsx
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { readFileSync, writeFileSync } from 'node:fs'
import SchematicViewer from '../src/pages/SchematicViewer'

const netlist = JSON.parse(readFileSync(new URL('./fixture-netlist.json', import.meta.url), 'utf8'))
const markup = renderToStaticMarkup(React.createElement(SchematicViewer, { netlist }))
const html = `<!doctype html><html><head><meta charset="utf-8"></head>
<body style="margin:0;background:#0f172a">${markup}</body></html>`

const out = new URL('./schematic-fixture.html', import.meta.url).pathname
writeFileSync(out, html)
console.log(`wrote ${out} (${html.length} bytes)`)
