import { ReactNode } from 'react'

export interface EmptyStateProps {
  icon?: ReactNode
  title: string
  message?: string
}

export function EmptyState({ icon, title, message }: EmptyStateProps) {
  return (
    <div className="ui-empty">
      {icon ? <div className="ui-empty-icon">{icon}</div> : null}
      <h3 className="ui-empty-title">{title}</h3>
      {message ? <p className="ui-empty-message">{message}</p> : null}
    </div>
  )
}
