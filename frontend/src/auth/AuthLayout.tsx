import { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import './auth.css'

export interface AuthLayoutProps {
  title: string
  subtitle?: string
  children: ReactNode
  /** Small text below the card, e.g. "Don't have an account? Sign up". */
  footer?: ReactNode
}

export default function AuthLayout({ title, subtitle, children, footer }: AuthLayoutProps) {
  return (
    <div className="auth-page">
      <div className="auth-shell">
        <Link to="/" className="auth-logo" aria-label="CirqetAI home">
          <img src="/Circut_Logo.png" alt="" aria-hidden="true" className="auth-logo-icon" />
          <span>
            cirqet<span className="brand-ai">AI</span>
          </span>
        </Link>

        <section className="auth-card">
          <h1 className="auth-title">{title}</h1>
          {subtitle ? <p className="auth-subtitle">{subtitle}</p> : null}
          {children}
        </section>

        {footer ? <p className="auth-footer">{footer}</p> : null}
        <Link to="/" className="auth-back">
          ← Back to home
        </Link>
      </div>
    </div>
  )
}
