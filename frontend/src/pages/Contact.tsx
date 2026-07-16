import { FormEvent, useState } from 'react'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import PcbPage from '../components/pcb/PcbPage'
import './contact.css'

type Status = 'idle' | 'sending' | 'sent'

export default function Contact() {
  useDocumentMeta('Contact', 'Get in touch with the CirqetAI team.')

  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [status, setStatus] = useState<Status>('idle')
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (status === 'sending') return
    if (message.trim().length < 10) {
      setError('Tell us a little more, at least a sentence.')
      return
    }
    setError(null)
    setStatus('sending')
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim() || undefined,
          message: message.trim(),
        }),
      })
      if (res.ok) {
        setStatus('sent')
        return
      }
      const body = await res.json().catch(() => null)
      // 422 validation errors carry detail as an array of objects, not a string.
      const detail = typeof body?.detail === 'string' ? body.detail : null
      setError(
        res.status === 429
          ? "You've sent a few messages already. Give it an hour and try again."
          : res.status === 422
            ? "That email address doesn't look right. Fix it or leave it blank."
            : (detail ?? 'Something went wrong. Email us at cirqetai@gmail.com instead.'),
      )
      setStatus('idle')
    } catch {
      setError('Network error. Email us at cirqetai@gmail.com instead.')
      setStatus('idle')
    }
  }

  return (
    <PcbPage>
      <section className="pcb-section pcb-section--flush">
        <div className="pcb-shell pcb-contact-inner">
          <p className="pcb-label">Contact</p>
          <h1 className="pcb-section-title">Get in touch</h1>
          <p className="pcb-section-body">
            Questions, feedback, a supplier we should add? Drop us a note and it lands straight in
            our inbox.
          </p>

          {status === 'sent' ? (
            <div className="pcb-contact-card pcb-contact-card--sent" role="status">
              <p className="pcb-contact-sent-title">Message sent.</p>
              <p className="pcb-contact-sent-body">
                Thanks for writing in. If you left an email, we'll get back to you there, usually
                within a day or two.
              </p>
            </div>
          ) : (
            <form className="pcb-contact-card" onSubmit={handleSubmit} noValidate>
              <label className="pcb-contact-label" htmlFor="contact-email">
                Your email <span className="pcb-contact-optional">(optional, so we can reply)</span>
              </label>
              <input
                id="contact-email"
                type="email"
                className="pcb-contact-input"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
              />

              <label className="pcb-contact-label" htmlFor="contact-message">
                Message
              </label>
              <textarea
                id="contact-message"
                className="pcb-contact-input pcb-contact-textarea"
                placeholder="What's on your mind?"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                maxLength={4000}
                rows={7}
                required
              />

              {error ? (
                <p className="pcb-contact-error" role="alert">
                  {error}
                </p>
              ) : null}

              <button
                type="submit"
                className="pcb-btn pcb-btn--primary pcb-contact-send"
                disabled={status === 'sending'}
              >
                {status === 'sending' ? 'Sending…' : 'Send message →'}
              </button>

              <p className="pcb-contact-alt">
                Prefer email? <a href="mailto:cirqetai@gmail.com">cirqetai@gmail.com</a>
              </p>
            </form>
          )}
        </div>
      </section>
    </PcbPage>
  )
}
