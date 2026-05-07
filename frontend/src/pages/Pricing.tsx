import { FormEvent, useState } from 'react'
import { Link } from 'react-router-dom'
import { useDocumentMeta } from '../lib/useDocumentMeta'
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

const FEATURES = [
  'Unlimited component searches',
  'BOM generation from plain English',
  'All suppliers (DigiKey, Mouser, Farnell, LCSC + more)',
  'Datasheet checks and compatibility validation',
  'CSV export for KiCad / Altium',
]

type WaitlistStatus = 'idle' | 'sending' | 'success' | 'error'

export default function Pricing() {
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState<WaitlistStatus>('idle')

  useDocumentMeta(
    'Pricing — CirqetAI',
    'Free while we’re in beta. No credit card. No limits.',
  )

  const handleWaitlistSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const trimmed = email.trim()
    if (!trimmed || status === 'sending') return
    setStatus('sending')
    try {
      const res = await fetch('/api/waitlist', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmed }),
      })
      // Treat 409 (already on the list) as a success — same end-state for
      // the user.
      if (res.ok || res.status === 409) {
        setStatus('success')
        return
      }
      setStatus('error')
    } catch {
      setStatus('error')
    }
  }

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
        <section className="landing-section">
          <div className="landing-shell">
            <p className="landing-section-eyebrow">Pricing</p>
            <h1 className="landing-section-title">Free while we're in beta.</h1>
            <p className="landing-section-sub">
              No credit card. No limits. Just tell us what breaks.
            </p>
          </div>
        </section>

        {/* Section 2 — Single pricing card */}
        <section className="landing-section landing-how" style={{ paddingTop: 0 }}>
          <div className="landing-shell pricing-card-wrap">
            <article className="pricing-card">
              <p className="pricing-card-label">Beta Access</p>
              <p className="pricing-card-price">Free</p>

              <ul className="pricing-card-features">
                {FEATURES.map((f) => (
                  <li key={f} className="pricing-card-feature">
                    <span className="pricing-card-check" aria-hidden="true"><CheckIcon /></span>
                    <span>{f}</span>
                  </li>
                ))}
              </ul>

              <Link to="/signup" className="pricing-card-cta">
                Get started — it's free
              </Link>
            </article>

            {/* Section 3 — Email capture */}
            <div className="pricing-waitlist">
              <p className="pricing-waitlist-line">
                Want early access to Pro features when we launch?
              </p>
              {status === 'success' ? (
                <p className="pricing-waitlist-success" role="status">You're on the list.</p>
              ) : (
                <form className="pricing-waitlist-form" onSubmit={handleWaitlistSubmit}>
                  <input
                    type="email"
                    className="pricing-waitlist-input"
                    placeholder="you@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    disabled={status === 'sending'}
                    aria-label="Email address"
                  />
                  <button
                    type="submit"
                    className="pricing-waitlist-submit"
                    disabled={status === 'sending' || !email.trim()}
                  >
                    {status === 'sending' ? 'Sending…' : 'Notify me'}
                  </button>
                </form>
              )}
              {status === 'error' ? (
                <p className="pricing-waitlist-error" role="alert">
                  Something went wrong — email us at{' '}
                  <a href="mailto:cirqetai@gmail.com">cirqetai@gmail.com</a>
                </p>
              ) : null}
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}

/* Same footer used on /about. Kept inline so the public pages don't depend
 * on Landing.tsx's component tree. */
function SiteFooter() {
  return (
    <footer className="landing-footer">
      <div className="landing-shell landing-footer-inner">
        <Link to="/" className="landing-footer-brand">
          <img src="/Circut_Logo.png" alt="" aria-hidden="true" className="landing-brand-icon" />
          <span>cirqet<span className="brand-ai">AI</span></span>
          <span className="landing-footer-copy">© 2026 CirqetAI</span>
        </Link>
        <nav className="landing-footer-links" aria-label="Footer">
          <Link to="/about" className="landing-footer-link">About</Link>
          <Link to="/pricing" className="landing-footer-link">Pricing</Link>
          {/* TODO: replace with real /privacy route when the policy is published. */}
          <a href="#" className="landing-footer-link">Privacy</a>
          {/* TODO: replace with real /terms route when the ToS is published. */}
          <a href="#" className="landing-footer-link">Terms</a>
        </nav>
        <a href="mailto:cirqetai@gmail.com" className="landing-footer-link">cirqetai@gmail.com</a>
      </div>
    </footer>
  )
}
