import { FormEvent, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import { InstagramIcon, LinkedInIcon } from '../components/SocialIcons'
import CircuitBackdrop from '../components/landing/CircuitBackdrop'
import HeroDemo from '../components/landing/HeroDemo'
import Reveal from '../components/landing/Reveal'
import ShowcaseTabs from '../components/landing/ShowcaseTabs'
import SupplierMarquee from '../components/landing/SupplierMarquee'
import Board3D from '../components/landing/Board3D/Board3D'
import ExplodedView from '../components/landing/ExplodedView/ExplodedView'
import { useReducedMotion } from '../components/landing/hooks'
import { useScrollProgress } from '../components/landing/useScrollProgress'
import './landing.css'

const BETA_BANNER_DISMISSED_KEY = 'beta_banner_dismissed'

/** Where the hero search query is parked when the user isn't logged in or
 *  needs to be redirected via /signup. The Explore page picks this up on
 *  mount, opens the chat drawer, sends the query, and clears the slot. */
const PENDING_CHAT_QUERY_KEY = 'pending_chat_query'

/** PLACEHOLDER — set to e.g. '/videos/cirqet-demo.mp4' once a product demo
 *  video exists in frontend/public/videos/. While null, the section renders
 *  a styled "coming soon" frame instead of a player. */
const DEMO_VIDEO_SRC: string | null = null

const SEARCH_SUGGESTIONS = [
  'low-power BLE SoC for a CR2032 sensor',
  '3.3 V boost converter, 500 mA, SOT-23',
  'IMU with SPI under $5, in stock today',
  'motor driver for two 6 V DC motors',
  'e-ink display with a Raspberry Pi driver',
]

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
}

const ChatSearchIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12Z" />
    <circle cx="11" cy="11.5" r="2.4" />
    <path d="m13 13.5 2 2" />
  </svg>
)

const LinkCheckIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M10 14a4 4 0 0 1 0-5.6l2.8-2.8a4 4 0 0 1 5.6 5.6l-1.4 1.4" />
    <path d="M14 10a4 4 0 0 1 0 5.6l-2.8 2.8a4 4 0 0 1-5.6-5.6l1.4-1.4" />
    <path d="m9 15 2 2 4-4" />
  </svg>
)

const PulseIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M3 12h3l3-7 4 14 3-9 2 5h3" />
  </svg>
)

const ExportIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
    <path d="M14 3v6h6" />
    <path d="M12 13v6" />
    <path d="m9 16 3 3 3-3" />
  </svg>
)

const HeroSearchIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
)

const PlayIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M8 5.5v13l11-6.5z" />
  </svg>
)

const features = [
  {
    icon: <ChatSearchIcon />,
    title: 'Natural language search',
    desc: 'Describe a part the way you’d say it out loud — "low-noise rail-to-rail op-amp in SOIC-8" — and get exact matches across every supplier.',
  },
  {
    icon: <LinkCheckIcon />,
    title: 'Compatibility checking',
    desc: 'Voltage rails, pinouts, footprints, and protocol fit are validated against the rest of your build before anything lands in your BOM.',
  },
  {
    icon: <PulseIcon />,
    title: 'Real-time stock + pricing',
    desc: 'Live inventory and break pricing across 10 supplier catalogs — Digi-Key, Mouser, Adafruit, SparkFun, and more. No dead-link parts in your BOM.',
  },
  {
    icon: <ExportIcon />,
    title: 'BOM export',
    desc: 'One click to a clean CSV ready for KiCad, Altium, or your purchasing flow — with part numbers, suppliers, and quantities.',
  },
]

const steps = [
  {
    num: 1,
    title: 'Describe what you need',
    desc: 'Plain English. A project brief, a function spec, or just a vague idea — CirqetAI figures out the parts list.',
  },
  {
    num: 2,
    title: 'Get ranked matches',
    desc: 'Each component comes with alternatives, side-by-side pricing, and live stock so you can pick what actually ships.',
  },
  {
    num: 3,
    title: 'Export your BOM',
    desc: 'Lock in your selections and download a CSV BOM that drops straight into your purchasing or PCB tool.',
  },
]

export default function Landing() {
  const navigate = useNavigate()
  const { user, loading: authLoading } = useAuth()
  const [query, setQuery] = useState('')
  const reducedMotion = useReducedMotion()
  // Parallax: the decorative backdrop layers read --hp off the hero.
  const heroRef = useScrollProgress<HTMLElement>({
    property: '--hp',
    mode: 'viewport',
    reducedValue: 0,
  })
  // Example queries rotate through the search placeholder (the old chip row
  // is replaced by the circuit board). Static under reduced motion.
  const [suggestionIdx, setSuggestionIdx] = useState(0)

  useEffect(() => {
    if (reducedMotion) return
    const t = window.setInterval(
      () => setSuggestionIdx((i) => (i + 1) % SEARCH_SUGGESTIONS.length),
      3500,
    )
    return () => window.clearInterval(t)
  }, [reducedMotion])
  // Beta disclaimer banner. Defaults to visible; we hydrate from
  // localStorage on mount so SSR (if added later) won't flash a hidden
  // banner. Cheap and explicit beats sniffing window in render.
  const [bannerVisible, setBannerVisible] = useState(true)

  useEffect(() => {
    try {
      if (localStorage.getItem(BETA_BANNER_DISMISSED_KEY) === 'true') {
        setBannerVisible(false)
      }
    } catch { /* private mode / disabled storage — keep banner visible */ }
  }, [])

  const dismissBanner = () => {
    setBannerVisible(false)
    try { localStorage.setItem(BETA_BANNER_DISMISSED_KEY, 'true') } catch { /* ignore */ }
  }

  useDocumentMeta(
    'Find the right component, instantly',
    'CirqetAI generates ready-to-order BOMs for hardware engineers. Describe your project — our AI handles the supplier hunt, compatibility checks, live pricing, and stock.',
  )

  const handleSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const q = query.trim()
    if (!q) {
      navigate('/app/explore')
      return
    }
    // Hand the query off via sessionStorage. The Explore page picks it up
    // on mount, auto-opens the chat drawer, and sends it as the first
    // message. Storage survives the /signup → /app/explore redirect for
    // the not-logged-in path, and the same channel is used for the
    // logged-in path so both behave identically once Explore mounts.
    try {
      sessionStorage.setItem(PENDING_CHAT_QUERY_KEY, q)
    } catch { /* quota — fall through */ }
    navigate(user ? '/app/explore' : '/signup')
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
            <a href="#showcase" className="landing-nav-link">Product</a>
            <a href="#suppliers" className="landing-nav-link">Suppliers</a>
            <a href="#how-it-works" className="landing-nav-link">How it works</a>
            <Link to="/pricing" className="landing-nav-link">Pricing</Link>
            <Link to="/about" className="landing-nav-link">About</Link>
          </nav>

          <div className="landing-nav-actions">
            {/* Auth state controls which CTAs show. We render *nothing* while
                /auth/me is still in flight so a logged-in user landing here
                from the URL bar doesn't flash "Log in / Get started" before
                the cookie check resolves. The fixed-height container in CSS
                prevents the layout from jumping when the buttons appear. */}
            {authLoading ? null : user ? (
              <Link to="/app/explore" className="ui-btn ui-btn--primary ui-btn--sm">
                Open app →
              </Link>
            ) : (
              <>
                <Link to="/redeem" className="landing-nav-link landing-nav-link--small">
                  Have a code?
                </Link>
                <Link to="/login" className="ui-btn ui-btn--ghost ui-btn--sm">Log in</Link>
                <Link to="/signup" className="ui-btn ui-btn--primary ui-btn--sm">Get started</Link>
              </>
            )}
          </div>
        </div>
      </header>

      {bannerVisible ? (
        <div className="landing-beta-banner" role="status">
          <div className="landing-shell landing-beta-banner-inner">
            <span className="landing-beta-banner-text">
              <span className="landing-beta-banner-chip">Beta</span> CirqetAI is in private beta. We
              collect your email and usage data to improve the product. We don't sell your data.
            </span>
            <button
              type="button"
              className="landing-beta-banner-close"
              onClick={dismissBanner}
              aria-label="Dismiss beta notice"
            >
              ×
            </button>
          </div>
        </div>
      ) : null}

      <section className="landing-hero" ref={heroRef}>
        <CircuitBackdrop />
        <div className="landing-shell landing-hero-content">
          <span className="landing-hero-eyebrow">AI for hardware sourcing</span>
          <h1 className="landing-hero-title">
            Find the right component, <span className="landing-hero-title-accent">instantly.</span>
          </h1>
          <p className="landing-hero-sub">
            CirqetAI generates ready-to-order BOMs for hardware engineers. Describe your project — we
            handle the supplier hunt, compatibility checks, and pricing.
          </p>

          <form className="landing-search" onSubmit={handleSearch} role="search" aria-label="Search components">
            <span className="landing-search-icon"><HeroSearchIcon /></span>
            <input
              className="landing-search-input"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                reducedMotion
                  ? "Describe the part or project you're building"
                  : `Try: ${SEARCH_SUGGESTIONS[suggestionIdx]}`
              }
              aria-label="What part are you looking for?"
            />
            <button type="submit" className="landing-search-submit">Search</button>
          </form>

          {authLoading ? null : user ? (
            <p className="landing-hero-foot">
              Welcome back{user.name ? `, ${user.name.split(' ')[0]}` : ''}.{' '}
              <Link to="/app/explore">Continue to your workspace →</Link>
            </p>
          ) : (
            <p className="landing-hero-foot">
              New here? <Link to="/signup">Create a free account</Link> to save your builds.
            </p>
          )}
        </div>
      </section>

      <section className="landing-suppliers" id="suppliers">
        <div className="landing-shell">
          <p className="landing-suppliers-kicker">
            One search sweeps <strong>10 supplier catalogs</strong> — live stock, live pricing
          </p>
        </div>
        <SupplierMarquee />
        <div className="landing-shell">
          <p className="landing-suppliers-foot">
            From broadline distributors to maker favorites — if it's in stock somewhere, CirqetAI finds it.
          </p>
        </div>
      </section>

      <section className="landing-section" id="features">
        <div className="landing-shell">
          <p className="landing-section-eyebrow">Why CirqetAI</p>
          <h2 className="landing-section-title">Less tab juggling. More designing.</h2>
          <p className="landing-section-sub">
            Everything an engineer does manually across a dozen supplier sites — done in one place.
          </p>

          <div className="landing-features-grid">
            {features.map((f, i) => (
              <Reveal as="article" key={f.title} className="landing-feature" delay={i * 90}>
                <span className="landing-feature-icon" aria-hidden="true">{f.icon}</span>
                <h3 className="landing-feature-title">{f.title}</h3>
                <p className="landing-feature-desc">{f.desc}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="landing-section" id="teardown">
        <div className="landing-shell">
          {/* Only the header goes in a Reveal — wrapping the 3D scene would
              flatten its preserve-3d context while the opacity animates. */}
          <Reveal>
            <p className="landing-section-eyebrow">The build</p>
            <h2 className="landing-section-title">Every part, accounted for.</h2>
            <p className="landing-section-sub">
              Scroll to take the board apart — every component identified, priced, and ready to
              order.
            </p>
          </Reveal>
          <Board3D />
        </div>
      </section>

      <section className="landing-section landing-showcase" id="showcase">
        <div className="landing-shell">
          <p className="landing-section-eyebrow">The product</p>
          <h2 className="landing-section-title">See it in action.</h2>
          <p className="landing-section-sub">
            From a one-line idea to a priced, compatibility-checked, exportable BOM.
          </p>

          <Reveal className="landing-showcase-demo">
            <HeroDemo />
          </Reveal>

          <Reveal delay={100}>
            <ShowcaseTabs />
          </Reveal>

          <Reveal className="landing-video" delay={120}>
            {DEMO_VIDEO_SRC ? (
              <video
                className="landing-video-player"
                src={DEMO_VIDEO_SRC}
                controls
                preload="metadata"
                playsInline
              />
            ) : (
              <div className="landing-video-placeholder">
                <span className="landing-video-play" aria-hidden="true"><PlayIcon /></span>
                <span className="landing-video-text">Full product walkthrough — coming soon</span>
              </div>
            )}
          </Reveal>
        </div>
      </section>

      <section className="landing-section landing-how" id="how-it-works">
        <div className="landing-shell">
          <p className="landing-section-eyebrow">How it works</p>
          <h2 className="landing-section-title">From idea to BOM in three steps.</h2>
          <p className="landing-section-sub">
            No catalogs, no datasheet marathons, no spreadsheet copy-paste.
          </p>

          <ExplodedView steps={steps} />
        </div>
      </section>

      <section className="landing-section landing-cta-band-section">
        <div className="landing-shell">
          <Reveal className="landing-cta-band">
            <h2 className="landing-cta-band-title">Stop tab-hopping. Start building.</h2>
            <p className="landing-cta-band-sub">
              Free while we're in beta — no credit card required.
            </p>
            <Link to="/signup" className="ui-btn ui-btn--primary ui-btn--md">
              Get Free Beta Access →
            </Link>
          </Reveal>
        </div>
      </section>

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
