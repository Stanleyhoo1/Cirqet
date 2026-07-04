// Dev utility: SSR SchematicSymbols with its built-in DEMO netlist (no prop).
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { writeFileSync } from 'node:fs'
import SchematicSymbols from '../src/pages/SchematicSymbols'

const markup = renderToStaticMarkup(React.createElement(SchematicSymbols, {}))
const html = `<!doctype html><html><head><meta charset="utf-8"></head>
<body style="margin:0;background:#0f172a">${markup}</body></html>`
const out = new URL('./symbols-demo.html', import.meta.url).pathname
writeFileSync(out, html)
console.log(`wrote ${out} (${html.length} bytes)`)
