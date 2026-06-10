import { useEffect, useState } from 'react'
import { useReducedMotion } from './hooks'

/** Scripted, looping mock of the Explore chat flow: the user types a project
 *  brief, CirqetAI replies, supplier-priced parts stream in, compatibility
 *  checks pass, and a BOM lands. Pure CSS + timeouts — no media assets.
 *  Under reduced motion the final frame renders statically. */

type Phase = 'typing' | 'thinking' | 'reply' | 'parts' | 'check' | 'bom'

const PHASE_RANK: Record<Phase, number> = {
  typing: 0,
  thinking: 1,
  reply: 2,
  parts: 3,
  check: 4,
  bom: 5,
}

const USER_MSG = 'I need parts for a solar-powered soil moisture sensor that logs over LoRa'

const PARTS = [
  {
    name: 'ESP32-S3-WROOM-1',
    detail: 'Wi-Fi + BLE MCU module',
    supplier: 'Digi-Key',
    price: '$3.20',
    stock: '4,812 in stock',
  },
  {
    name: 'RFM95W-915S2',
    detail: 'LoRa transceiver · 915 MHz',
    supplier: 'Adafruit',
    price: '$19.95',
    stock: '326 in stock',
  },
  {
    name: 'Capacitive Soil Sensor v2.0',
    detail: 'Corrosion-resistant probe',
    supplier: 'Seeed Studio',
    price: '$5.40',
    stock: '1,038 in stock',
  },
  {
    name: 'BQ24074RGTR',
    detail: 'Solar Li-Po charge manager',
    supplier: 'Mouser',
    price: '$2.86',
    stock: '9,214 in stock',
  },
]

const CHECKS = ['3.3 V rails compatible', 'SPI bus pins free', 'Everything ships today']

export default function HeroDemo() {
  const reduced = useReducedMotion()
  const [phase, setPhase] = useState<Phase>('typing')
  const [typed, setTyped] = useState(0)
  const [shown, setShown] = useState(0)

  useEffect(() => {
    if (reduced) return
    let id: number
    if (phase === 'typing') {
      id =
        typed < USER_MSG.length
          ? window.setTimeout(() => setTyped((t) => t + 1), 26)
          : window.setTimeout(() => setPhase('thinking'), 400)
    } else if (phase === 'thinking') {
      id = window.setTimeout(() => setPhase('reply'), 1200)
    } else if (phase === 'reply') {
      id = window.setTimeout(() => setPhase('parts'), 850)
    } else if (phase === 'parts') {
      id =
        shown < PARTS.length
          ? window.setTimeout(() => setShown((s) => s + 1), 520)
          : window.setTimeout(() => setPhase('check'), 450)
    } else if (phase === 'check') {
      id = window.setTimeout(() => setPhase('bom'), 1000)
    } else {
      // Hold the finished BOM, then loop.
      id = window.setTimeout(() => {
        setTyped(0)
        setShown(0)
        setPhase('typing')
      }, 4500)
    }
    return () => window.clearTimeout(id)
  }, [phase, typed, shown, reduced])

  const at = (p: Phase) => reduced || PHASE_RANK[phase] >= PHASE_RANK[p]
  const typedText = reduced ? USER_MSG : USER_MSG.slice(0, typed)
  const visibleParts = reduced ? PARTS.length : shown

  return (
    <div className="demo">
      {/* The animation remounts content every loop — hide it from screen
          readers and describe it once instead. */}
      <p className="sr-only">
        Demo: describe a project like “{USER_MSG}” and CirqetAI returns an in-stock,
        compatibility-checked parts list with live supplier pricing, ready to export as a BOM.
      </p>

      <div className="demo-window" aria-hidden="true">
        <div className="demo-chrome">
          <span className="demo-dot demo-dot--r" />
          <span className="demo-dot demo-dot--y" />
          <span className="demo-dot demo-dot--g" />
          <span className="demo-chrome-title">cirqetAI — explore</span>
          <span className="demo-chrome-live">
            <span className="demo-live-pulse" /> live demo
          </span>
        </div>

        <div className="demo-body">
          <div className="demo-msg demo-msg--user">
            {typedText}
            {!reduced && phase === 'typing' && <span className="demo-caret" />}
          </div>

          {!reduced && phase === 'thinking' && (
            <div className="demo-msg demo-msg--ai demo-thinking">
              <span />
              <span />
              <span />
            </div>
          )}

          {at('reply') && (
            <div className="demo-msg demo-msg--ai demo-pop">
              Found a build that fits. 4 core parts, all in stock today:
            </div>
          )}

          {at('reply') && (
            <div className="demo-parts">
              {PARTS.slice(0, visibleParts).map((p) => (
                <div key={p.name} className="demo-part demo-pop">
                  <div className="demo-part-main">
                    <span className="demo-part-name">{p.name}</span>
                    <span className="demo-part-detail">{p.detail}</span>
                  </div>
                  <span className="demo-part-supplier">{p.supplier}</span>
                  <span className="demo-part-stock">{p.stock}</span>
                  <span className="demo-part-price">{p.price}</span>
                </div>
              ))}
            </div>
          )}

          {at('check') && (
            <div className="demo-checks demo-pop">
              {CHECKS.map((c) => (
                <span key={c} className="demo-check">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m5 13 4 4L19 7" />
                  </svg>
                  {c}
                </span>
              ))}
            </div>
          )}

          {at('bom') && (
            <div className="demo-bom demo-pop">
              <span className="demo-bom-label">
                BOM ready — 4 parts · <strong>$31.41</strong>
              </span>
              <span className="demo-bom-btn">Export CSV ↓</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
