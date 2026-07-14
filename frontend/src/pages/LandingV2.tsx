import { useEffect } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import PcbPage from '../components/pcb/PcbPage'
import Section from '../components/pcb/Section'
import BatteryScrollbar from '../components/pcb/BatteryScrollbar'
import HeroAppFrame from '../components/pcb/HeroAppFrame'
import HowItWorks from '../components/pcb/HowItWorks'
import SocialProof from '../components/pcb/SocialProof'
import Board3D from '../components/landing/Board3D/Board3D'

// Section anchors the old landing page exposed (bookmarks, marketing posts).
// The sections no longer exist, so map each to its nearest replacement.
const LEGACY_HASHES: Record<string, string> = {
  '#suppliers': '/suppliers',
  '#showcase': '/#how-it-works',
  '#features': '/#how-it-works',
}

export default function LandingV2() {
  const location = useLocation()
  const navigate = useNavigate()
  const { hash } = location

  useDocumentMeta(
    'Find the right component, instantly',
    'CirqetAI generates ready-to-order BOMs for hardware engineers. Describe your project, and our AI handles the supplier hunt, compatibility checks, live pricing, and stock.',
  )

  // Nav section links arrive as /#id from any public page; scroll to the
  // target on every navigation (depending on `location` rather than `hash`
  // makes repeated clicks on the same link scroll again, since each Link
  // click pushes a new history entry). `#top` is the nav's "Product" link —
  // it means the top of the page, not an element. Respect reduced-motion.
  useEffect(() => {
    if (!hash) return
    const legacy = LEGACY_HASHES[hash]
    if (legacy) {
      navigate(legacy, { replace: true })
      return
    }
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? ('auto' as const)
      : ('smooth' as const)
    if (hash === '#top') {
      window.scrollTo({ top: 0, behavior })
      return
    }
    document.getElementById(hash.slice(1))?.scrollIntoView({ behavior })
  }, [location])

  return (
    <PcbPage>
      <BatteryScrollbar />
      <section className="pcb-hero">
        <div className="pcb-shell pcb-hero-content">
          <p className="pcb-label">Agentic BOM sourcing</p>

          <h1 className="pcb-hero-title">
            Describe the circuit.
            <br />
            We source every part.
          </h1>

          <p className="pcb-hero-sub">
            CirqetAI turns a plain-English project description into a priced,
            compatibility-checked, ready-to-order BOM, sourced live across 10
            distributor catalogs.
          </p>

          <div className="pcb-hero-ctas">
            <Link to="/signup" className="pcb-btn pcb-btn--primary pcb-btn--lg">
              Start building →
            </Link>
            <Link to="/#how-it-works" className="pcb-btn pcb-btn--ghost pcb-btn--lg">
              See how it works
            </Link>
          </div>

          {/* Full-width visual slot — product-UI mock for now; the real
              demo video replaces <HeroAppFrame /> when it's ready. The
              glow lives on the wrapper's ::before so the slot stays clean. */}
          <div className="pcb-hero-visual-wrap">
            <div id="hero-visual" className="pcb-hero-visual">
              <HeroAppFrame />
            </div>
          </div>
        </div>
      </section>

      <HowItWorks />

      <Section
        id="teardown"
        label="Every part, itemized"
        title="See the whole build come apart."
        body="Scroll to lift each component off the board. Every part is a real, sourced line item — with its reference designator, manufacturer number, and live price."
        center
      >
        <Board3D />
      </Section>

      <SocialProof />

      {/* Following sections use <Section label title body> here, e.g.:
          <Section id="product" label="The product" title="…" body="…">
            …visual…
          </Section> */}
    </PcbPage>
  )
}
