import { Link } from 'react-router-dom'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import { InstagramIcon, LinkedInIcon } from '../components/SocialIcons'
import './landing.css'
import './legal.css'

/** Shared dark-theme shell for /privacy and /terms — same nav + footer as
 *  the landing/about/pricing pages so the look is consistent. The two
 *  policy pages live in this single file because (a) the markup is
 *  identical apart from copy and (b) we expect both to be replaced with
 *  proper legal docs once we have them, so over-engineering is wasted
 *  effort. Each page sets its own title via the `LegalPage` props. */
function LegalPage({
  eyebrow,
  title,
  lastUpdated,
  children,
}: {
  eyebrow: string
  title: string
  lastUpdated: string
  children: React.ReactNode
}) {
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
        <section className="landing-section">
          <div className="landing-shell legal-shell">
            <p className="landing-section-eyebrow">{eyebrow}</p>
            <h1 className="legal-title">{title}</h1>
            <p className="legal-meta">Last updated: {lastUpdated}</p>
            <div className="legal-disclaimer">
              <strong>Heads-up:</strong> CirqetAI is in private beta. This page describes our current
              practices in plain English. We'll publish a formal legal document before public launch
              — when we do, it'll replace this page. If anything below is unclear, email us at{' '}
              <a href="mailto:cirqetai@gmail.com">cirqetai@gmail.com</a>.
            </div>

            <div className="legal-body">{children}</div>
          </div>
        </section>
      </main>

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
    </div>
  )
}

/* --------------------------------------------------------------------- */
/* /privacy                                                               */
/* --------------------------------------------------------------------- */
export function Privacy() {
  useDocumentMeta(
    'Privacy — CirqetAI',
    'How CirqetAI handles your data during the private beta.',
  )
  return (
    <LegalPage eyebrow="Privacy" title="Privacy Policy" lastUpdated="May 2026 (interim)">
      <h2>What we collect</h2>
      <p>
        When you create an account we store your email, name, and (for password accounts) a hashed
        copy of your password. We never store passwords in plain text.
      </p>
      <p>
        While you use CirqetAI we save the conversations you have with our AI — the messages you
        type, the parts the assistant returns, and the BOMs you generate — so you can come back to
        them later. We also keep cart contents and any parts you mark as "saved."
      </p>
      <p>
        We log basic request metadata (timestamps, IP, user-agent) to spot abuse and debug
        production issues. These logs roll over on a short retention window.
      </p>

      <h2>What we do with it</h2>
      <p>
        Your data is used to run the product: returning your past conversations, generating future
        BOMs, and responding to support requests. We use aggregated, non-identifying usage data
        (e.g. "how many users searched today") to improve the product.
      </p>
      <p>
        <strong>We do not sell your data.</strong> We do not share it with advertisers. The only
        third parties we share data with are infrastructure providers necessary to run the product
        — OpenAI and Anthropic process your prompts to generate responses, and our hosting provider
        stores the database. Both are contractually bound not to use your data for their own ends.
      </p>

      <h2>Marketing email</h2>
      <p>
        We only send marketing or product-update emails if you've explicitly opted in (Profile →
        Notifications → Marketing emails). You can opt out at any time from the same toggle, or by
        clicking "unsubscribe" in any email we send.
      </p>

      <h2>Your rights</h2>
      <p>
        You can download everything we store about you from <strong>Profile → Export my data</strong>.
        That export contains your account fields, every chat conversation, and your saved settings.
      </p>
      <p>
        To delete your account, email{' '}
        <a href="mailto:cirqetai@gmail.com">cirqetai@gmail.com</a> and we'll wipe your data —
        usually within a few business days during beta. Once we have a self-serve account-delete
        button, this paragraph will be replaced with a link to it.
      </p>

      <h2>Cookies</h2>
      <p>
        We use a single first-party cookie to keep you signed in. We don't use third-party tracking
        or advertising cookies.
      </p>

      <h2>Contact</h2>
      <p>
        Questions, complaints, or "you forgot to mention X"? Email{' '}
        <a href="mailto:cirqetai@gmail.com">cirqetai@gmail.com</a>.
      </p>
    </LegalPage>
  )
}

/* --------------------------------------------------------------------- */
/* /terms                                                                 */
/* --------------------------------------------------------------------- */
export function Terms() {
  useDocumentMeta(
    'Terms — CirqetAI',
    'Interim terms of service for CirqetAI during the private beta.',
  )
  return (
    <LegalPage eyebrow="Terms" title="Terms of Service" lastUpdated="May 2026 (interim)">
      <h2>This is a beta</h2>
      <p>
        CirqetAI is provided as-is during the private beta. We make no warranty that the service
        is fit for any particular purpose, that it'll be available 24/7, or that the data we
        return is correct. Please double-check supplier listings and component compatibility
        against the manufacturer's datasheet before you order anything.
      </p>

      <h2>Your account</h2>
      <p>
        You're responsible for keeping your login credentials secure. Tell us at{' '}
        <a href="mailto:cirqetai@gmail.com">cirqetai@gmail.com</a> if you suspect unauthorised
        access. One person per account, please — don't share login credentials.
      </p>

      <h2>Acceptable use</h2>
      <p>
        Don't use CirqetAI to do anything illegal, scrape supplier listings at scale, attempt to
        circumvent our rate limits, or hassle other users. Don't try to break, probe, or
        reverse-engineer the service. We may suspend or delete accounts that abuse the platform.
      </p>

      <h2>Component data</h2>
      <p>
        Pricing, stock, and specifications surfaced in CirqetAI come from supplier APIs and may be
        out of date by the time you look. They're informational only and not a binding offer to
        sell. The supplier whose website you click through to is the party you're transacting
        with — we don't take orders or hold inventory ourselves.
      </p>

      <h2>AI output</h2>
      <p>
        BOMs, compatibility checks, and component recommendations are generated by AI and may be
        wrong in subtle or obvious ways. Treat them as a starting point, not engineering advice.
        You're the engineer; verify before you ship.
      </p>

      <h2>Pricing</h2>
      <p>
        CirqetAI is free during the private beta. We'll give existing users notice before
        introducing paid tiers and will keep a free tier for hobbyists.
      </p>

      <h2>Changes</h2>
      <p>
        We may update these terms while we're in beta — we'll post the change here and update the
        "Last updated" date. Major changes will get an email. Continued use after a change means
        you accept the new version.
      </p>

      <h2>Contact</h2>
      <p>
        Questions: <a href="mailto:cirqetai@gmail.com">cirqetai@gmail.com</a>.
      </p>
    </LegalPage>
  )
}
