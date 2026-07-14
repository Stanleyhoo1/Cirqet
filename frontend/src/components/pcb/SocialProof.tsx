import { useEffect, useRef, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import './social-proof.css'

const COMPONENT_COUNT = 150000
const COUNT_DURATION_MS = 1600

const STATS = ['10+ supplier integrations', '2 supplier partnerships', 'Live beta']

const SUPPLIERS = [
  'DigiKey',
  'Mouser',
  'Farnell',
  'LCSC',
  'TME',
  'RS Components',
  'Adafruit',
  'SparkFun',
  'Seeed',
  'Pololu',
]

/** Ease-out count-up driven by rAF; snaps to the target when not running. */
function useCountUp(target: number, run: boolean, duration = COUNT_DURATION_MS) {
  const [value, setValue] = useState(0)
  useEffect(() => {
    if (!run) return
    let raf: number
    const start = performance.now()
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - t, 3)
      setValue(Math.round(target * eased))
      if (t < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [run, target, duration])
  return value
}

/** Social-proof band: count-up, stat pills, and a supplier wordmark marquee.
 *  Under prefers-reduced-motion everything is static — final counter value,
 *  no marquee scroll. */
export default function SocialProof() {
  const reduced = useReducedMotion() ?? false
  const [started, setStarted] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)

  // Start the counter the first time the band scrolls into view.
  useEffect(() => {
    if (reduced) return
    const el = rootRef.current
    if (!el) return
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setStarted(true)
          obs.disconnect()
        }
      },
      { threshold: 0.35 },
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [reduced])

  const counted = useCountUp(COMPONENT_COUNT, started && !reduced)
  const shown = reduced ? COMPONENT_COUNT : counted

  const wordmarks = (hidden: boolean) => (
    <ul className="pcb-marquee-list" aria-hidden={hidden || undefined}>
      {SUPPLIERS.map((s) => (
        <li key={s} className="pcb-marquee-item">
          {s}
        </li>
      ))}
    </ul>
  )

  return (
    <section className="pcb-proof" ref={rootRef}>
      <div className="pcb-shell pcb-proof-inner">
        <p className="pcb-proof-count">
          <span className="pcb-proof-number">{shown.toLocaleString('en-US')}+</span>
          <span className="pcb-proof-caption">components indexed across supplier catalogs</span>
        </p>

        <ul className="pcb-proof-pills" aria-label="CirqetAI at a glance">
          {STATS.map((s) => (
            <li key={s} className="pcb-proof-pill">
              {s}
            </li>
          ))}
        </ul>
      </div>

      <div
        className={`pcb-marquee${reduced ? ' pcb-marquee--static' : ''}`}
        aria-label="Supplier catalogs searched by CirqetAI"
      >
        <div className="pcb-marquee-track">
          {wordmarks(false)}
          {/* Duplicate list makes the loop seamless; hidden from AT. */}
          {reduced ? null : wordmarks(true)}
        </div>
      </div>
    </section>
  )
}
