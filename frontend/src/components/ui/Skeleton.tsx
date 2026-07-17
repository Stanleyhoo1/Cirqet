import { CSSProperties } from 'react'

export interface SkeletonProps {
  width?: number | string
  height?: number | string
  radius?: number | string
  className?: string
  style?: CSSProperties
}

/** A pulsing gray block used as a loading placeholder. */
export function Skeleton({
  width = '100%',
  height = 14,
  radius = 6,
  className,
  style,
}: SkeletonProps) {
  const cls = `ui-skeleton${className ? ` ${className}` : ''}`
  return (
    <span
      className={cls}
      aria-hidden="true"
      style={{ width, height, borderRadius: radius, ...style }}
    />
  )
}
