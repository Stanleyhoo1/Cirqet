import { Link } from 'react-router-dom'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import PcbPage from '../components/pcb/PcbPage'
import './suppliers.css'

// 'live' = queried at request time (stock + pricing pulled per search);
// 'catalog' = indexed into our component database by the ingestion pipeline.
type Supplier = {
  name: string
  kind: 'live' | 'catalog'
  blurb: string
}

const SUPPLIERS: Supplier[] = [
  {
    name: 'DigiKey',
    kind: 'live',
    blurb:
      'The broadest distributor catalog in North America. Full parametric data, deep stock on semiconductors and passives.',
  },
  {
    name: 'Mouser',
    kind: 'live',
    blurb:
      'Strong coverage of new-release semiconductors and dev tools, with same-day shipping on most in-stock parts.',
  },
  {
    name: 'Farnell / element14',
    kind: 'live',
    blurb:
      'European distribution with excellent passives and electromechanical coverage, plus strong datasheet metadata.',
  },
  {
    name: 'RS Components',
    kind: 'live',
    blurb:
      'Industrial and automation parts. Queried through the Nexar/Octopart graph for pricing and availability.',
  },
  {
    name: 'LCSC',
    kind: 'live',
    blurb:
      'Low-cost passives and JLCPCB-compatible parts. The go-to for cost-optimizing a BOM without changing the design.',
  },
  {
    name: 'TME',
    kind: 'live',
    blurb:
      'Central-European distributor with a deep connectors and electromechanical range and fast EU shipping.',
  },
  {
    name: 'Adafruit',
    kind: 'live',
    blurb: 'Maker modules, sensors, and dev boards with best-in-class documentation and tutorials.',
  },
  {
    name: 'SparkFun',
    kind: 'catalog',
    blurb:
      'Prototyping boards and breakout modules, indexed in our component database for search and BOM building.',
  },
  {
    name: 'Seeed Studio',
    kind: 'catalog',
    blurb:
      'The Grove ecosystem and Seeed modules, indexed for search alongside the live distributor feeds.',
  },
  {
    name: 'Pololu',
    kind: 'catalog',
    blurb: 'Robotics staples: motors, drivers, and regulators, indexed for projects that move.',
  },
]

export default function Suppliers() {
  useDocumentMeta(
    'Suppliers',
    'CirqetAI sources parts across DigiKey, Mouser, Farnell, LCSC, TME, RS Components, Adafruit and more, with live stock and pricing.',
  )

  return (
    <PcbPage>
      {/* Header */}
      <section className="pcb-section pcb-section--flush suppliers-hero">
        <div className="pcb-shell suppliers-hero-inner">
          <p className="pcb-label">Suppliers</p>
          <h1 className="pcb-section-title">One search, ten catalogs.</h1>
          <p className="pcb-section-body">
            Every BOM is sourced across the distributors below. Live suppliers are queried at search
            time for current stock and pricing; catalog suppliers are indexed into our component
            database so their parts show up in the same search.
          </p>
        </div>
      </section>

      {/* Supplier grid */}
      <section className="suppliers-grid-section">
        <div className="pcb-shell suppliers-grid">
          {SUPPLIERS.map((s) => (
            <article key={s.name} className="supplier-card">
              <header className="supplier-card-head">
                <h2 className="supplier-name">{s.name}</h2>
                <span className={`supplier-badge supplier-badge--${s.kind}`}>
                  {s.kind === 'live' ? 'Live stock + pricing' : 'Indexed catalog'}
                </span>
              </header>
              <p className="supplier-blurb">{s.blurb}</p>
            </article>
          ))}
        </div>
      </section>

      {/* What "live" means */}
      <section className="pcb-section">
        <div className="pcb-shell suppliers-notes">
          <div className="supplier-note">
            <h3>Live stock and pricing</h3>
            <p>
              When the agent sources a part, live suppliers are queried in parallel at that moment.
              What you see in the BOM is what the distributor is quoting right now, not a cached
              snapshot.
            </p>
          </div>
          <div className="supplier-note">
            <h3>Compatibility-checked</h3>
            <p>
              Results from every supplier are normalized into one schema, so voltage, protocol, and
              footprint checks work the same whether a part came from DigiKey or LCSC.
            </p>
          </div>
          <div className="supplier-note">
            <h3>One checkout</h3>
            <p>
              The final BOM is grouped into per-supplier carts, priced and stock-checked, so
              ordering across three distributors is still one step.
            </p>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="pcb-section">
        <div className="pcb-shell suppliers-cta">
          <h2 className="pcb-section-title">Stop tab-hopping between them.</h2>
          <p className="pcb-section-body">Describe the project once. We'll search all ten.</p>
          <Link to="/signup" className="pcb-btn pcb-btn--primary pcb-btn--lg suppliers-cta-btn">
            Start building →
          </Link>
        </div>
      </section>
    </PcbPage>
  )
}
