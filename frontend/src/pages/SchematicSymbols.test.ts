import { describe, it, expect } from 'vitest'
import {
  displayName,
  pinName,
  pinDisplayMap,
  isElectrical,
  isProgrammingInterface,
  computeLayout,
} from './SchematicSymbols'
import type { SchematicNode, SchematicResult } from '../lib/schematic'

import demo from '../../scripts/demo-netlist.json'
import fixture from '../../scripts/fixture-netlist.json'
import stress from '../../scripts/stress-netlist.json'

const node = (over: Partial<SchematicNode>): SchematicNode => ({
  id: 'U1',
  label: 'ATmega328P',
  type: 'mcu',
  pins: [],
  ...over,
})

describe('displayName', () => {
  it('passes short names through', () => {
    expect(displayName('LED1', 18)).toBe('LED1')
  })

  it('strips parenthetical detail', () => {
    expect(displayName('ATmega328P (U1)', 40)).toBe('ATmega328P')
  })

  it('truncates with an ellipsis past max', () => {
    const out = displayName('SuperLongComponentNameHere', 10)
    expect(out.length).toBeLessThanOrEqual(10)
    expect(out.endsWith('…')).toBe(true)
  })
})

describe('pinName', () => {
  it('collapses slash/space alternates to the first token', () => {
    expect(pinName('PB3(MOSI)', 18)).toBe('PB3')
    expect(pinName('GATE/IN logic+', 18)).toBe('GATE')
  })
})

describe('pinDisplayMap', () => {
  it('disambiguates duplicate pin names', () => {
    const n = node({
      pins: [
        { id: 'GND1', label: 'GND' },
        { id: 'GND2', label: 'GND' },
      ],
    })
    const map = pinDisplayMap(n)
    const labels = [...map.values()]
    expect(new Set(labels).size).toBe(2) // rendered text is unique per pin
  })
})

describe('isElectrical', () => {
  it('keeps known electrical types', () => {
    expect(isElectrical(node({ type: 'resistor', id: 'R1' }))).toBe(true)
    expect(isElectrical(node({ type: 'mcu' }))).toBe(true)
  })

  it('drops mechanical / structural items', () => {
    expect(isElectrical(node({ type: 'enclosure', id: 'E1', label: 'Case' }))).toBe(false)
    expect(isElectrical(node({ type: 'bracket', id: 'B1', label: 'Mounting bracket' }))).toBe(false)
  })

  it('keeps unknown type with a standard refdes prefix', () => {
    expect(isElectrical(node({ type: 'unknown', id: 'C7', label: '' }))).toBe(true)
  })

  it('mechanical keyword overrides an ambiguous designator', () => {
    // "tubing" typed node called T1 must NOT be treated as a transformer.
    expect(isElectrical(node({ type: 'tubing', id: 'T1', label: 'silicone tube' }))).toBe(false)
  })
})

describe('isProgrammingInterface', () => {
  it('detects ICSP/JTAG/SWD headers', () => {
    expect(isProgrammingInterface(node({ type: 'header', label: 'ICSP Header' }))).toBe(true)
    expect(isProgrammingInterface(node({ type: 'jtag', label: 'Debug' }))).toBe(true)
  })

  it('is false for a plain connector', () => {
    expect(isProgrammingInterface(node({ type: 'connector', label: 'Power In' }))).toBe(false)
  })
})

describe('computeLayout invariants', () => {
  const cases: [string, SchematicResult][] = [
    ['demo', demo as unknown as SchematicResult],
    ['fixture', fixture as unknown as SchematicResult],
    ['stress', stress as unknown as SchematicResult],
  ]

  it.each(cases)('%s: produces finite bounds wider than tall (Rule 9)', (_name, netlist) => {
    const layout = computeLayout(netlist)
    const { minX, minY, maxX, maxY } = layout.bounds
    for (const v of [minX, minY, maxX, maxY]) expect(Number.isFinite(v)).toBe(true)
    const bw = maxX - minX
    const bh = maxY - minY
    expect(bw).toBeGreaterThan(0)
    expect(bh).toBeGreaterThan(0)
    expect(bw / bh).toBeGreaterThan(1)
  })

  it.each(cases)('%s: every placed component has finite coordinates', (_name, netlist) => {
    const layout = computeLayout(netlist)
    for (const c of layout.components) {
      expect(Number.isFinite(c.cx)).toBe(true)
      expect(Number.isFinite(c.cy)).toBe(true)
      expect(c.w).toBeGreaterThan(0)
      expect(c.h).toBeGreaterThan(0)
    }
  })

  it.each(cases)('%s: drops mechanical nodes from the render set', (_name, netlist) => {
    const layout = computeLayout(netlist)
    const placedIds = new Set([
      ...layout.components.map((c) => c.node.id),
      ...layout.inlinePassives.map((p) => p.node.id),
    ])
    for (const n of netlist.nodes) {
      if (!isElectrical(n)) expect(placedIds.has(n.id)).toBe(false)
    }
  })
})
