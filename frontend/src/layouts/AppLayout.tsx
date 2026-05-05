import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Sidebar from './Sidebar'
import Topbar from './Topbar'
import BottomBar from './BottomBar'
import CommandPalette from '../components/CommandPalette'
import { titleForPath } from './navigation'
import { useDocumentMeta } from '../lib/useDocumentMeta'

const COLLAPSE_KEY = 'cirqet_sidebar_collapsed'

function readInitialCollapsed(): boolean {
  const stored = localStorage.getItem(COLLAPSE_KEY)
  if (stored === 'true') return true
  if (stored === 'false') return false
  return typeof window !== 'undefined' && window.innerWidth < 768
}

export default function AppLayout() {
  const [collapsed, setCollapsed] = useState<boolean>(readInitialCollapsed)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const location = useLocation()

  useDocumentMeta(titleForPath(location.pathname))

  useEffect(() => {
    localStorage.setItem(COLLAPSE_KEY, String(collapsed))
  }, [collapsed])

  // Cmd+K / Ctrl+K opens the palette globally inside /app/*
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen(true)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  return (
    <div className="app-shell">
      <Sidebar collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} />

      <div className="app-main-region">
        <Topbar onOpenPalette={() => setPaletteOpen(true)} />
        <main className="app-content">
          <div key={location.pathname} className="route-fade">
            <Outlet />
          </div>
        </main>
      </div>

      <BottomBar />

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  )
}
