import { ReactNode, useEffect, useState } from 'react'
import { useReducedMotion } from './hooks'

/** "See it in action" — a vertical accordion of features on the left and a
 *  fixed-size stage on the right. All visuals stay mounted, stacked in the
 *  stage, and crossfade when the active item changes, so nothing pops or
 *  reflows. Auto-advances every 6s until the visitor clicks an item.
 *
 *  PLACEHOLDER: each mockup can be swapped for a real screenshot — drop
 *  images in frontend/public/images/landing/ (e.g. explore.png,
 *  builder.png, schematic.png, bom.png) and replace the `visual` JSX below
 *  with <img src="/images/landing/explore.png" alt="..." />. */

const AUTO_ROTATE_MS = 6000

type Item = {
  key: string
  title: string
  desc: string
  bullets: string[]
  visual: ReactNode
}

const SearchVisual = () => (
  <div className="showcase-mock" aria-hidden="true">
    <div className="showcase-mock-query">
      “quiet 5 V fan controller with PWM, under $4”
    </div>
    {[
      { name: 'EMC2101-R-ACZL-TR', meta: 'Microchip · I²C fan controller', supplier: 'Digi-Key', price: '$1.42' },
      { name: 'MAX31790ATI+', meta: '6-ch PWM fan controller', supplier: 'Mouser', price: '$3.85' },
      { name: 'DRV8313PWPR', meta: 'Triple ½-H driver, 2.5 A', supplier: 'LCSC', price: '$2.10' },
    ].map((r) => (
      <div key={r.name} className="showcase-mock-row">
        <div className="showcase-mock-row-main">
          <span className="showcase-mock-row-name">{r.name}</span>
          <span className="showcase-mock-row-meta">{r.meta}</span>
        </div>
        <span className="demo-part-supplier">{r.supplier}</span>
        <span className="demo-part-price">{r.price}</span>
      </div>
    ))}
    <div className="showcase-mock-foot">38 matches across 10 suppliers · ranked by fit</div>
  </div>
)

const BuilderVisual = () => (
  <div className="showcase-mock" aria-hidden="true">
    <div className="showcase-mock-query">Project: line-following robot, 2 motors, 6 V</div>
    {[
      { label: 'Microcontroller', value: 'RP2040 dev board', done: true },
      { label: 'Motor driver', value: 'DRV8833 dual H-bridge', done: true },
      { label: 'Line sensors', value: 'QTR-8RC reflectance array', done: true },
      { label: 'Power', value: 'Checking 6 V → 3.3 V rail…', done: false },
    ].map((m) => (
      <div key={m.label} className="showcase-mock-row">
        <span className={m.done ? 'showcase-mock-tick' : 'showcase-mock-tick showcase-mock-tick--pending'}>
          {m.done ? '✓' : '⋯'}
        </span>
        <div className="showcase-mock-row-main">
          <span className="showcase-mock-row-name">{m.label}</span>
          <span className="showcase-mock-row-meta">{m.value}</span>
        </div>
      </div>
    ))}
    <div className="showcase-mock-foot">CirqetAI resolves every block into real, in-stock parts</div>
  </div>
)

const SchematicVisual = () => (
  <div className="showcase-mock showcase-mock--diagram" aria-hidden="true">
    <svg viewBox="0 0 420 230" className="showcase-svg">
      {/* connection traces */}
      <path className="showcase-wire" d="M118 70 H 168" />
      <path className="showcase-wire" d="M118 160 H 145 V 88" />
      <path className="showcase-wire" d="M268 70 H 302" />
      <path className="showcase-wire" d="M268 84 H 285 V 160 H 302" />
      {/* POWER */}
      <g>
        <rect x="18" y="48" width="100" height="44" rx="8" className="showcase-block showcase-block--power" />
        <text x="68" y="74" className="showcase-block-label">POWER</text>
        <rect x="18" y="138" width="100" height="44" rx="8" className="showcase-block showcase-block--power" />
        <text x="68" y="164" className="showcase-block-label">BATTERY</text>
      </g>
      {/* MCU */}
      <g>
        <rect x="168" y="40" width="100" height="64" rx="8" className="showcase-block showcase-block--mcu" />
        <text x="218" y="76" className="showcase-block-label">MCU</text>
      </g>
      {/* SENSORS / ACTUATORS */}
      <g>
        <rect x="302" y="48" width="100" height="44" rx="8" className="showcase-block showcase-block--sensor" />
        <text x="352" y="74" className="showcase-block-label">SENSORS</text>
        <rect x="302" y="138" width="100" height="44" rx="8" className="showcase-block showcase-block--actuator" />
        <text x="352" y="164" className="showcase-block-label">MOTORS</text>
      </g>
    </svg>
    <div className="showcase-mock-foot">Auto-generated system diagram, zoned by function</div>
  </div>
)

const BomVisual = () => (
  <div className="showcase-mock" aria-hidden="true">
    <table className="showcase-table">
      <thead>
        <tr><th>Part</th><th>Supplier</th><th>Qty</th><th>Ext.</th></tr>
      </thead>
      <tbody>
        <tr><td>ESP32-S3-WROOM-1</td><td>Digi-Key</td><td>1</td><td>$3.20</td></tr>
        <tr><td>RFM95W-915S2</td><td>Adafruit</td><td>1</td><td>$19.95</td></tr>
        <tr><td>Soil Sensor v2.0</td><td>Seeed Studio</td><td>2</td><td>$10.80</td></tr>
        <tr><td>BQ24074RGTR</td><td>Mouser</td><td>1</td><td>$2.86</td></tr>
      </tbody>
    </table>
    <div className="demo-bom showcase-mock-bom">
      <span className="demo-bom-label">5 line items · <strong>$36.81</strong></span>
      <span className="demo-bom-btn">Export CSV ↓</span>
    </div>
  </div>
)

const ITEMS: Item[] = [
  {
    key: 'search',
    title: 'Search the way you think',
    desc: 'Describe the part in plain English. CirqetAI translates it into real specs and sweeps every supplier catalog at once.',
    bullets: ['Plain-language queries → exact matches', 'Ranked alternatives with trade-offs', 'One search, ten supplier catalogs'],
    visual: <SearchVisual />,
  },
  {
    key: 'builder',
    title: 'From idea to parts list',
    desc: 'Give it a project brief and the builder decomposes it into functional blocks, then fills each block with in-stock parts.',
    bullets: ['Whole-project BOM generation', 'Compatibility checked block by block', 'Swap any pick for an alternative'],
    visual: <BuilderVisual />,
  },
  {
    key: 'schematic',
    title: 'See the system, not just the list',
    desc: 'Every build gets an auto-generated system diagram — power, MCU, sensors, and actuators zoned and wired.',
    bullets: ['Auto-generated block diagrams', 'Color-coded functional zones', 'Schematic preview per project'],
    visual: <SchematicVisual />,
  },
  {
    key: 'bom',
    title: 'Ready for your purchasing flow',
    desc: 'Lock in your picks and export a clean CSV with part numbers, suppliers, quantities, and live pricing.',
    bullets: ['CSV for KiCad, Altium, or procurement', 'Live break pricing at export time', 'Supplier part numbers included'],
    visual: <BomVisual />,
  },
]

export default function ShowcaseTabs() {
  const reduced = useReducedMotion()
  const [active, setActive] = useState(0)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    if (paused || reduced) return
    const id = window.setInterval(() => setActive((a) => (a + 1) % ITEMS.length), AUTO_ROTATE_MS)
    return () => window.clearInterval(id)
  }, [paused, reduced])

  return (
    <div className="showcase-flow">
      <div className="showcase-list" role="tablist" aria-orientation="vertical" aria-label="Product features">
        {ITEMS.map((item, i) => {
          const isActive = i === active
          return (
            <div key={item.key} className={isActive ? 'showcase-item showcase-item--active' : 'showcase-item'}>
              {/* Re-keying the progress rail on each activation restarts its
                  fill animation in sync with the rotation timer. */}
              {isActive && !paused && !reduced && <span className="showcase-item-progress" key={`p${active}`} />}
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                className="showcase-item-head"
                onClick={() => {
                  setActive(i)
                  setPaused(true)
                }}
              >
                <span className="showcase-item-index">{String(i + 1).padStart(2, '0')}</span>
                <span className="showcase-item-title">{item.title}</span>
              </button>
              <div className="showcase-item-body">
                <div className="showcase-item-body-inner">
                  <p className="showcase-desc">{item.desc}</p>
                  <ul className="showcase-bullets">
                    {item.bullets.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {/* All slides stay mounted and stacked; the active one fades in. The
          stage has a fixed height so switching never reflows the page. */}
      <div className="showcase-stage">
        {ITEMS.map((item, i) => (
          <div
            key={item.key}
            role="tabpanel"
            aria-hidden={i !== active}
            className={i === active ? 'showcase-slide showcase-slide--active' : 'showcase-slide'}
          >
            {item.visual}
          </div>
        ))}
      </div>
    </div>
  )
}
