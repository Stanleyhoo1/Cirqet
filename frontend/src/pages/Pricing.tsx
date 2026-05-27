import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import { InstagramIcon, LinkedInIcon } from '../components/SocialIcons'
import './landing.css'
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
    a: "Yes — email us at cirqetai@gmail.com and we'll sort something out.",
  },
  {
    q: 'What counts as a "search"?',
    a: 'Any query in the search bar or chat assistant counts as one search. BOM generation counts as one search per build.',
  },
]

export default function Pricing() {
  useDocumentMeta(
    'Pricing — CirqetAI',
    'Simple, transparent pricing. Free during beta — paid plans launch later in 2026.',
  )

  return (
    <div className="landing">
      <header className="landing-nav">
        <div className="landing-shell landing-nav-inner">
          <Link to="/" className="landing-brand" aria-label="CirqetAI home">
            <img src="/Circut_Logo.png" alt="" aria-hidden="true" className="landing-brand-icon" />
            <span>cirqet<span className="brand-ai">AI</span></span>
          </Link>

          <nav className="landing-nav-links" aria-label="Primary">
            <Link to="/#how-it-works" className="landing-nav-link">How it works</Link>
            <Link to="/pricing" className="landing-nav-link">Pricing</Link>
            <Link to="/about" className="landing-nav-link">About</Link>
          </nav>

          <div className="landing-nav-actions">
            <Link to="/login" className="ui-btn ui-btn--ghost ui-btn--sm">Log in</Link>
            <Link to="/signup" className="ui-btn ui-btn--primary ui-btn--sm">Get started</Link>
          </div>
        </div>
      </header>

      <main>
        {/* Section 1 — Header */}
        <section className="landing-section pricing-hero">
          <div className="landing-shell">
            <p className="landing-section-eyebrow">Pricing</p>
            <h1 className="landing-section-title">Simple, transparent pricing.</h1>
            <p className="pricing-hero-sub">
              All features are free during our beta. Paid plans launch later in 2026 —
              beta users get 3 months of Pro free when we do.
            </p>
          </div>
        </section>

        {/* Section 2 — Three pricing cards */}
        <section className="landing-section pricing-tier-section">
          <div className="landing-shell">
            <div className="pricing-tier-grid">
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
          </div>
        </section>

        {/* Section 3 — Beta notice */}
        <section className="pricing-beta-section">
          <div className="pricing-beta-banner" role="note">
            <p className="pricing-beta-text">
              <span className="pricing-beta-icon" aria-hidden="true">🚧</span>
              Currently in beta — all features are free while we build. When paid
              plans launch, beta users get 3 months of Pro on us.
            </p>
          </div>
        </section>

        {/* Section 4 — FAQ */}
        <section className="landing-section pricing-faq-section">
          <div className="landing-shell">
            <p className="landing-section-eyebrow">FAQ</p>
            <h2 className="landing-section-title">Common questions</h2>
            <div className="pricing-faq">
              {FAQS.map((item) => (
                <FaqRow key={item.q} q={item.q} a={item.a} />
              ))}
            </div>
          </div>
        </section>

        {/* Section 5 — Bottom CTA */}
        <section className="landing-section pricing-cta-section">
          <div className="landing-shell pricing-cta-inner">
            <h2 className="landing-section-title">Start building for free.</h2>
            <p className="landing-section-sub">No credit card. No limits during beta.</p>
            <Link to="/signup" className="ui-btn ui-btn--primary ui-btn--md pricing-cta-btn">
              Create free account
            </Link>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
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
  label, price, period, subtext, features, ctaLabel, ctaVariant, highlighted,
}: CardProps) {
  const ctaClass =
    ctaVariant === 'primary'
      ? 'ui-btn ui-btn--primary ui-btn--md pricing-tier-cta'
      : 'ui-btn ui-btn--ghost ui-btn--md pricing-tier-cta'

  return (
    <article className={`pricing-tier${highlighted ? ' pricing-tier-highlighted' : ''}`}>
      {highlighted ? <span className="pricing-tier-badge">Most Popular</span> : null}
      <p className="pricing-tier-label">{label}</p>
      <p className="pricing-tier-price">
        {price}
        <span className="pricing-tier-period">{period}</span>
      </p>
      <p className="pricing-tier-subtext">{subtext}</p>

      <ul className="pricing-tier-features">
        {features.map((f) => (
          <li
            key={f.label}
            className={`pricing-tier-feature${f.included ? '' : ' pricing-tier-feature-out'}`}
          >
            <span
              className={`pricing-tier-mark${f.included ? ' pricing-tier-mark-yes' : ' pricing-tier-mark-no'}`}
              aria-hidden="true"
            >
              {f.included ? <CheckIcon /> : <CrossIcon />}
            </span>
            <span>{f.label}</span>
          </li>
        ))}
      </ul>

      <Link to="/signup" className={ctaClass}>
        {ctaLabel}
      </Link>
    </article>
  )
}

// ---------------------------------------------------------------------------
// FAQ accordion row — pure React state, no library.
// ---------------------------------------------------------------------------
function FaqRow({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`pricing-faq-row${open ? ' pricing-faq-row-open' : ''}`}>
      <button
        type="button"
        className="pricing-faq-q"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{q}</span>
        <span className="pricing-faq-toggle" aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      {open ? <p className="pricing-faq-a">{a}</p> : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Footer (mirrors the one used on /about and /landing).
// ---------------------------------------------------------------------------
function SiteFooter() {
  return (
    <footer className="landing-footer">
      <div className="landing-shell landing-footer-inner">
        <div className="landing-footer-left">
          <Link to="/" className="landing-footer-brand">
            <img src="/Circut_Logo.png" alt="" aria-hidden="true" className="landing-brand-icon" />
            <span>cirqet<span className="brand-ai">AI</span></span>
            <span className="landing-footer-copy">© 2026 CirqetAI</span>
          </Link>
          <ul className="landing-footer-socials" aria-label="CirqetAI social links">
            <li>
              <a
                href="https://www.linkedin.com/company/112289653"
                target="_blank"
                rel="noopener noreferrer"
                className="landing-footer-social"
                aria-label="CirqetAI on LinkedIn"
              >
                <LinkedInIcon />
              </a>
            </li>
            <li>
              <a
                href="https://www.instagram.com/cirqetai/"
                target="_blank"
                rel="noopener noreferrer"
                className="landing-footer-social"
                aria-label="CirqetAI on Instagram"
              >
                <InstagramIcon />
              </a>
            </li>
          </ul>
        </div>
        <nav className="landing-footer-links" aria-label="Footer">
          <Link to="/about" className="landing-footer-link">About</Link>
          <Link to="/pricing" className="landing-footer-link">Pricing</Link>
          <Link to="/privacy" className="landing-footer-link">Privacy</Link>
          <Link to="/terms" className="landing-footer-link">Terms</Link>
        </nav>
        <a href="mailto:cirqetai@gmail.com" className="landing-footer-link">cirqetai@gmail.com</a>
      </div>
    </footer>
  )
}
