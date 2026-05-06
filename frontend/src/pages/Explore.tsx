import { ReactNode, useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import DiscoveryLayout from '../layouts/DiscoveryLayout'
import './explore.css'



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
  const anatomyRef = useRef<HTMLElement | null>(null)

  // Scroll to the matching section when arriving with #hash in the URL.
  useEffect(() => {
    if (location.hash === '#anatomy' && anatomyRef.current) {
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
          Learn the basics of component anatomy, find starter kits for your next PCB, or decode standard terminology.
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
    </DiscoveryLayout>
  )
}
