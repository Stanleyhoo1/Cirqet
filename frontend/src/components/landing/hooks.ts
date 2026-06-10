import { useEffect, useRef, useState } from 'react'

/** True when the OS asks for reduced motion. All landing animations check
 *  this and render their final frame statically instead of animating. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReduced(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return reduced
}

/** Adds `is-visible` to the element the first time it scrolls into view.
 *  Pair with the `.reveal` rules in landing.css. Falls back to
 *  immediately-visible when IntersectionObserver is unavailable or the
 *  user prefers reduced motion. */
export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced || typeof IntersectionObserver === 'undefined') {
      el.classList.add('is-visible')
      return
    }
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            el.classList.add('is-visible')
            obs.disconnect()
          }
        }
      },
      { threshold: 0.15 },
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [])
  return ref
}

/** Cycles through `phrases` with a type / hold / delete rhythm. Returns the
 *  current fragment, meant for an input placeholder. Static first phrase
 *  under reduced motion. */
export function useTypewriter(phrases: string[]): string {
  const reduced = useReducedMotion()
  const [text, setText] = useState(phrases[0] ?? '')

  useEffect(() => {
    if (reduced || phrases.length === 0) {
      setText(phrases[0] ?? '')
      return
    }
    let phrase = 0
    let chars = 0
    let deleting = false
    let id: number

    const tick = () => {
      const current = phrases[phrase]
      if (!deleting) {
        chars += 1
        setText(current.slice(0, chars))
        if (chars === current.length) {
          deleting = true
          id = window.setTimeout(tick, 2300)
          return
        }
        id = window.setTimeout(tick, 42)
      } else {
        chars -= 1
        setText(current.slice(0, chars))
        if (chars === 0) {
          deleting = false
          phrase = (phrase + 1) % phrases.length
          id = window.setTimeout(tick, 450)
          return
        }
        id = window.setTimeout(tick, 18)
      }
    }

    setText('')
    id = window.setTimeout(tick, 600)
    return () => window.clearTimeout(id)
  }, [reduced, phrases])

  return text
}
