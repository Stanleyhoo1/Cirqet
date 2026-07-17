import { useState } from 'react'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import { LinkedInIcon } from '../components/SocialIcons'
import PcbPage from '../components/pcb/PcbPage'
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
    role: 'Co-Founder & CEO',
    bio: `Stanley leads software development at CirqetAI, with a background in agentic AI systems and full-stack engineering. A USACO Gold competitive programmer, he has placed 1st at AgentVerse and 2nd at HackNation Global AI Hackathon. Outside of building, he plays tennis and is always looking for good food.`,
    linkedin: 'https://www.linkedin.com/in/stanley-hoo/',
    photo: '/images/team/stanley.jpg',
  },
  {
    name: 'Yubo Wang',
    role: 'Co-Founder & CTO',
    bio: `Yubo works on the software and AI infrastructure behind CirqetAI, with prior experience building RAG systems on Oracle Cloud at Vidatum. He is a finalist in both the All Ireland Programming Olympiad and Irish Mathematical Olympiad and placed 1st at AgentVerse. When he is not coding he plays chess and basketball.`,
    linkedin: 'https://www.linkedin.com/in/yubo-wang-/',
    photo: '/images/team/yubo.jpg',
  },
  {
    name: 'Bo Wen Cheong',
    role: 'Co-Founder & CMO',
    bio: `Bo Wen leads marketing and works on the frontend, bringing a hardware-first perspective from his embedded systems internship at Beckhoff Automation where he worked on firmware and HMI design for industrial systems. Outside of work he plays football and hits the gym.`,
    linkedin: 'https://www.linkedin.com/in/bowen-cheong/',
    photo: '/images/team/bowen.jpg',
  },
]

function initials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?'
  )
}

export default function About() {
  useDocumentMeta(
    'About',
    'Built by hardware engineers tired of fighting supplier sites. Backed by HackNation Venture Labs.',
  )

  return (
    <PcbPage>
      {/* Mission */}
      <section className="pcb-section pcb-section--flush about-hero">
        <div className="pcb-shell about-hero-inner">
          <p className="pcb-label">About</p>
          <h1 className="pcb-section-title">About CirqetAI</h1>
          <p className="pcb-section-body">
            We're three MEng Robotics and AI students at UCL who got tired of the same frustration
            every hardware engineer knows. Opening 20 browser tabs, drowning in datasheets,
            copy-pasting part numbers into spreadsheets at 2am just to build a single BOM. CirqetAI
            is what we built to fix that.
          </p>
        </div>
      </section>

      {/* Team */}
      <section className="pcb-section" id="founders">
        <div className="pcb-shell">
          <p className="pcb-label">Team</p>
          <h2 className="pcb-section-title">The team</h2>

          <div className="about-founders">
            {founders.map((f) => (
              <FounderCard key={f.name} founder={f} />
            ))}
          </div>
        </div>
      </section>

      {/* Backed-by + contact */}
      <section className="pcb-section about-outro">
        <div className="pcb-shell about-outro-inner">
          <p className="about-backed">
            Backed by HackNation Venture Labs. Selected from 6,500+ applicants.
          </p>
          <p className="about-contact">
            Get in touch: <a href="mailto:cirqetai@gmail.com">cirqetai@gmail.com</a>
          </p>
        </div>
      </section>
    </PcbPage>
  )
}

/* Renders a single founder card. Local state so a broken photo on one
 * card swaps to that card's initials without affecting the others. */
function FounderCard({ founder }: { founder: Founder }) {
  const [photoFailed, setPhotoFailed] = useState(false)

  return (
    <article className="about-founder">
      <header className="about-founder-head">
        {photoFailed ? (
          <span className="about-founder-avatar" aria-hidden="true">
            {initials(founder.name)}
          </span>
        ) : (
          <img
            src={founder.photo}
            alt={founder.name}
            className="about-founder-photo"
            onError={() => setPhotoFailed(true)}
          />
        )}
        <div className="about-founder-id">
          <h3 className="about-founder-name">{founder.name}</h3>
          <p className="about-founder-role">{founder.role}</p>
        </div>
        <a
          href={founder.linkedin}
          target="_blank"
          rel="noopener noreferrer"
          className="about-founder-linkedin"
          aria-label={`${founder.name} on LinkedIn`}
        >
          <LinkedInIcon />
        </a>
      </header>
      <p className="about-founder-bio">{founder.bio}</p>
    </article>
  )
}
