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

const anatomy = [
  {
    id: 'mcu',
    name: 'Microcontrollers (MCU)',
    desc: 'The brain of the board. Runs your code and talks to sensors.',
    use: 'Logic, control, communication',
    search: 'MCU ESP32 STM32 RP2040',
  },
  {
    id: 'capacitor',
    name: 'Capacitors',
    desc: 'Stores energy temporarily. Used to smooth out power spikes.',
    use: 'Decoupling, filtering, timing',
    search: 'Capacitor MLCC 100nF 10uF',
  },
  {
    id: 'resistor',
    name: 'Resistors',
    desc: 'Limits electrical current and divides voltages.',
    use: 'Pull-ups, voltage dividers, LED limits',
    search: 'Resistor SMD 10k 1k',
  },
  {
    id: 'diode',
    name: 'Diodes',
    desc: 'A one-way valve for electricity. Prevents reverse voltage.',
    use: 'Reverse polarity protection, flyback',
    search: 'Diode Schottky 1N4148 SS34',
  },
  {
    id: 'mosfet',
    name: 'MOSFETs',
    desc: 'An electronic switch controlled by voltage.',
    use: 'Switching high current loads, motors',
    search: 'MOSFET N-channel logic level',
  },
  {
    id: 'ldo',
    name: 'Voltage Regulators (LDO)',
    desc: 'Steps down voltage to a clean, stable level (e.g., 5V to 3.3V).',
    use: 'Powering MCUs and sensors',
    search: 'LDO regulator 3.3v',
  },
]

const starterKits = [
  {
    id: 'kit-esp32',
    name: 'The ESP32 Wi-Fi Base',
    desc: 'Everything you need to build a connected smart device.',
    parts: 'ESP32-WROOM, 3.3V LDO, 10k pull-ups, 10uF caps, USB-to-UART',
    search: 'ESP32-WROOM AMS1117-3.3 CH340C 10k resistor 10uF capacitor',
  },
  {
    id: 'kit-motor',
    name: 'Basic Motor Control',
    desc: 'Drive a DC motor safely from a microcontroller.',
    parts: 'N-Channel MOSFET, Flyback Diode, 10k pull-down, 100R gate resistor',
    search: 'N-channel logic mosfet 1N5819 diode 10k resistor 100R resistor',
  },
]

const glossary = [
  { term: 'SMD / SMT', def: 'Surface Mount Device / Technology. Components soldered flat on the PCB.' },
  { term: 'THT', def: 'Through-Hole Technology. Components with legs that go through holes in the PCB.' },
  { term: '0402, 0603, 0805', def: 'Standard SMD sizes. 0402 is tiny (1x0.5mm), 0603 is standard, 0805 is easy to hand-solder.' },
  { term: 'I2C', def: 'A 2-wire communication protocol (SDA, SCL) perfect for connecting multiple sensors.' },
  { term: 'SPI', def: 'A 4-wire communication protocol. Much faster than I2C, used for displays and SD cards.' },
  { term: 'UART', def: 'Standard serial communication (TX/RX). Used for debugging and GPS modules.' },
]

export default function Explore() {
  const navigate = useNavigate()
  const location = useLocation()
  const brandRef = useRef<HTMLElement | null>(null)
  const themeRef = useRef<HTMLElement | null>(null)
  const anatomyRef = useRef<HTMLElement | null>(null)

  // Scroll to the matching section when arriving with #hash in the URL.
  useEffect(() => {
    if (location.hash === '#theme' && themeRef.current) {
      themeRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
    } else if (location.hash === '#brand' && brandRef.current) {
      brandRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
    } else if (location.hash === '#anatomy' && anatomyRef.current) {
      anatomyRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [location.hash])

  const goToSearch = (q: string) => {
    navigate(`/app/search?q=${encodeURIComponent(q)}`)
  }

  return (
    <DiscoveryLayout>
      <header className="discovery-page-header">
        <p className="discovery-page-eyebrow">Explore & Learn</p>
        <h1 className="discovery-page-title">Hardware building blocks.</h1>
        <p className="discovery-page-sub">
          Learn the basics of component anatomy, find starter kits for your next PCB, or browse by brand and theme.
        </p>
      </header>

      <section className="explore-section" id="anatomy" ref={anatomyRef}>
        <div className="explore-section-head">
          <div>
            <h2 className="explore-section-title">Component Anatomy</h2>
            <p className="explore-section-sub">
              Quick reference for what components do and when to use them.
            </p>
          </div>
        </div>
        <div className="theme-grid anatomy-grid">
          {anatomy.map((item) => (
            <div key={item.id} className="theme-card anatomy-card">
              <h3 className="theme-name">{item.name}</h3>
              <p className="theme-desc"><strong>What it is:</strong> {item.desc}</p>
              <p className="theme-desc"><strong>Use for:</strong> {item.use}</p>
              <button className="anatomy-btn" onClick={() => goToSearch(item.search)}>
                Shop {item.name} →
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="explore-section" id="starter-kits">
        <div className="explore-section-head">
          <div>
            <h2 className="explore-section-title">Starter Kits</h2>
            <p className="explore-section-sub">
              Pre-filled searches for the standard parts you need to build common circuits.
            </p>
          </div>
        </div>
        <div className="starter-grid">
          {starterKits.map((kit) => (
            <div key={kit.id} className="theme-card kit-card" onClick={() => goToSearch(kit.search)}>
              <h3 className="theme-name">{kit.name}</h3>
              <p className="theme-desc">{kit.desc}</p>
              <p className="kit-parts"><strong>Includes:</strong> {kit.parts}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="explore-section" id="glossary">
        <div className="explore-section-head">
          <div>
            <h2 className="explore-section-title">Quick Glossary</h2>
            <p className="explore-section-sub">
              Decoding the jargon of electronics.
            </p>
          </div>
        </div>
        <div className="glossary-grid">
          {glossary.map((g) => (
            <div key={g.term} className="glossary-item">
              <span className="glossary-term">{g.term}</span>
              <span className="glossary-def">{g.def}</span>
            </div>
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
    </DiscoveryLayout>
  )
}
