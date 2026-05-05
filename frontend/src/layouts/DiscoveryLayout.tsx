import { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import './discovery.css'

type TabKey = 'search' | 'build' | 'projects' | 'parts' | 'explore-brand' | 'explore-theme'

interface Tab {
  key: TabKey
  to: string
  label: string
}

const tabs: Tab[] = [
  { key: 'search', to: '/app/search', label: 'Component Search' },
  { key: 'build', to: '/app/build', label: 'Project Builder' },
  { key: 'projects', to: '/app/projects', label: 'Project Ideas' },
  { key: 'parts', to: '/app/parts', label: 'Top Parts' },
  { key: 'explore-brand', to: '/app/explore#brand', label: 'Explore by Brand' },
  { key: 'explore-theme', to: '/app/explore#theme', label: 'Explore by Theme' },
]

function activeTab(pathname: string, hash: string): TabKey | '' {
  if (pathname.startsWith('/app/search')) return 'search'
  if (pathname.startsWith('/app/build')) return 'build'
  if (pathname.startsWith('/app/projects')) return 'projects'
  if (pathname.startsWith('/app/parts')) return 'parts'
  if (pathname.startsWith('/app/explore')) {
    return hash === '#theme' ? 'explore-theme' : 'explore-brand'
  }
  return ''
}

export interface DiscoveryLayoutProps {
  children: ReactNode
}

export default function DiscoveryLayout({ children }: DiscoveryLayoutProps) {
  const location = useLocation()
  const active = activeTab(location.pathname, location.hash)

  return (
    <div className="discovery-page">
      <nav className="discovery-tabs" aria-label="Discovery">
        <div className="discovery-tabs-scroller">
          {tabs.map((t) => (
            <Link
              key={t.key}
              to={t.to}
              className={`discovery-tab${active === t.key ? ' is-active' : ''}`}
            >
              {t.label}
            </Link>
          ))}
        </div>
      </nav>

      <div className="discovery-body">{children}</div>
    </div>
  )
}
