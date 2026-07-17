import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import PcbPage from '../components/pcb/PcbPage'
import './pricing.css'

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
}

const CheckIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M5 12l4 4L19 7" />
  </svg>
)

const CrossIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
)

type Feature = { label: string; included: boolean }

const FREE_FEATURES: Feature[] = [
  { label: '10 searches per month', included: true },
  { label: '2 suppliers (DigiKey + Mouser)', included: true },
  { label: 'Basic BOM export', included: true },
  { label: 'All suppliers', included: false },
  { label: 'Chat assistant', included: false },
  { label: 'Price & stock alerts', included: false },
  { label: 'API access', included: false },
]

const PRO_FEATURES: Feature[] = [
  { label: 'Unlimited searches', included: true },
  { label: 'All 9 suppliers', included: true },
  { label: 'Full BOM export (KiCad / Altium / CSV)', included: true },
  { label: 'Datasheet enrichment', included: true },
  { label: 'Price & stock alerts', included: true },
  { label: 'Chat assistant', included: true },
  { label: 'Shared team library', included: false },
  { label: 'API access', included: false },
  { label: 'Priority support', included: false },
]

const TEAMS_FEATURES: Feature[] = [
  { label: 'Everything in Pro', included: true },
  { label: 'Up to 5 seats', included: true },
  { label: 'Shared BOM library', included: true },
  { label: 'Team projects', included: true },
  { label: 'API access', included: true },
  { label: 'Priority support', included: true },
  { label: 'Early access to new features', included: true },
]

type FaqItem = { q: string; a: string }
const FAQS: FaqItem[] = [
  {
    q: 'When will paid plans launch?',
    a: "Later in 2026. We'll email all beta users before we make any changes and give plenty of notice.",
  },
  {
    q: 'What happens to my account when paid plans launch?',
    a: 'Nothing changes immediately. Beta users get 3 months of Pro free, then choose a plan.',
  },
  {
    q: 'Can I cancel anytime?',
    a: 'Yes. No contracts, no lock-in. Cancel from your account settings at any time.',
  },
  {
    q: 'Do you offer student or open-source discounts?',
    a: "Yes, email us at cirqetai@gmail.com and we'll sort something out.",
  },
  {
    q: 'What counts as a "search"?',
    a: 'Any query in the search bar or chat assistant counts as one search. BOM generation counts as one search per build.',
  },
]

export default function Pricing() {
  useDocumentMeta(
    'Pricing',
    'Simple, transparent pricing. Free during beta. Paid plans launch later in 2026.',
  )

  return (
    <PcbPage>
      {/* Header */}
      <section className="pcb-section pcb-section--flush pricing-hero">
        <div className="pcb-shell pricing-hero-inner">
          <p className="pcb-label">Pricing</p>
          <h1 className="pcb-section-title">Simple, transparent pricing.</h1>
          <p className="pcb-section-body">
            All features are free during our beta. Paid plans launch later in 2026, and beta users
            get 3 months of Pro free when we do.
          </p>
        </div>
      </section>

      {/* Three pricing cards */}
      <section className="pricing-tiers-section">
        <div className="pcb-shell pricing-tiers">
          <PricingCard
            label="Free"
            price="$0"
            period="/ month"
            subtext="Forever free"
            features={FREE_FEATURES}
            ctaLabel="Get started"
            ctaVariant="ghost"
          />
          <PricingCard
            label="Pro"
            price="$20"
            period="/ month"
            subtext="Per seat, billed monthly"
            features={PRO_FEATURES}
            ctaLabel="Get started"
            ctaVariant="primary"
            highlighted
          />
          <PricingCard
            label="Teams"
            price="$80"
            period="/ month"
            subtext="Up to 5 seats, billed monthly"
            features={TEAMS_FEATURES}
            ctaLabel="Get started"
            ctaVariant="ghost"
          />
        </div>
      </section>

      {/* Beta notice */}
      <section className="pricing-beta-section">
        <div className="pcb-shell">
          <p className="pricing-beta-banner" role="note">
            Currently in beta: all features are free while we build. When paid plans launch, beta
            users get 3 months of Pro on us.
          </p>
        </div>
      </section>

      {/* FAQ */}
      <section className="pcb-section">
        <div className="pcb-shell pricing-faq-inner">
          <p className="pcb-label">FAQ</p>
          <h2 className="pcb-section-title">Common questions</h2>
          <Faq items={FAQS} />
        </div>
      </section>

      {/* Bottom CTA */}
      <section className="pcb-section">
        <div className="pcb-shell pricing-cta">
          <h2 className="pcb-section-title">Start building for free.</h2>
          <p className="pcb-section-body">No credit card. No limits during beta.</p>
          <Link to="/signup" className="pcb-btn pcb-btn--primary pcb-btn--lg pricing-cta-btn">
            Create free account
          </Link>
        </div>
      </section>
    </PcbPage>
  )
}

// ---------------------------------------------------------------------------
// Pricing card
// ---------------------------------------------------------------------------
type CardProps = {
  label: string
  price: string
  period: string
  subtext: string
  features: Feature[]
  ctaLabel: string
  ctaVariant: 'primary' | 'ghost'
  highlighted?: boolean
}

function PricingCard({
  label,
  price,
  period,
  subtext,
  features,
  ctaLabel,
  ctaVariant,
  highlighted,
}: CardProps) {
  return (
    <article className={`pcb-tier${highlighted ? ' pcb-tier--highlighted' : ''}`}>
      {highlighted ? <span className="pcb-tier-badge">Most popular</span> : null}
      <p className="pcb-tier-label">{label}</p>
      <p className="pcb-tier-price">
        {price}
        <span className="pcb-tier-period">{period}</span>
      </p>
      <p className="pcb-tier-subtext">{subtext}</p>

      <ul className="pcb-tier-features">
        {features.map((f) => (
          <li
            key={f.label}
            className={`pcb-tier-feature${f.included ? '' : ' pcb-tier-feature--out'}`}
          >
            <span
              className={`pcb-tier-mark${f.included ? ' pcb-tier-mark--yes' : ' pcb-tier-mark--no'}`}
              aria-hidden="true"
            >
              {f.included ? <CheckIcon /> : <CrossIcon />}
            </span>
            <span>{f.label}</span>
          </li>
        ))}
      </ul>

      <Link to="/signup" className={`pcb-btn pcb-btn--${ctaVariant} pcb-tier-cta`}>
        {ctaLabel}
      </Link>
    </article>
  )
}

// ---------------------------------------------------------------------------
// FAQ accordion — pure React state, no library. Single-open: expanding a
// row collapses whichever one was open; clicking the open row closes it.
// ---------------------------------------------------------------------------
function Faq({ items }: { items: FaqItem[] }) {
  const [openIdx, setOpenIdx] = useState<number | null>(null)

  return (
    <div className="pcb-faq">
      {items.map((item, i) => {
        const open = openIdx === i
        return (
          <div key={item.q} className="pcb-faq-row">
            <button
              type="button"
              className="pcb-faq-q"
              aria-expanded={open}
              onClick={() => setOpenIdx(open ? null : i)}
            >
              <span>{item.q}</span>
              <span className="pcb-faq-toggle" aria-hidden="true">
                {open ? '−' : '+'}
              </span>
            </button>
            {/* Always rendered so the 0fr→1fr grid transition can animate
                the height; the inner div provides the overflow clip. */}
            <div className={`pcb-faq-body${open ? ' pcb-faq-body--open' : ''}`}>
              <div className="pcb-faq-body-clip">
                <p className="pcb-faq-a">{item.a}</p>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
