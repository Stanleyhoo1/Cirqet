import { HTMLAttributes, ReactNode } from 'react'

export type BadgeVariant = 'green' | 'blue' | 'orange' | 'red' | 'dim'

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant
  children: ReactNode
}

export function Badge({ variant = 'dim', className, children, ...rest }: BadgeProps) {
  const cls = `ui-badge ui-badge--${variant}${className ? ` ${className}` : ''}`
  return (
    <span className={cls} {...rest}>
      {children}
    </span>
  )
}
