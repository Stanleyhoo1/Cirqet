import { Link } from 'react-router-dom'
import './pcb.css'

/** Multi-column muted footer for the PCB-theme landing page. */
export default function PcbFooter() {
  return (
    <footer className="pcb-footer">
      <div className="pcb-shell">
        <div className="pcb-footer-grid">
          <div>
            <Link to="/" className="pcb-footer-brand">
              <img src="/Circut_Logo.png" alt="" aria-hidden="true" />
              <span>
                cirqet<span className="pcb-brand-ai">AI</span>
              </span>
            </Link>
            <p className="pcb-footer-tagline">
              Agentic BOM sourcing, from project description to ordered parts.
            </p>
          </div>

          <nav className="pcb-footer-col" aria-label="Product">
            <h3>Product</h3>
            <ul>
              <li>
                <Link to="/#top">Overview</Link>
              </li>
              <li>
                <Link to="/#how-it-works">How it works</Link>
              </li>
              <li>
                <Link to="/suppliers">Suppliers</Link>
              </li>
              <li>
                <Link to="/pricing">Pricing</Link>
              </li>
              <li>
                <Link to="/changelog">Changelog</Link>
              </li>
              <li>
                <Link to="/redeem">Redeem a code</Link>
              </li>
            </ul>
          </nav>

          <nav className="pcb-footer-col" aria-label="Company">
            <h3>Company</h3>
            <ul>
              <li>
                <Link to="/about">About</Link>
              </li>
              <li>
                <Link to="/contact">Contact</Link>
              </li>
              <li>
                <a
                  href="https://www.linkedin.com/company/112289653"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  LinkedIn
                </a>
              </li>
              <li>
                <a
                  href="https://www.instagram.com/cirqetai/"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Instagram
                </a>
              </li>
            </ul>
          </nav>

          <nav className="pcb-footer-col" aria-label="Legal">
            <h3>Legal</h3>
            <ul>
              <li>
                <Link to="/privacy">Privacy</Link>
              </li>
              <li>
                <Link to="/terms">Terms</Link>
              </li>
            </ul>
          </nav>
        </div>

        <div className="pcb-footer-bottom">
          <span>© 2026 CirqetAI. All rights reserved.</span>
          <span className="pcb-footer-backed">Backed by HackNation Venture Labs</span>
        </div>
      </div>
    </footer>
  )
}
