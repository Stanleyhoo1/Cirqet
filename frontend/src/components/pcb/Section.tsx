import { ReactNode } from 'react'
import './pcb.css'

type SectionProps = {
  /** Anchor id for nav links (e.g. "product" → /#product). */
  id?: string
  /** Small uppercase mono eyebrow, e.g. "COMPATIBILITY". */
  label: string
  title: ReactNode
  /** Muted lead paragraph under the heading (max-width 560px). */
  body?: ReactNode
  /** The section's visual — screenshots, demos, grids. */
  children?: ReactNode
  /** Center the label/heading/body instead of left-aligning. */
  center?: boolean
}

/** Standard Linear section cadence: label → heading → body → visual.
 *  Every landing section should go through this so rhythm stays consistent. */
export default function Section({ id, label, title, body, children, center }: SectionProps) {
  return (
    <section id={id} className={`pcb-section${center ? ' pcb-section--center' : ''}`}>
      <div className="pcb-shell">
        <div className="pcb-section-header">
          <p className="pcb-label">{label}</p>
          <h2 className="pcb-section-title">{title}</h2>
          {body ? <p className="pcb-section-body">{body}</p> : null}
        </div>
        {children ? <div className="pcb-section-visual">{children}</div> : null}
      </div>
    </section>
  )
}
