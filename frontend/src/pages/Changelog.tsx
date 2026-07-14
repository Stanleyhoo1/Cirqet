import { useDocumentMeta } from '../lib/useDocumentMeta'
import PcbPage from '../components/pcb/PcbPage'
import './changelog.css'

// Newest first. Add an entry per meaningful release — dates are display
// strings on purpose (no parsing anywhere), so "July 2026" or "2026-07-14"
// both work. Tags: 'new' | 'improved' | 'fixed'.
type Entry = {
  date: string
  title: string
  tag: 'new' | 'improved' | 'fixed'
  points: string[]
}

const ENTRIES: Entry[] = [
  {
    date: 'July 2026',
    title: 'New public site',
    tag: 'new',
    points: [
      'PCB-themed landing page with an animated trace background and a live product preview in the hero.',
      'Pricing, About, Suppliers, and legal pages redesigned to match.',
      'New contact page, and this changelog.',
    ],
  },
  {
    date: 'June 2026',
    title: 'Schematics',
    tag: 'new',
    points: [
      'Wiring-ready schematic and netlist generated from your final parts list.',
      'In-app schematic and system-diagram viewer.',
      'Security hardening across the board: tighter rate limits, session hardening, and abuse guards on chat.',
    ],
  },
  {
    date: 'May 2026',
    title: 'Sourcing agent v2',
    tag: 'improved',
    points: [
      'Multi-stage sourcing loop (plan → source → validate → resolve) with live progress streamed into the UI.',
      'Compatibility checking on the final BOM: voltage, protocol, and power mismatches get flagged before checkout.',
    ],
  },
  {
    date: 'April 2026',
    title: 'Private beta opens',
    tag: 'new',
    points: [
      'Invite codes and waitlist.',
      'BOM sourcing across 10 distributor catalogs with live stock and pricing.',
      'Chat assistant for refining a build in conversation.',
    ],
  },
]

export default function Changelog() {
  useDocumentMeta(
    'Changelog',
    'What shipped recently in CirqetAI.',
  )

  return (
    <PcbPage>
      <section className="pcb-section pcb-section--flush">
        <div className="pcb-shell changelog-shell">
          <p className="pcb-label">Changelog</p>
          <h1 className="pcb-section-title">What's new</h1>
          <p className="pcb-section-body">
            What shipped recently. We're in beta and moving fast, so this page
            changes often.
          </p>

          <div className="changelog-list">
            {ENTRIES.map((e) => (
              <article key={e.title} className="changelog-entry">
                <div className="changelog-meta">
                  <span className="changelog-date">{e.date}</span>
                  <span className={`changelog-tag changelog-tag--${e.tag}`}>{e.tag}</span>
                </div>
                <div className="changelog-body">
                  <h2 className="changelog-title">{e.title}</h2>
                  <ul className="changelog-points">
                    {e.points.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>
    </PcbPage>
  )
}
