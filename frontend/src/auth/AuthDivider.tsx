import { ReactNode } from 'react'

export interface AuthDividerProps {
  children?: ReactNode
}

export default function AuthDivider({ children = 'or continue with email' }: AuthDividerProps) {
  return (
    <div className="auth-divider">
      <span>{children}</span>
    </div>
  )
}
