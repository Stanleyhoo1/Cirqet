import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import SchematicViewer from '../pages/SchematicViewer'
import SchematicSymbols from '../pages/SchematicSymbols'
import type { SchematicResult } from '../lib/schematic'
import './schematicPanel.css'

export type SchematicPhase = 'idle' | 'loading' | 'error'

interface SchematicPanelProps {
  open: boolean
  onClose: () => void
  /** The current netlist to show, or null when none has been generated yet. */
  schematic: SchematicResult | null
  phase: SchematicPhase
  error: string | null
  /** Kick off a (re)generation. Used by the empty-state CTA, the error retry,
   *  and the header "Regenerate" button. */
  onRegenerate: () => void
}

/**
 * Full-height slide-over that renders a project's schematic inside the My
 * Projects chat view. Reuses the same SchematicViewer (block diagram) and
 * SchematicSymbols (schematic symbols) the Builder uses, behind a toggle.
 */
export default function SchematicPanel({
  open,
  onClose,
  schematic,
  phase,
  error,
  onRegenerate,
}: SchematicPanelProps) {
  const [view, setView] = useState<'block' | 'schematic'>('block')

  // Esc closes the panel, matching the Projects slide-over.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return createPortal(
    <>
      <div
        className={`schematic-panel-backdrop${open ? ' is-open' : ''}`}
        onClick={onClose}
        aria-hidden={!open}
      />
      <aside
        className={`schematic-panel${open ? ' is-open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="Project schematic"
        aria-hidden={!open}
      >
        <header className="schematic-panel-head">
          <div className="schematic-panel-head-left">
            <h2 className="schematic-panel-title">Schematic</h2>
            {schematic ? (
              <div className="schematic-panel-toggle">
                <button
                  type="button"
                  className={`schematic-panel-toggle-btn${view === 'block' ? ' is-active' : ''}`}
                  onClick={() => setView('block')}
                >
                  Block
                </button>
                <button
                  type="button"
                  className={`schematic-panel-toggle-btn${view === 'schematic' ? ' is-active' : ''}`}
                  onClick={() => setView('schematic')}
                >
                  Schematic
                </button>
              </div>
            ) : null}
          </div>
          <div className="schematic-panel-head-right">
            {schematic ? (
              <button
                type="button"
                className="schematic-panel-regen"
                onClick={onRegenerate}
                disabled={phase === 'loading'}
              >
                {phase === 'loading' ? 'Regenerating…' : 'Regenerate'}
              </button>
            ) : null}
            <button
              type="button"
              className="schematic-panel-close"
              onClick={onClose}
              aria-label="Close panel"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M6 6 18 18M18 6 6 18" />
              </svg>
            </button>
          </div>
        </header>

        <div className="schematic-panel-body">
          {phase === 'loading' && !schematic ? (
            <div className="schematic-panel-state">
              <div className="schematic-panel-spinner" aria-hidden="true" />
              <p>Generating schematic…</p>
            </div>
          ) : phase === 'error' && !schematic ? (
            <div className="schematic-panel-state">
              <p className="schematic-panel-error" role="alert">
                {error ?? 'Schematic generation failed.'}
              </p>
              <button type="button" className="schematic-panel-regen" onClick={onRegenerate}>
                Try again
              </button>
            </div>
          ) : schematic ? (
            <>
              {phase === 'error' && error ? (
                <div className="schematic-panel-error-banner" role="alert">
                  {error}
                </div>
              ) : null}
              {/* Keyed on `open` so reopening the panel remounts the viewer
                  and starts back at the centered fit-to-panel default view. */}
              {view === 'block' ? (
                <SchematicViewer key={open ? 'open' : 'closed'} netlist={schematic} />
              ) : (
                <SchematicSymbols key={open ? 'open' : 'closed'} netlist={schematic} />
              )}
            </>
          ) : (
            <div className="schematic-panel-state">
              <p>No schematic yet for this project.</p>
              <button type="button" className="schematic-panel-regen" onClick={onRegenerate}>
                Generate schematic →
              </button>
            </div>
          )}
        </div>
      </aside>
    </>,
    document.body,
  )
}
