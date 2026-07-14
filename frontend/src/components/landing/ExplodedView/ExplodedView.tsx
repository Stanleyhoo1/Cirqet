import { useState } from 'react'
import { useScrollProgress } from '../useScrollProgress'
import ExplodedLayers from './ExplodedLayers'
import './explodedView.css'

export interface ExplodedStep {
  num: number
  title: string
  desc: string
}

/** Scroll-driven exploded assembly for "How it works": a tall scroller pins
 *  the stage while the spec sheet, PCB, and BOM sheet pull apart; the step
 *  rail advances with scroll progress. Falls back to the fully-exploded
 *  static diagram under reduced motion and on mobile (explodedView.css). */
export default function ExplodedView({ steps }: { steps: ExplodedStep[] }) {
  const [step, setStep] = useState(0)
  const ref = useScrollProgress<HTMLDivElement>({
    onChange: (p) => setStep(p < 0.34 ? 0 : p < 0.67 ? 1 : 2),
  })

  return (
    <div className="exploded-scroller" ref={ref} data-step={step}>
      <div className="exploded-stage">
        <ol className="exploded-rail">
          {steps.map((s, i) => (
            <li key={s.num} className="exploded-rail-step" data-active={i === step || undefined}>
              <span className="exploded-rail-num" aria-hidden="true">
                {String(s.num).padStart(2, '0')}
              </span>
              <h3 className="exploded-rail-title">{s.title}</h3>
              <p className="exploded-rail-desc">{s.desc}</p>
            </li>
          ))}
        </ol>
        <ExplodedLayers />
      </div>
    </div>
  )
}
