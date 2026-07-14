import { useEffect, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import './hero-app-frame.css'

// Hero visual — a composed product-UI mock (all data hardcoded, no API).
// Shows the END STATE of the same weather-station project the How It Works
// section builds step by step, so the page tells one coherent story: the
// hero answers "what does the product look like", the scroll demo answers
// "how does it get there". Swap this component for the real demo video
// when it's ready — the container and glow stay as they are.
//
// Ambient motion only (nothing narrative, so it doesn't compete with the
// How It Works demo): stock counts tick with a soft flash — backing the
// "live pricing" badge — and the chat input types rotating suggestions.
// Everything freezes under prefers-reduced-motion.

const BOM = [
  { mpn: 'ESP32-WROOM-32E', name: 'Wi-Fi + BLE module', src: 'DigiKey', price: '$3.80' },
  { mpn: 'AHT20', name: 'Temp + humidity sensor', src: 'LCSC', price: '$1.19', tag: 'swapped' },
  { mpn: 'CN3065', name: 'Solar LiPo charge controller', src: 'LCSC', price: '$0.62' },
  { mpn: 'MCP1700-3302E', name: '3.3 V LDO regulator', src: 'Mouser', price: '$0.38' },
  { mpn: 'SLMD121H04L', name: '6 V 2 W solar panel', src: 'Mouser', price: '$4.95' },
  { mpn: 'GRM188R71C104KA01', name: '0.1 µF decoupling cap ×4', src: 'DigiKey', price: '$0.16' },
]

/* Per-row stock readings the live tick cycles through. */
const STOCKS = [
  ['12,480', '12,462', '12,471'],
  ['38,112', '38,090', '38,124'],
  ['9,204', '9,198', '9,210'],
  ['51,330', '51,317', '51,342'],
  ['1,842', '1,838', '1,845'],
  ['86,400', '86,352', '86,410'],
]

/* Row update order — jumps around so it doesn't read as a sweep. */
const TICK_ORDER = [4, 0, 3, 1, 5, 2]
const TICK_MS = 2600

const HINTS = [
  'Can you get the total under $10?',
  'Swap the panel for a waterproof one',
  'Show me lower-power alternatives',
]

export default function HeroAppFrame() {
  const reduced = useReducedMotion() ?? false
  const [stockIdx, setStockIdx] = useState<number[]>(() => BOM.map(() => 0))
  const [flash, setFlash] = useState(-1)
  const [hint, setHint] = useState(HINTS[0])

  // Live-pricing tick: bump one row's stock reading and flash it.
  useEffect(() => {
    if (reduced) return
    let n = 0
    const id = setInterval(() => {
      const row = TICK_ORDER[n % TICK_ORDER.length]
      n++
      setStockIdx((s) => s.map((v, i) => (i === row ? (v + 1) % STOCKS[i].length : v)))
      setFlash(row)
      window.setTimeout(() => setFlash((f) => (f === row ? -1 : f)), 900)
    }, TICK_MS)
    return () => clearInterval(id)
  }, [reduced])

  // Chat input: type a suggestion, hold, delete, rotate to the next.
  useEffect(() => {
    if (reduced) return
    let phrase = 0
    let len = 0
    let deleting = false
    let t: number
    const step = () => {
      const full = HINTS[phrase]
      if (!deleting) {
        len++
        setHint(full.slice(0, len))
        if (len === full.length) {
          deleting = true
          t = window.setTimeout(step, 2400)
        } else {
          t = window.setTimeout(step, 40 + Math.random() * 45)
        }
      } else {
        len--
        setHint(full.slice(0, len))
        if (len === 0) {
          deleting = false
          phrase = (phrase + 1) % HINTS.length
          t = window.setTimeout(step, 600)
        } else {
          t = window.setTimeout(step, 16)
        }
      }
    }
    setHint('')
    t = window.setTimeout(step, 900)
    return () => clearTimeout(t)
  }, [reduced])

  return (
    <div className="haf" aria-hidden="true">
      {/* window chrome */}
      <div className="haf-chrome">
        <span className="haf-dots">
          <i />
          <i />
          <i />
        </span>
        <span className="haf-url">cirqet.ai/app/builder</span>
        <span className="haf-live">live pricing</span>
      </div>

      <div className="haf-body">
        {/* chat panel */}
        <div className="haf-chat">
          <div className="haf-chat-head">cirqet agent</div>
          <div className="haf-msgs">
            <p className="haf-msg haf-msg--user">
              Solar-powered ESP32 weather station: temp, humidity and pressure
              logging, runs off a LiPo outdoors.
            </p>
            <p className="haf-msg haf-msg--agent">
              Sourced all 6 parts across 3 distributors, everything in stock.
              Swapped in the AHT20 to bring the build to <strong>$11.10</strong>.
            </p>
          </div>
          <div className="haf-input">
            <span className="haf-input-hint">{hint}</span>
            <i className="haf-caret" />
          </div>
        </div>

        {/* main panel */}
        <div className="haf-main">
          <div className="haf-tabs">
            <span className="haf-tab haf-tab--active">BOM</span>
            <span className="haf-tab">Schematic</span>
            <span className="haf-tab">Carts</span>
            <span className="haf-check">✓ compatibility checked</span>
          </div>

          <ul className="haf-rows">
            {BOM.map((r, i) => (
              <li key={r.mpn} className={`haf-row${flash === i ? ' haf-row--tick' : ''}`}>
                <span className="haf-mpn">{r.mpn}</span>
                <span className="haf-name">
                  {r.name}
                  {r.tag && <em className="haf-name-tag">{r.tag}</em>}
                </span>
                <span className="haf-meta">
                  {r.src} · {STOCKS[i][stockIdx[i]]} in stock
                </span>
                <span className="haf-price">{r.price}</span>
              </li>
            ))}
          </ul>

          <div className="haf-foot">
            <span className="haf-total">
              Build total <strong>$11.10</strong>
            </span>
            <span className="haf-checkout">Checkout →</span>
          </div>
        </div>
      </div>
    </div>
  )
}
