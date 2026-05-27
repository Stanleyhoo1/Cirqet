import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import { InstagramIcon, LinkedInIcon } from '../components/SocialIcons'
import './landing.css'
import './about.css'

type Founder = {
  name: string
  role: string
  bio: string
  linkedin: string
  photo: string
}

const founders: Founder[] = [
  {
    name: 'Stanley Hoo',
    role: 'Co-Founder',
    bio: `Stanley leads software development at CirqetAI, with a background in agentic AI systems and full-stack engineering. A USACO Gold competitive programmer, he has placed 1st at AgentVerse and 2nd at HackNation Global AI Hackathon. Outside of building, he plays tennis and is always looking for good food.`,
    linkedin: 'https://www.linkedin.com/in/stanley-hoo/',
    photo: '/images/team/stanley.jpg',
  },
  {
    name: 'Bo Wen Cheong',
    role: 'Co-Founder',
    bio: `Bo Wen leads marketing and works on the frontend, bringing a hardware-first perspective from his embedded systems internship at Beckhoff Automation where he worked on firmware and HMI design for industrial systems. Outside of work he plays football and hits the gym.`,
    linkedin: 'https://www.linkedin.com/in/bowen-cheong/',
    photo: '/images/team/bowen.jpg',
  },
  {
    name: 'Yubo Wang',
    role: 'Co-Founder',
    bio: `Yubo works on the software and AI infrastructure behind CirqetAI, with prior experience building RAG systems on Oracle Cloud at Vidatum. He is a finalist in both the All Ireland Programming Olympiad and Irish Mathematical Olympiad and placed 1st at AgentVerse. When he is not coding he plays chess and basketball.`,
    linkedin: 'https://www.linkedin.com/in/yubo-wang-/',
    photo: '/images/team/yubo.jpg',
  },
]

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
    .toUpperCase() || '?'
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
            <p className="landing-section-eyebrow">About</p>
            <h1 className="landing-section-title">About CirqetAI</h1>
            <p className="about-mission-body">
              We're three MEng Robotics and AI students at UCL who got tired of the same frustration
              every hardware engineer knows. Opening 20 browser tabs, drowning in datasheets,
              copy-pasting part numbers into spreadsheets at 2am just to build a single BOM. CirqetAI
              is what we built to fix that.
            </p>
          </div>
        </section>

        {/* Section 2 — Team */}
        <section className="landing-section landing-how" id="founders">
          <div className="landing-shell">
            <p className="landing-section-eyebrow">Team</p>
            <h2 className="landing-section-title">The Team</h2>

            <div className="about-founders">
              {founders.map((f) => (
                <FounderCard key={f.name} founder={f} />
              ))}
            </div>
          </div>
        </section>

        {/* Section 3 — Backed-by note */}
        <section className="landing-section about-backed-section">
          <div className="landing-shell">
            <p className="about-backed">
              Backed by HackNation Venture Labs. Selected from 6,500+ applicants.
            </p>
          </div>
        </section>

        {/* Section 4 — Contact */}
        <section className="landing-section about-contact-section">
          <div className="landing-shell about-contact">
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

/* Renders a single founder card. Local state so a broken photo on one
 * card swaps to that card's initials without affecting the others. */
function FounderCard({ founder }: { founder: Founder }) {
  const [photoFailed, setPhotoFailed] = useState(false)

  return (
    <article className="landing-step about-founder">
      {photoFailed ? (
        <span className="about-founder-avatar" aria-hidden="true">{initials(founder.name)}</span>
      ) : (
        <img
          src={founder.photo}
          alt={founder.name}
          className="about-founder-photo"
          onError={() => setPhotoFailed(true)}
        />
      )}
      <h3 className="landing-step-title">{founder.name}</h3>
      <p className="about-founder-role">{founder.role}</p>
      <p className="landing-step-desc">{founder.bio}</p>
      <a
        href={founder.linkedin}
        target="_blank"
        rel="noopener noreferrer"
        className="about-founder-linkedin"
        aria-label={`${founder.name} on LinkedIn`}
      >
        <LinkedInIcon />
      </a>
    </article>
  )
}

/* Re-uses the same footer as the landing page. Kept inline so /about and
 * /pricing don't depend on Landing.tsx's component tree. */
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
