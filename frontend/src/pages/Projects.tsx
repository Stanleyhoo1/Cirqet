import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import DiscoveryLayout from '../layouts/DiscoveryLayout'
import { Badge } from '../components/ui'
import './projects.css'

type Difficulty = 'Beginner' | 'Intermediate' | 'Advanced'
type Skill = 'beginner' | 'hobbyist' | 'engineer'

interface ProjectIdea {
  id: string
  title: string
  description: string
  fullDescription: string
  difficulty: Difficulty
  partCount: number
  tags: string[]
  /** What the Project Builder should run when "Find these parts" is clicked. */
  builderQuery: string
  /** Optional platform hint for the builder pre-fill. */
  platform?: string
  /** Optional power source hint for the builder pre-fill. */
  voltage?: string
}

const skillForDifficulty: Record<Difficulty, Skill> = {
  Beginner: 'beginner',
  Intermediate: 'hobbyist',
  Advanced: 'engineer',
}

const projects: ProjectIdea[] = [
  {
    id: 'greenhouse',
    title: 'Smart Greenhouse Monitor',
    description: 'Track soil moisture, temperature, and humidity with phone alerts.',
    fullDescription:
      'A battery- or solar-powered indoor/outdoor monitor that samples soil capacitance, ambient temperature, and humidity every few minutes. Wakes from deep sleep, transmits over BLE or Wi-Fi to a phone app, and sends push alerts on threshold breaches. Designed to last a growing season on a single battery.',
    difficulty: 'Beginner',
    partCount: 18,
    tags: ['BLE', 'Sensors', 'Battery'],
    builderQuery:
      'Smart greenhouse monitor: an indoor/outdoor sensor node that samples soil moisture (capacitive), ambient temperature, and humidity every few minutes; deep-sleeps between samples; transmits to a phone over BLE; alerts on threshold breaches; designed to last a growing season on a single battery.',
    platform: 'ESP32',
    voltage: 'Battery',
  },
  {
    id: 'bike-tracker',
    title: 'BLE Bike Tracker',
    description: 'Compact Bluetooth tracker with motion detection and battery reporting.',
    fullDescription:
      'A pocket-sized BLE tag that pairs with your phone, reports last-known location, and alerts when motion is detected outside a geofence. Uses an accelerometer to wake the radio only on movement, dramatically extending CR2032 battery life.',
    difficulty: 'Intermediate',
    partCount: 24,
    tags: ['BLE', 'Accelerometer', 'CR2032'],
    builderQuery:
      'A pocket-sized BLE tracker that pairs with a phone, reports last-known location, and uses an accelerometer-on-interrupt wake to extend CR2032 coin-cell life. Needs a BLE SoC, accelerometer, coin-cell holder, and minimal supporting passives.',
    platform: 'Custom PCB',
    voltage: 'Battery',
  },
  {
    id: 'air-quality',
    title: 'Desk Air Quality Node',
    description: 'Measure VOC, CO2 estimate, and PM with a tiny display + USB-C power.',
    fullDescription:
      'A USB-C powered desk sensor that displays VOC index, CO2 estimate, particulate matter, temperature, and humidity on a small OLED. Logs to MQTT for long-term trending and integrates with home automation.',
    difficulty: 'Intermediate',
    partCount: 22,
    tags: ['Air quality', 'OLED', 'USB-C', 'Wi-Fi'],
    builderQuery:
      'A USB-C powered desk air-quality monitor. Reads VOC index, CO2 estimate, PM2.5, temperature, and humidity. Drives a small OLED for live display and pushes telemetry to MQTT over Wi-Fi.',
    platform: 'ESP32',
    voltage: 'USB',
  },
  {
    id: 'solar-weather',
    title: 'Solar Weather Station',
    description: 'Low-power outdoor station with wind, rain, and ambient telemetry.',
    fullDescription:
      'An outdoor weatherproof station with anemometer, rain gauge, and ambient sensors. Solar-charged Li-ion power, LoRaWAN backhaul to a base station miles away, with weeks of autonomy in cloudy weather.',
    difficulty: 'Advanced',
    partCount: 31,
    tags: ['Solar', 'LoRa', 'Weather', 'Outdoor'],
    builderQuery:
      'An outdoor solar-powered weather station with anemometer, rain gauge, and ambient temperature/humidity/pressure sensors. Solar-charged Li-ion battery, LoRaWAN uplink to a base station miles away, must run for weeks in cloudy weather.',
    platform: 'STM32',
    voltage: 'Battery',
  },
  {
    id: 'motor-bench',
    title: 'Motor Driver Test Bench',
    description: 'Evaluate 5V and 12V drivers with current sensing + thermal feedback.',
    fullDescription:
      'A bench fixture for characterizing brushed and brushless motor drivers across PWM frequencies and supply rails. Onboard current sensing and thermistor reads stream over USB-CDC to a host plotter.',
    difficulty: 'Beginner',
    partCount: 16,
    tags: ['Motors', 'Power', 'Test'],
    builderQuery:
      'Bench fixture to characterize brushed and brushless motor drivers across PWM frequencies and 5V/12V supply rails. Includes shunt-based current sensing and thermistor temperature reads streamed over USB-CDC.',
    platform: 'Arduino',
    voltage: 'Wall adapter',
  },
  {
    id: 'data-logger',
    title: 'Portable Data Logger',
    description: 'Battery-powered logger for analog and digital sensors with SD export.',
    fullDescription:
      'A handheld logger with 4 analog channels, 4 digital inputs, an SD card slot, and a small e-ink display. USB-C charging, configurable sampling rates, CSV export.',
    difficulty: 'Intermediate',
    partCount: 20,
    tags: ['Logger', 'SD card', 'E-ink'],
    builderQuery:
      'Handheld portable data logger with 4 analog input channels, 4 digital inputs, an SD card slot for storage, and a small e-ink display. USB-C charging for the Li-ion battery, configurable sample rates, CSV export.',
    platform: 'STM32',
    voltage: 'Battery',
  },
]

const difficultyVariant = (d: Difficulty) =>
  d === 'Beginner' ? 'green' : d === 'Intermediate' ? 'blue' : 'orange'

export default function Projects() {
  const navigate = useNavigate()
  const [openProject, setOpenProject] = useState<ProjectIdea | null>(null)

  useEffect(() => {
    if (!openProject) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenProject(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openProject])

  const findParts = (project: ProjectIdea) => {
    setOpenProject(null)
    navigate('/app/build', {
      state: {
        prefill: {
          description: project.builderQuery,
          skill: skillForDifficulty[project.difficulty],
          platform: project.platform,
          voltage: project.voltage,
          autoSubmit: true,
        },
      },
    })
  }

  return (
    <DiscoveryLayout>
      <header className="discovery-page-header">
        <p className="discovery-page-eyebrow">Project Ideas</p>
        <h1 className="discovery-page-title">Build faster with proven hardware starters.</h1>
        <p className="discovery-page-sub">
          Pick a direction and start with an initial parts list, difficulty level, and estimated build scope.
        </p>
      </header>

      <div className="proj-grid">
        {projects.map((p) => (
          <button
            key={p.id}
            type="button"
            className="proj-card"
            onClick={() => setOpenProject(p)}
            aria-haspopup="dialog"
          >
            <div className="proj-card-row1">
              <h2 className="proj-card-title">{p.title}</h2>
              <Badge variant={difficultyVariant(p.difficulty)}>{p.difficulty}</Badge>
            </div>
            <p className="proj-card-desc">{p.description}</p>
            <div className="proj-card-meta">
              <span>{p.partCount} parts</span>
            </div>
            <div className="proj-card-tags">
              {p.tags.map((t) => (
                <span key={t} className="proj-tag">{t}</span>
              ))}
            </div>
          </button>
        ))}
      </div>

      {/* Slide-over */}
      <div
        className={`slideover-backdrop${openProject ? ' is-open' : ''}`}
        onClick={() => setOpenProject(null)}
        aria-hidden={!openProject}
      />
      <aside
        className={`slideover-panel${openProject ? ' is-open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={openProject ? `slide-title-${openProject.id}` : undefined}
        aria-hidden={!openProject}
      >
        {openProject ? (
          <>
            <header className="slideover-head">
              <div>
                <p className="slideover-eyebrow">Project</p>
                <h2 id={`slide-title-${openProject.id}`} className="slideover-title">
                  {openProject.title}
                </h2>
              </div>
              <button
                type="button"
                className="slideover-close"
                onClick={() => setOpenProject(null)}
                aria-label="Close panel"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6 18 18M18 6 6 18" />
                </svg>
              </button>
            </header>

            <div className="slideover-body">
              <div className="slideover-meta">
                <Badge variant={difficultyVariant(openProject.difficulty)}>{openProject.difficulty}</Badge>
                <span>{openProject.partCount} parts</span>
              </div>

              <p className="slideover-desc">{openProject.fullDescription}</p>

              <div>
                <p className="slideover-section-title">Tags</p>
                <div className="slideover-tags">
                  {openProject.tags.map((t) => (
                    <span key={t} className="proj-tag">{t}</span>
                  ))}
                </div>
              </div>
            </div>

            <footer className="slideover-foot">
              <button
                type="button"
                className="slideover-cta"
                onClick={() => findParts(openProject)}
              >
                Find these parts →
              </button>
            </footer>
          </>
        ) : null}
      </aside>
    </DiscoveryLayout>
  )
}
