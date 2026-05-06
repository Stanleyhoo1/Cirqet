import { ReactNode } from 'react'
import './discovery.css'

export interface DiscoveryLayoutProps {
  children: ReactNode
}

/** Thin wrapper that gives discovery-style pages their shared padding +
 *  max-width container. The previous top tab nav (Search / Project Builder /
 *  Project Ideas) was removed because the AppShell sidebar already covers
 *  those routes — no need to duplicate them above the content. */
export default function DiscoveryLayout({ children }: DiscoveryLayoutProps) {
  return (
    <div className="discovery-page">
      <div className="discovery-body">{children}</div>
    </div>
  )
}
