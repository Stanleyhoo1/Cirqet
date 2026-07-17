import { FormEvent, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import './commandPalette.css'

const QUICK_LINKS: { label: string; to: string; hint: string }[] = [
  { label: 'Explore', to: '/explore', hint: 'Search parts or browse by brand/theme' },
  { label: 'Project Builder', to: '/build', hint: 'Generate a parts list' },
  { label: 'My Projects', to: '/my-projects', hint: 'Resume saved builds' },
  { label: 'Project Ideas', to: '/projects', hint: 'Browse starter projects' },
  { label: 'Cart', to: '/cart', hint: 'Review and checkout' },
  { label: 'Profile', to: '/profile', hint: 'Account & settings' },
]

export interface CommandPaletteProps {
  open: boolean
  onClose: () => void
}

export default function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()

  // Reset and focus when opened.
  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIdx(0)
    const t = window.setTimeout(() => inputRef.current?.focus(), 30)
    return () => window.clearTimeout(t)
  }, [open])

  // Escape closes (also ↑/↓ navigation).
  useEffect(() => {
    if (!open) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveIdx((i) => Math.min(filtered.length - 1, i + 1))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveIdx((i) => Math.max(0, i - 1))
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query])

  const filtered = QUICK_LINKS.filter((l) =>
    l.label.toLowerCase().includes(query.trim().toLowerCase()),
  )

  const goTo = (to: string) => {
    onClose()
    navigate(to)
  }

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const q = query.trim()
    // If a jump link is highlighted and the query is a substring match, jump there.
    if (filtered[activeIdx] && filtered[activeIdx].label.toLowerCase().includes(q.toLowerCase())) {
      goTo(filtered[activeIdx].to)
      return
    }
    onClose()
    navigate(q ? `/explore?q=${encodeURIComponent(q)}` : '/explore')
  }

  if (!open) return null

  return (
    <div
      className="cmdk-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={onClose}
    >
      <div className="cmdk-panel" onClick={(e) => e.stopPropagation()}>
        <form className="cmdk-form" onSubmit={handleSubmit}>
          <span className="cmdk-icon" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.6}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </span>
          <input
            ref={inputRef}
            className="cmdk-input"
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIdx(0)
            }}
            placeholder="Search or jump to…"
            aria-label="Command palette query"
          />
          <kbd className="cmdk-kbd">esc</kbd>
        </form>

        <div className="cmdk-section-label">Jump to</div>
        <ul className="cmdk-list" role="listbox">
          {filtered.length === 0 ? (
            <li className="cmdk-empty">No matching pages. Press Enter to search instead.</li>
          ) : (
            filtered.map((link, i) => (
              <li key={link.to}>
                <button
                  type="button"
                  className={`cmdk-row${i === activeIdx ? ' is-active' : ''}`}
                  onMouseEnter={() => setActiveIdx(i)}
                  onClick={() => goTo(link.to)}
                >
                  <span className="cmdk-row-label">{link.label}</span>
                  <span className="cmdk-row-hint">{link.hint}</span>
                </button>
              </li>
            ))
          )}
        </ul>

        <footer className="cmdk-foot">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> navigate
          </span>
          <span>
            <kbd>↵</kbd> select
          </span>
          <span>
            <kbd>esc</kbd> close
          </span>
        </footer>
      </div>
    </div>
  )
}
