import { ReactNode } from 'react'
import { useReveal } from './hooks'

/** Scroll-reveal wrapper: fades + lifts children in the first time they
 *  enter the viewport. `delay` (ms) staggers siblings. */
export default function Reveal({
  children,
  className,
  delay,
  as: Tag = 'div',
}: {
  children: ReactNode
  className?: string
  delay?: number
  as?: 'div' | 'article' | 'section' | 'li'
}) {
  const ref = useReveal<HTMLDivElement>()
  return (
    <Tag
      ref={ref as never}
      className={className ? `reveal ${className}` : 'reveal'}
      style={delay ? { transitionDelay: `${delay}ms` } : undefined}
    >
      {children}
    </Tag>
  )
}
