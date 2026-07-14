import type { ReactNode } from 'react'

export interface RefDesProps {
  children: ReactNode
  accent?: boolean
  className?: string
  title?: string
}

/**
 * Reference-designator chip — the silkscreen labeling voice (U1, BOM, NET…).
 * Used as section eyebrows and inline data labels.
 */
export function RefDes({ children, accent = false, className, title }: RefDesProps) {
  const cls = ['ui-refdes', accent ? 'ui-refdes--accent' : '', className]
    .filter(Boolean)
    .join(' ')
  return (
    <span className={cls} title={title}>
      {children}
    </span>
  )
}
