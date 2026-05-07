import { Link } from 'react-router-dom'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import './landing.css'
import './about.css'

// TODO: replace these placeholders with the real founder details before launch.
const FOUNDER_1_NAME = '[FOUNDER_1_NAME]'
const FOUNDER_1_BIO = '[FOUNDER_1_BIO]'
const FOUNDER_2_NAME = '[FOUNDER_2_NAME]'
const FOUNDER_2_BIO = '[FOUNDER_2_BIO]'

function initials(name: string): string {
  // Falls back to "?" if the placeholder hasn't been replaced yet so the
  // avatar circle isn't empty.
  const cleaned = name.replace(/\[|\]/g, '').trim()
  if (!cleaned) return '?'
  const parts = cleaned.split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export default function About() {
  useDocumentMeta(
    'About — CirqetAI',
    'Built by hardware engineers tired of fighting supplier sites. Backed by HackNation Venture Labs.',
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
        {/* Section 1 — Mission */}
        <section className="landing-section">
          <div className="landing-shell">
            <p className="landing-section-eyebrow">Our mission</p>
            <h1 className="landing-section-title">Built by engineers, for engineers.</h1>
            <p className="about-mission-body">
              We were hardware engineers frustrated by how broken component sourcing was. CirqetAI is what
              we wished existed — describe your project in plain English, get a ready-to-order BOM in
              seconds.
            </p>
          </div>
        </section>

        {/* Section 2 — Founders */}
        <section className="landing-section landing-how" id="founders">
          <div className="landing-shell">
            <p className="landing-section-eyebrow">Founders</p>
            <h2 className="landing-section-title">The team behind CirqetAI.</h2>

            <div className="about-founders">
              <article className="landing-step about-founder">
                <span className="about-founder-avatar" aria-hidden="true">{initials(FOUNDER_1_NAME)}</span>
                <h3 className="landing-step-title">{FOUNDER_1_NAME}</h3>
                <p className="about-founder-role">Co-Founder</p>
                <p className="landing-step-desc">{FOUNDER_1_BIO}</p>
              </article>

              <article className="landing-step about-founder">
                <span className="about-founder-avatar" aria-hidden="true">{initials(FOUNDER_2_NAME)}</span>
                <h3 className="landing-step-title">{FOUNDER_2_NAME}</h3>
                <p className="about-founder-role">Co-Founder</p>
                <p className="landing-step-desc">{FOUNDER_2_BIO}</p>
              </article>
            </div>
          </div>
        </section>

        {/* Section 3 — Contact */}
        <section className="landing-section">
          <div className="landing-shell about-contact">
            <p className="about-contact-line">Backed by HackNation Venture Labs.</p>
            <p className="about-contact-line">
              Get in touch:{' '}
              <a href="mailto:cirqetai@gmail.com" className="about-contact-email">cirqetai@gmail.com</a>
            </p>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}

/* Re-uses the same footer as the landing page. Kept inline so /about and
 * /pricing don't depend on Landing.tsx's component tree. */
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
