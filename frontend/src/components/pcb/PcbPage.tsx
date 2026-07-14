import { ReactNode, useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import PcbNav from './PcbNav'
import PcbFooter from './PcbFooter'
import PcbTraceBackground from './PcbTraceBackground'
import '../../pcb-theme.css'
import './pcb.css'

/** Shared shell for every public-facing page (landing, pricing, about,
 *  legal): PCB theme scope, animated trace background, sticky nav, footer.
 *  Using this everywhere is what keeps the nav identical across pages —
 *  add page content as children, never a second nav. */
export default function PcbPage({ children }: { children: ReactNode }) {
  const { hash } = useLocation()

  // Fresh pages start at the top — SPAs otherwise keep the previous page's
  // scroll position. Hash navigations are left to the landing page's own
  // scroll-to-anchor effect. Mount-only by design (pages remount per route).
  useEffect(() => {
    if (!hash) window.scrollTo(0, 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="theme-pcb pcb-page">
      <PcbTraceBackground />
      <PcbNav />
      <main>{children}</main>
      <PcbFooter />
    </div>
  )
}
