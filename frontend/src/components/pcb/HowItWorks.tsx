import { ReactNode, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import Section from './Section'
import './how-it-works.css'

/* All data is mocked locally — this is a scripted demo, no API calls. */

const PROMPT =
  'Solar-powered ESP32 weather station for my backyard: temp, humidity and pressure logging, Wi-Fi upload every 10 minutes, runs off a small LiPo year-round outdoors.'

const SUPPLIER_NODES = [
  { name: 'DigiKey', matches: '1,412' },
  { name: 'Mouser', matches: '986' },
  { name: 'Farnell', matches: '512' },
  { name: 'LCSC', matches: '2,034' },
  { name: 'TME', matches: '371' },
  { name: 'Adafruit', matches: '89' },
]

/* Node positions (% of the radar canvas) — an ellipse around the hub. */
const NODE_POS = [
  { x: 90, y: 50 },
  { x: 71, y: 86 },
  { x: 29, y: 86 },
  { x: 10, y: 50 },
  { x: 29, y: 14 },
  { x: 71, y: 14 },
]

const BOM = [
  { mpn: 'ESP32-WROOM-32E', name: 'Wi-Fi + BLE module', qty: 1, price: 3.8 },
  { mpn: 'BME280', name: 'Temp / humidity / pressure sensor', qty: 1, price: 2.54 },
  { mpn: 'CN3065', name: 'Solar LiPo charge controller', qty: 1, price: 0.62 },
  { mpn: 'MCP1700-3302E', name: '3.3 V LDO regulator', qty: 1, price: 0.38 },
  { mpn: 'SLMD121H04L', name: '6 V 2 W solar panel', qty: 1, price: 4.95 },
  { mpn: 'GRM188R71C104KA01', name: '0.1 µF decoupling cap, 0603', qty: 4, price: 0.04 },
]

const BOM_TOTAL = BOM.reduce((sum, r) => sum + r.qty * r.price, 0) // $12.45

/* The iteration stage swaps BME280 ($2.54) → AHT20 ($1.19). */
const SWAP_SAVING = 1.35
const REVISED_TOTAL = BOM_TOTAL - SWAP_SAVING // $11.10

const CARTS = [
  { supplier: 'DigiKey', parts: 3, amount: 5.77 },
  { supplier: 'Mouser', parts: 2, amount: 4.95 },
  { supplier: 'LCSC', parts: 1, amount: 0.38 },
]

const STEPS = [
  {
    title: 'Describe what you need',
    desc: 'Plain English: a project brief, a spec, or a rough idea. No part numbers required.',
  },
  {
    title: 'The agent sweeps the suppliers',
    desc: 'CirqetAI fans out across distributor catalogs in parallel, pulling live stock and pricing for every candidate part.',
  },
  {
    title: 'An optimized BOM assembles itself',
    desc: 'The best part for each slot is picked from the search results, balancing price, stock, and compatibility with the rest of the build.',
  },
  {
    title: 'Refine it in conversation',
    desc: 'Ask for cheaper, lower-power, or in-stock-only, and the agent swaps parts and re-prices the whole build instantly.',
  },
  {
    title: 'Get the schematic',
    desc: 'A wiring-ready schematic and netlist are generated from your final parts list, with power rails, buses, and pinouts resolved.',
  },
  {
    title: 'Check out in one step',
    desc: 'Parts are grouped into per-supplier carts, priced and stock-checked. One click and everything is on its way.',
  },
]

const TYPE_SPEED_MS = 16
const CHIP_INTERVAL_MS = 220

/* Scroll distance per step while the section is pinned. */
const STEP_SCROLL_VH = 175

/* ---- Stage 1: describe --------------------------------------------------- */

function DescribeStage({ typed, done }: { typed: string; done: boolean }) {
  return (
    <div className="hiw-input">
      <span className="hiw-input-prompt" aria-hidden="true">
        ›
      </span>
      <span className="hiw-input-text">
        {typed}
        <span className={`hiw-caret${done ? ' hiw-caret--idle' : ''}`} aria-hidden="true" />
      </span>
    </div>
  )
}

/* ---- Stage 2: supplier fan-out (radar) ------------------------------------ */

function SearchStage({ lit, animate }: { lit: number; animate: boolean }) {
  return (
    <div className="hiw-radar">
      <svg
        className="hiw-radar-lines"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {NODE_POS.map((p, i) => (
          <motion.line
            key={i}
            className={`hiw-radar-line${i < lit ? ' hiw-radar-line--lit' : ''}`}
            x1="50"
            y1="50"
            x2={p.x}
            y2={p.y}
            vectorEffect="non-scaling-stroke"
            initial={animate ? { pathLength: 0 } : false}
            animate={{ pathLength: 1 }}
            transition={{
              duration: 0.3,
              delay: 0.05 + i * (CHIP_INTERVAL_MS / 1000),
              ease: 'easeOut',
            }}
          />
        ))}
      </svg>

      {SUPPLIER_NODES.map((s, i) => (
        <div
          key={s.name}
          className={`hiw-node${i < lit ? ' hiw-node--lit' : ''}`}
          style={{ left: `${NODE_POS[i].x}%`, top: `${NODE_POS[i].y}%` }}
        >
          <span className="hiw-node-name">{s.name}</span>
          <span className="hiw-node-count">{s.matches} matches</span>
        </div>
      ))}

      <div className="hiw-hub">
        <span className="hiw-hub-ring" aria-hidden="true" />
        <span className="hiw-hub-ring hiw-hub-ring--late" aria-hidden="true" />
        <div className="hiw-agent">cirqet agent</div>
      </div>
    </div>
  )
}

/* ---- Stage 3: BOM result -------------------------------------------------- */

function ResultStage({ animate }: { animate: boolean }) {
  return (
    <div className="hiw-bom">
      <ul className="hiw-bom-list">
        {BOM.map((r, i) => (
          <motion.li
            key={r.mpn}
            className="hiw-bom-row"
            initial={animate ? { opacity: 0, y: 10 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.26, delay: 0.05 + i * 0.08, ease: 'easeOut' }}
          >
            <span className="hiw-bom-mpn">{r.mpn}</span>
            <span className="hiw-bom-name">{r.name}</span>
            <span className="hiw-bom-qty">×{r.qty}</span>
            <span className="hiw-bom-price">${r.price.toFixed(2)}</span>
          </motion.li>
        ))}
      </ul>
      <motion.div
        className="hiw-bom-total"
        initial={animate ? { opacity: 0 } : false}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.3, delay: 0.05 + BOM.length * 0.08 + 0.12 }}
      >
        <span>BOM total</span>
        <span className="hiw-bom-total-value">${BOM_TOTAL.toFixed(2)}</span>
      </motion.div>
    </div>
  )
}

/* ---- Stage 4: iterate in chat ---------------------------------------------- */

function IterateStage({ animate }: { animate: boolean }) {
  return (
    <div className="hiw-chat">
      <motion.div
        className="hiw-msg hiw-msg--user"
        initial={animate ? { opacity: 0, y: 10 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.26, delay: 0.05 }}
      >
        Can you bring the total under $12?
      </motion.div>
      <motion.div
        className="hiw-msg hiw-msg--agent"
        initial={animate ? { opacity: 0, y: 10 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.26, delay: 0.5 }}
      >
        Swapped the sensor for an AHT20. It's still outdoor-rated, and everything stays in stock.
      </motion.div>
      <motion.div
        className="hiw-swap"
        initial={animate ? { opacity: 0, y: 10 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.26, delay: 0.95 }}
      >
        <span className="hiw-swap-old">BME280 · $2.54</span>
        <span className="hiw-swap-arrow" aria-hidden="true">
          →
        </span>
        <span className="hiw-swap-new">AHT20 · $1.19</span>
        <span className="hiw-swap-delta">−${SWAP_SAVING.toFixed(2)}</span>
      </motion.div>
      <motion.div
        className="hiw-bom-total hiw-chat-total"
        initial={animate ? { opacity: 0 } : false}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.3, delay: 1.3 }}
      >
        <span>Revised total</span>
        <span className="hiw-bom-total-value">${REVISED_TOTAL.toFixed(2)}</span>
      </motion.div>
    </div>
  )
}

/* ---- Stage 5: schematic ------------------------------------------------------ */

function SchematicStage({ animate }: { animate: boolean }) {
  const node = (delay: number) => ({
    initial: animate ? { opacity: 0 } : false,
    animate: { opacity: 1 },
    transition: { duration: 0.35, delay },
  })
  const trace = (delay: number) => ({
    initial: animate ? { pathLength: 0, opacity: 0 } : false,
    animate: { pathLength: 1, opacity: 1 },
    transition: { duration: 0.35, delay, ease: 'easeInOut' as const },
  })
  /* Each node: part number on top, plain-English role underneath. */
  const parts = [
    { x: 40, y: 24, w: 130, h: 58, name: 'SOLAR 6V', role: 'solar panel', delay: 0.05 },
    { x: 40, y: 126, w: 130, h: 58, name: 'CN3065', role: 'charges battery', delay: 0.13 },
    { x: 40, y: 228, w: 130, h: 58, name: 'LIPO 1S', role: 'stores energy', delay: 0.21 },
    { x: 270, y: 126, w: 130, h: 58, name: 'MCP1700', role: 'steady 3.3 V', delay: 0.29 },
    { x: 480, y: 100, w: 150, h: 110, name: 'ESP32', role: 'brain + Wi-Fi', delay: 0.37 },
    { x: 650, y: 40, w: 100, h: 58, name: 'AHT20', role: 'temp + humidity', delay: 0.45 },
    { x: 650, y: 240, w: 100, h: 58, name: '100n ×4', role: 'smooths power', delay: 0.53 },
  ]
  return (
    <svg className="hiw-schematic" viewBox="0 0 760 340">
      {/* nodes — power chain down the left, MCU center, peripherals right */}
      {parts.map((p) => (
        <motion.g key={p.name} {...node(p.delay)}>
          <rect className="hiw-sch-box" x={p.x} y={p.y} width={p.w} height={p.h} rx="6" />
          <text className="hiw-sch-label" x={p.x + p.w / 2} y={p.y + p.h / 2 - 3}>
            {p.name}
          </text>
          <text className="hiw-sch-sub" x={p.x + p.w / 2} y={p.y + p.h / 2 + 14}>
            {p.role}
          </text>
        </motion.g>
      ))}

      {/* copper traces — power chain, I2C branch, decoupling */}
      <motion.path className="hiw-sch-trace" d="M105 82 V126" {...trace(0.4)} />
      <motion.path className="hiw-sch-trace" d="M105 184 V228" {...trace(0.5)} />
      <motion.path className="hiw-sch-trace" d="M170 155 H270" {...trace(0.6)} />
      <motion.path className="hiw-sch-trace" d="M400 155 H480" {...trace(0.7)} />
      <motion.path className="hiw-sch-trace" d="M580 100 V69 H650" {...trace(0.8)} />
      <motion.path className="hiw-sch-trace" d="M630 190 H642 V269 H650" {...trace(0.9)} />

      {/* ground bus along the bottom with stubs from each stage */}
      <motion.path className="hiw-sch-trace" d="M80 315 H720" {...trace(1.0)} />
      <motion.path className="hiw-sch-trace" d="M105 286 V315" {...trace(1.1)} />
      <motion.path className="hiw-sch-trace" d="M335 184 V315" {...trace(1.15)} />
      <motion.path className="hiw-sch-trace" d="M555 210 V315" {...trace(1.2)} />
      <motion.path className="hiw-sch-trace" d="M700 298 V315" {...trace(1.25)} />

      {/* junction dots + net labels — side labels anchor AWAY from their
          wires so nothing overlaps a trace or a box */}
      <motion.g {...node(1.35)}>
        <circle className="hiw-sch-dot" cx="105" cy="315" r="3" />
        <circle className="hiw-sch-dot" cx="335" cy="315" r="3" />
        <circle className="hiw-sch-dot" cx="555" cy="315" r="3" />
        <circle className="hiw-sch-dot" cx="700" cy="315" r="3" />
        <text className="hiw-sch-net hiw-sch-net--right" x="117" y="109">
          power in
        </text>
        <text className="hiw-sch-net hiw-sch-net--right" x="117" y="211">
          battery +
        </text>
        <text className="hiw-sch-net" x="220" y="146">
          raw volts
        </text>
        <text className="hiw-sch-net" x="440" y="146">
          3.3 V
        </text>
        <text className="hiw-sch-net" x="612" y="59">
          data (I2C)
        </text>
        <text className="hiw-sch-net hiw-sch-net--left" x="632" y="235">
          3.3 V
        </text>
        <text className="hiw-sch-net" x="400" y="334">
          shared ground (GND)
        </text>
      </motion.g>
    </svg>
  )
}

/* ---- Stage 6: checkout ------------------------------------------------------- */

function CheckoutStage({ animate }: { animate: boolean }) {
  return (
    <div className="hiw-checkout">
      <ul className="hiw-cart-list">
        {CARTS.map((c, i) => (
          <motion.li
            key={c.supplier}
            className="hiw-cart-row"
            initial={animate ? { opacity: 0, y: 10 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.26, delay: 0.05 + i * 0.1, ease: 'easeOut' }}
          >
            <span className="hiw-cart-supplier">{c.supplier}</span>
            <span className="hiw-cart-parts">
              {c.parts} {c.parts === 1 ? 'part' : 'parts'}
            </span>
            <span className="hiw-cart-amount">${c.amount.toFixed(2)}</span>
          </motion.li>
        ))}
      </ul>
      <motion.div
        className="hiw-bom-total"
        initial={animate ? { opacity: 0 } : false}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.3, delay: 0.05 + CARTS.length * 0.1 + 0.1 }}
      >
        <span>Order total</span>
        <span className="hiw-bom-total-value">${REVISED_TOTAL.toFixed(2)}</span>
      </motion.div>
      <motion.span
        className="pcb-btn pcb-btn--primary hiw-checkout-btn"
        initial={animate ? { opacity: 0, y: 8 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, delay: 0.05 + CARTS.length * 0.1 + 0.4 }}
      >
        Checkout →
      </motion.span>
    </div>
  )
}

/* ---- Section ------------------------------------------------------------- */

export default function HowItWorks() {
  const reduced = useReducedMotion() ?? false
  const [active, setActive] = useState(0)
  const [inView, setInView] = useState(false)
  const [typedCount, setTypedCount] = useState(0)
  const [lit, setLit] = useState(0)
  const rootRef = useRef<HTMLDivElement | null>(null)

  // The section pins while the user scrolls through the tall wrapper;
  // scroll progress through the wrapper picks the active step.
  useEffect(() => {
    if (reduced) return
    let raf = 0
    const update = () => {
      raf = 0
      const el = rootRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const vh = window.innerHeight
      setInView(rect.bottom > 0 && rect.top < vh)
      const travel = rect.height - vh
      if (travel <= 0) return
      const progress = Math.min(1, Math.max(0, -rect.top / travel))
      setActive(Math.min(STEPS.length - 1, Math.floor(progress * STEPS.length)))
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [reduced])

  // Clicking an accordion header scrolls to that step's slice of the wrapper.
  const jumpTo = (i: number) => {
    const el = rootRef.current
    if (!el) return
    const travel = el.offsetHeight - window.innerHeight
    const top =
      el.getBoundingClientRect().top + window.scrollY + (travel * (i + 0.5)) / STEPS.length
    window.scrollTo({ top, behavior: 'smooth' })
  }

  // Stage 1 — typewriter. Restarts when the stage becomes active again.
  useEffect(() => {
    if (reduced || !inView || active !== 0) return
    setTypedCount(0)
    const id = setInterval(() => {
      setTypedCount((c) => {
        if (c >= PROMPT.length) {
          clearInterval(id)
          return c
        }
        return c + 1
      })
    }, TYPE_SPEED_MS)
    return () => clearInterval(id)
  }, [reduced, inView, active])

  // Stage 2 — light supplier nodes one by one, as if being queried.
  useEffect(() => {
    if (reduced || active !== 1) {
      setLit(0)
      return
    }
    const id = setInterval(() => {
      setLit((c) => {
        if (c >= SUPPLIER_NODES.length) {
          clearInterval(id)
          return c
        }
        return c + 1
      })
    }, CHIP_INTERVAL_MS)
    return () => clearInterval(id)
  }, [reduced, active])

  const typed = PROMPT.slice(0, typedCount)

  const stageViews: ReactNode[] = [
    <DescribeStage typed={typed} done={typedCount >= PROMPT.length} />,
    <SearchStage lit={lit} animate />,
    <ResultStage animate />,
    <IterateStage animate />,
    <SchematicStage animate />,
    <CheckoutStage animate />,
  ]

  const staticViews: ReactNode[] = [
    <DescribeStage typed={PROMPT} done />,
    <SearchStage lit={SUPPLIER_NODES.length} animate={false} />,
    <ResultStage animate={false} />,
    <IterateStage animate={false} />,
    <SchematicStage animate={false} />,
    <CheckoutStage animate={false} />,
  ]

  const sectionHeader = {
    id: 'how-it-works',
    label: 'How it works',
    title: 'From one sentence to a sourced, wired, ordered build.',
    body: 'Watch the agent take a project description through sourcing, optimization, refinement, schematic generation, and checkout.',
  }

  /* Reduced motion: a simple stacked static version — every stage rendered
   * in its final state, no scroll pinning, no timers, no transitions. */
  if (reduced) {
    return (
      <Section {...sectionHeader}>
        <div className="hiw-static">
          {STEPS.map((s, i) => (
            <div key={s.title} className="hiw-static-step">
              <div className="hiw-step">
                <span className="hiw-step-num">{String(i + 1).padStart(2, '0')}</span>
                <h3 className="hiw-step-title">{s.title}</h3>
                <p className="hiw-step-desc">{s.desc}</p>
              </div>
              <div className="hiw-visual" aria-hidden="true">
                {staticViews[i]}
              </div>
            </div>
          ))}
        </div>
      </Section>
    )
  }

  return (
    /* Custom section (not <Section>): the header lives INSIDE the pinned
       frame so label, title, accordion, and demo hold together as one
       composed screen for the whole scroll — and the frame breaks out of
       the 1140px shell to use the full viewport width. */
    <section id="how-it-works" className="pcb-section hiw-section">
      {/* Tall scroll wrapper: the inner block pins for its whole height. */}
      <div
        className="hiw-scroll"
        ref={rootRef}
        style={{ height: `calc(100vh + ${STEPS.length * STEP_SCROLL_VH}vh)` }}
      >
        <div className="hiw-pin">
          <div className="hiw-frame">
            <header className="hiw-header">
              <p className="pcb-label">{sectionHeader.label}</p>
              <h2 className="pcb-section-title">{sectionHeader.title}</h2>
            </header>

            <div className="hiw-pin-grid">
              <div className="hiw-visual" aria-hidden="true">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={active}
                    className="hiw-stage"
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10, transition: { duration: 0.12 } }}
                    transition={{ duration: 0.2, ease: 'easeOut' }}
                  >
                    {stageViews[active]}
                  </motion.div>
                </AnimatePresence>
              </div>

              <ul className="hiw-acc">
                {STEPS.map((s, i) => {
                  const open = active === i
                  return (
                    <li
                      key={s.title}
                      className={`hiw-acc-item${open ? ' hiw-acc-item--open' : ''}`}
                    >
                      <button
                        type="button"
                        className="hiw-acc-head"
                        aria-expanded={open}
                        aria-controls={`hiw-acc-body-${i}`}
                        onClick={() => jumpTo(i)}
                      >
                        <span className="hiw-acc-num">{String(i + 1).padStart(2, '0')}</span>
                        <span className="hiw-acc-title">{s.title}</span>
                      </button>
                      <div id={`hiw-acc-body-${i}`} className="hiw-acc-body">
                        <div className="hiw-acc-body-clip">
                          <span className="hiw-acc-desc">{s.desc}</span>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
