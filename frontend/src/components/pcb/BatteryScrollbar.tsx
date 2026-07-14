import { useEffect, useRef, useState } from 'react'
import './battery-scrollbar.css'

/** Charge fraction remaining (1 = page top, 0 = page bottom), or null when
 *  the page doesn't scroll. rAF-throttled since scroll events fire fast. */
function useScrollCharge() {
  const [charge, setCharge] = useState<number | null>(null)

  useEffect(() => {
    let frame = 0
    const measure = () => {
      frame = 0
      const doc = document.documentElement
      const max = doc.scrollHeight - doc.clientHeight
      setCharge(max > 0 ? 1 - Math.min(1, Math.max(0, window.scrollY / max)) : null)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    measure()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [])

  return charge
}

/** Battery scroll indicator — replaces the native scrollbar on the landing
 *  page. Full charge at the top of the page, drained at the bottom; the fill
 *  doubles as the scrollbar thumb (drag it to scroll). Desktop-only: the CSS
 *  hides both this widget and the native-scrollbar override on touch/small
 *  screens, so mounting the html class unconditionally is safe. */
export default function BatteryScrollbar() {
  const charge = useScrollCharge()
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    document.documentElement.classList.add('pcb-battery-page')
    return () => document.documentElement.classList.remove('pcb-battery-page')
  }, [])

  const scrollToPointer = (e: React.PointerEvent) => {
    const body = bodyRef.current
    if (!body) return
    const rect = body.getBoundingClientRect()
    const progress = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
    const doc = document.documentElement
    // 'instant' overrides the global scroll-behavior: smooth (styles.css),
    // which would make the thumb lag behind the pointer while dragging
    window.scrollTo({
      top: progress * (doc.scrollHeight - doc.clientHeight),
      behavior: 'instant',
    })
  }

  if (charge === null) return null

  const pct = Math.round(charge * 100)
  const level = pct <= 10 ? 'critical' : pct <= 25 ? 'low' : 'ok'

  return (
    // Drag handlers live on the whole widget (plus its padding), not just the
    // battery body, so the grab target is comfortably larger than the visual
    <div
      className="pcb-battery"
      aria-hidden="true"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        scrollToPointer(e)
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) scrollToPointer(e)
      }}
    >
      <div className="pcb-battery-cap" />
      <div ref={bodyRef} className="pcb-battery-body">
        <div
          className={`pcb-battery-fill pcb-battery-fill--${level}`}
          style={{ height: `${charge * 100}%` }}
        />
      </div>
      <span className="pcb-battery-pct">{pct}%</span>
    </div>
  )
}
