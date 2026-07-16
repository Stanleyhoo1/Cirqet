import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { readFileSync, writeFileSync } from 'node:fs'
import SchematicSymbols from '../src/pages/SchematicSymbols'
const f = process.argv[2]
const netlist = JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'))
const markup = renderToStaticMarkup(React.createElement(SchematicSymbols, { netlist }))
writeFileSync(
  new URL('./_preview.html', import.meta.url).pathname,
  `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#0f172a">${markup}</body></html>`,
)
console.log('ok')
