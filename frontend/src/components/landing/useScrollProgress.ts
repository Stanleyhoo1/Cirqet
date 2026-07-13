import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

export interface ScrollProgressOptions {
  /** CSS custom property written on the element. */
  property?: string
  /** Value written when the user prefers reduced motion (the "final frame"). */
  reducedValue?: number
  /** 'viewport': progress of the element travelling through the viewport
   *  (0 = top edge enters at bottom, 1 = bottom edge leaves at top).
   *  'scroller': progress through the element's own scroll length — for
   *  sticky stages inside a tall scroller (0 = top hits viewport top,
   *  1 = bottom reaches viewport bottom). */
  mode?: 'viewport' | 'scroller'
  /** Called with each new progress value (and once with reducedValue when
   *  motion is reduced) — for consumers that derive state, e.g. an active
   *  step index. Kept in a ref internally; no need to memoize. */
  onChange?: (p: number) => void
}

/** Writes a clamped 0–1 scroll progress into a CSS custom property on the
 *  element via one rAF-throttled passive scroll listener. Deterministic
 *  cross-browser alternative to CSS scroll-timeline; consumers animate
 *  purely in CSS with calc(var(--p) * …). Reduced motion: the property is
 *  set once to its final value and no listener is attached. */
export function useScrollProgress<T extends HTMLElement>(
  opts: ScrollProgressOptions = {},
): RefObject<T> {
  const { property = '--p', reducedValue = 1, mode = 'scroller' } = opts
  const ref = useRef<T>(null)
  const onChangeRef = useRef(opts.onChange)
  onChangeRef.current = opts.onChange

  useEffect(() => {
    const el = ref.current
    if (!el) return

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      el.style.setProperty(property, String(reducedValue))
      onChangeRef.current?.(reducedValue)
      return
    }

    let raf = 0
    const update = () => {
      raf = 0
      const rect = el.getBoundingClientRect()
      const vh = window.innerHeight
      let p: number
      if (mode === 'viewport') {
        p = (vh - rect.top) / (vh + rect.height)
      } else {
        p = -rect.top / Math.max(rect.height - vh, 1)
      }
      p = Math.min(1, Math.max(0, p))
      el.style.setProperty(property, p.toFixed(4))
      onChangeRef.current?.(p)
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update)
    }

    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [property, reducedValue, mode])

  return ref
}
