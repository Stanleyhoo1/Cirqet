import { ReactNode, useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import DiscoveryLayout from '../layouts/DiscoveryLayout'
import './explore.css'

const stroke = {
  fill: 'none' as const,
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
}

const WatchIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <rect x="6" y="6" width="12" height="12" rx="3" />
    <path d="M9 6V3h6v3" />
    <path d="M9 18v3h6v-3" />
    <path d="M12 10v3l2 1" />
  </svg>
)
const RobotIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <rect x="4" y="8" width="16" height="11" rx="3" />
    <circle cx="9" cy="13" r="1.4" />
    <circle cx="15" cy="13" r="1.4" />
    <path d="M12 4v4" />
    <circle cx="12" cy="3" r="1" />
  </svg>
)
const CloudIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M7 19a4 4 0 1 1 1.2-7.83A6 6 0 0 1 19 13a3 3 0 0 1 0 6Z" />
  </svg>
)
const FactoryIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M3 21V10l5 4V10l5 4V8l5 4v9z" />
    <path d="M3 21h18" />
  </svg>
)
const AudioIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M3 12h2l3-7 4 14 3-9 2 5h4" />
  </svg>
)
const SchoolIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="m3 10 9-5 9 5-9 5z" />
    <path d="M7 12v5a5 5 0 0 0 10 0v-5" />
  </svg>
)

const brands = [
  'Texas Instruments',
  'Nordic Semiconductor',
  'STMicroelectronics',
  'Microchip',
  'NXP',
  'Espressif',
  'Bosch Sensortec',
  'Analog Devices',
  'Maxim Integrated',
  'Renesas',
  'Murata',
  'TDK',
  'Onsemi',
  'Diodes Inc',
  'Vishay',
]

interface Theme {
  id: string
  name: string
  description: string
  icon: ReactNode
  searchQuery: string
}

const themes: Theme[] = [
  {
    id: 'wearables',
    name: 'Wearables',
    description: 'Ultra-low-power MCUs, compact sensors, and battery-safe charging paths.',
    icon: <WatchIcon />,
    searchQuery: 'wearable BLE low-power MCU coin cell',
  },
  {
    id: 'robotics',
    name: 'Robotics',
    description: 'Motor drivers, current sensing, and robust power delivery for motion systems.',
    icon: <RobotIcon />,
    searchQuery: 'motor driver current sense IMU encoder',
  },
  {
    id: 'iot',
    name: 'IoT Monitoring',
    description: 'Connectivity modules and environmental sensors for remote telemetry.',
    icon: <CloudIcon />,
    searchQuery: 'IoT environmental sensor LoRa Wi-Fi',
  },
  {
    id: 'industrial',
    name: 'Industrial Controls',
    description: 'Isolation, protection, and reliable interfaces for noisy environments.',
    icon: <FactoryIcon />,
    searchQuery: 'industrial isolated RS-485 24V protection',
  },
  {
    id: 'audio',
    name: 'Audio + DSP',
    description: 'Low-noise codecs, amplifiers, and processing components for signal paths.',
    icon: <AudioIcon />,
    searchQuery: 'audio codec class-D amplifier op-amp',
  },
  {
    id: 'education',
    name: 'Education Kits',
    description: 'Beginner-friendly modules with clear availability and easy integration.',
    icon: <SchoolIcon />,
    searchQuery: 'education kit Arduino sensor breakout',
  },
]

export default function Explore() {
  const navigate = useNavigate()
  const location = useLocation()
  const brandRef = useRef<HTMLElement | null>(null)
  const themeRef = useRef<HTMLElement | null>(null)

  // Scroll to the matching section when arriving with #brand or #theme in the URL.
  useEffect(() => {
    if (location.hash === '#theme' && themeRef.current) {
      themeRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
    } else if (location.hash === '#brand' && brandRef.current) {
      brandRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [location.hash])

  const goToSearch = (q: string) => {
    navigate(`/app/search?q=${encodeURIComponent(q)}`)
  }

  return (
    <DiscoveryLayout>
      <header className="discovery-page-header">
        <p className="discovery-page-eyebrow">Explore</p>
        <h1 className="discovery-page-title">Browse parts by brand or by build theme.</h1>
        <p className="discovery-page-sub">
          Choose a manufacturer ecosystem you trust, or pick a use case to start from a tailored set of components.
        </p>
      </header>

      <section className="explore-section" id="brand" ref={brandRef} aria-labelledby="brand-title">
        <div className="explore-section-head">
          <div>
            <h2 id="brand-title" className="explore-section-title">By Brand</h2>
            <p className="explore-section-sub">
              Click a manufacturer to filter search to that ecosystem.
            </p>
          </div>
        </div>
        <div className="brand-cloud" role="list">
          {brands.map((b) => (
            <button
              key={b}
              type="button"
              className="brand-tag"
              onClick={() => goToSearch(b)}
              role="listitem"
              aria-label={`Search for parts by ${b}`}
            >
              {b}
            </button>
          ))}
        </div>
      </section>

      <section className="explore-section" id="theme" ref={themeRef} aria-labelledby="theme-title">
        <div className="explore-section-head">
          <div>
            <h2 id="theme-title" className="explore-section-title">By Theme</h2>
            <p className="explore-section-sub">
              Pick a use case and we'll pre-fill the search with the right keywords.
            </p>
          </div>
        </div>
        <div className="theme-grid">
          {themes.map((t) => (
            <button
              key={t.id}
              type="button"
              className="theme-card"
              onClick={() => goToSearch(t.searchQuery)}
              aria-label={`Explore ${t.name} parts`}
            >
              <span className="theme-icon" aria-hidden="true">{t.icon}</span>
              <h3 className="theme-name">{t.name}</h3>
              <p className="theme-desc">{t.description}</p>
            </button>
          ))}
        </div>
      </section>
    </DiscoveryLayout>
  )
}
