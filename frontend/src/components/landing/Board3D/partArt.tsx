import type { PartKind } from './boardParts'

/** Component-accurate top faces — one fully-shaded SVG per part kind,
 *  drawn from the real parts (WROOM castellations + meander antenna,
 *  BME280 LGA lid, TP4056 module circuit, e-ink film, …). Materials come
 *  from the neutral --cmp-* primitives in tokens.css; SVG gradients give
 *  the metal/plastic shading CSS backgrounds can't. Decorative only. */

const GOLD = 'var(--cmp-gold)'
const EPOXY = 'var(--cmp-epoxy)'
const CERAMIC = 'var(--cmp-ceramic)'
const drk = (pct: number) => `color-mix(in srgb, var(--cmp-epoxy) ${pct}%, transparent)`

/* Reusable gradient stop styles (stop-color must go through CSS `style`
 * for var() support). */
const stop = (color: string, opacity?: number) =>
  ({ stopColor: color, stopOpacity: opacity ?? 1 }) as React.CSSProperties

function MetalDefs({ id, vertical = true }: { id: string; vertical?: boolean }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2={vertical ? '0' : '1'} y2={vertical ? '1' : '0'}>
        <stop offset="0" style={stop('var(--cmp-silver)')} />
        <stop offset="0.28" style={stop('var(--cmp-steel)')} />
        <stop offset="0.45" style={stop('var(--cmp-silver)')} />
        <stop offset="0.72" style={stop('var(--cmp-steel)')} />
        <stop offset="1" style={stop('var(--cmp-steel-dark)')} />
      </linearGradient>
    </defs>
  )
}

/* Laser-etched 2D data-matrix pattern (decorative): solid finder on the
 * left + bottom edges, alternating timing on the top + right, pseudo-random
 * interior — the "tell" of a real RF-module lid marking. */
const DATAMATRIX = [
  '10101010',
  '11001011',
  '10110001',
  '11010111',
  '10011001',
  '11101101',
  '10010011',
  '11111111',
]

/** ESP32-S3-WROOM-1 (112×86): black module PCB, meander antenna, brushed
 *  shield with etched marking, castellated pads, pin-1 triangle. */
function McuArt() {
  const pads = Array.from({ length: 9 }, (_, i) => 21 + i * 7)
  const brush = Array.from({ length: 9 }, (_, i) => 27 + i * 5)
  const crimp = Array.from({ length: 9 }, (_, i) => 16 + i * 10)
  return (
    <svg className="b3d-art" viewBox="0 0 112 86" aria-hidden="true">
      <MetalDefs id="g-b3d-shield" />
      <defs>
        <linearGradient id="g-b3d-mcupcb" x1="0" y1="0" x2="0" y2="1">
          <stop
            offset="0"
            style={stop('color-mix(in srgb, var(--cmp-epoxy) 80%, var(--board-mask))')}
          />
          <stop offset="1" style={stop('var(--board-mask)')} />
        </linearGradient>
      </defs>
      {/* Module PCB. */}
      <rect x="0" y="0" width="112" height="86" rx="4" fill="url(#g-b3d-mcupcb)" />
      {/* Meander inverted-F antenna. */}
      <path
        d="M12 14 V6 H24 V14 H32 V6 H44 V14 H52 V6 H64 V14 H72 V6 H82 V14"
        fill="none"
        stroke={GOLD}
        strokeWidth="2.6"
      />
      <rect x="10" y="14" width="74" height="2.2" fill={GOLD} />
      {/* RF shield can. */}
      <rect x="10" y="21" width="92" height="52" rx="3" fill="url(#g-b3d-shield)" />
      {/* Brushed-metal micro-lines across the lid. */}
      <g stroke="var(--cmp-steel-dark)" strokeWidth="0.4" opacity="0.16">
        {brush.map((y) => (
          <line key={y} x1="13" y1={y} x2="99" y2={y} />
        ))}
      </g>
      {/* Rolled-edge crimp dimples where the lid is tacked to the frame. */}
      {crimp.map((x) => (
        <g key={x}>
          <circle cx={x} cy="24" r="0.9" fill="var(--cmp-steel-dark)" opacity="0.7" />
          <circle cx={x} cy="70" r="0.9" fill="var(--cmp-steel-dark)" opacity="0.7" />
        </g>
      ))}
      <rect
        x="10"
        y="21"
        width="92"
        height="52"
        rx="3"
        fill="none"
        stroke="var(--cmp-silver)"
        strokeWidth="1"
        opacity="0.8"
      />
      <rect
        x="12"
        y="23"
        width="88"
        height="48"
        rx="2"
        fill="none"
        stroke="var(--cmp-steel-dark)"
        strokeWidth="0.8"
        opacity="0.55"
      />
      {/* Manufacturer logo + generic etched marking (no real part number). */}
      <rect
        x="17"
        y="27"
        width="11"
        height="11"
        rx="2"
        fill="none"
        stroke={drk(80)}
        strokeWidth="1.3"
      />
      <path d="M19.5 35.5 Q22.5 27.5 25.5 35.5" fill="none" stroke={drk(80)} strokeWidth="1.2" />
      <text x="52" y="45" textAnchor="middle" className="b3d-etch">
        CIRQET
      </text>
      <text x="52" y="54" textAnchor="middle" className="b3d-etch b3d-etch--sub">
        WIFI · BT LE
      </text>
      {/* Laser-etched data-matrix code. */}
      <g fill={drk(78)}>
        {DATAMATRIX.flatMap((row, r) =>
          row
            .split('')
            .map((b, c) =>
              b === '1' ? (
                <rect
                  key={`${r}-${c}`}
                  x={85 + c * 1.5}
                  y={26 + r * 1.5}
                  width="1.5"
                  height="1.5"
                />
              ) : null,
            ),
        )}
      </g>
      {/* Certification marks. */}
      <g fill={drk(50)}>
        <rect x="34" y="63" width="7" height="4.5" rx="0.8" />
        <rect x="44" y="63" width="9" height="4.5" rx="0.8" />
        <rect x="56" y="63" width="6" height="4.5" rx="0.8" />
      </g>
      {/* Status LED on the module PCB. */}
      <rect x="94" y="8" width="6" height="4.5" rx="1" fill="var(--led-green)" />
      {/* Castellated half-hole pads. */}
      {pads.map((y) => (
        <g key={y}>
          <rect x="-1.5" y={y} width="6.5" height="4.6" rx="2.2" fill={GOLD} />
          <rect x="107" y={y} width="6.5" height="4.6" rx="2.2" fill={GOLD} />
          <circle cx="2" cy={y + 2.3} r="1.2" fill="var(--board-mask)" />
          <circle cx="110" cy={y + 2.3} r="1.2" fill="var(--board-mask)" />
        </g>
      ))}
      {Array.from({ length: 7 }, (_, i) => 24 + i * 10).map((x) => (
        <rect key={x} x={x} y="81.5" width="5" height="6" rx="2.2" fill={GOLD} />
      ))}
      {/* Pin-1 triangle. */}
      <path d="M7 74 l6 0 l-6 6 z" fill="var(--board-silk)" opacity="0.9" />
    </svg>
  )
}

/** 2.9" e-ink (152×112): dark glass bezel, paper film with a weather
 *  readout, source-driver bond strip with contact fingers. */
function EinkArt() {
  const rays = Array.from({ length: 8 }, (_, i) => (i / 8) * Math.PI * 2)
  return (
    <svg className="b3d-art" viewBox="0 0 152 112" aria-hidden="true">
      <defs>
        <linearGradient id="g-b3d-paper" x1="0" y1="0" x2="0.25" y2="1">
          <stop offset="0" style={stop('var(--cmp-ceramic)')} />
          <stop
            offset="0.6"
            style={stop('color-mix(in srgb, var(--cmp-ceramic) 88%, var(--cmp-steel))')}
          />
          <stop
            offset="1"
            style={stop('color-mix(in srgb, var(--cmp-ceramic) 94%, var(--cmp-steel))')}
          />
        </linearGradient>
        <linearGradient id="g-b3d-glass" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={stop('var(--cmp-silver)', 0.28)} />
          <stop offset="0.45" style={stop('var(--cmp-silver)', 0)} />
        </linearGradient>
      </defs>
      {/* Glass/bezel. */}
      <rect x="0" y="0" width="152" height="112" rx="4" fill={EPOXY} />
      <rect
        x="1.5"
        y="1.5"
        width="149"
        height="109"
        rx="3"
        fill="none"
        stroke="var(--cmp-steel-dark)"
        strokeWidth="0.8"
        opacity="0.5"
      />
      {/* Paper film + active-area frame. */}
      <rect x="7" y="7" width="138" height="88" rx="1.5" fill="url(#g-b3d-paper)" />
      <rect
        x="10"
        y="10"
        width="132"
        height="82"
        rx="1"
        fill="none"
        stroke={drk(26)}
        strokeWidth="0.8"
      />
      {/* Status row: label + battery gauge. */}
      <text x="15" y="23" className="b3d-ink b3d-ink--tiny">
        WEATHER
      </text>
      <rect
        x="119"
        y="15"
        width="16"
        height="8"
        rx="1.5"
        fill="none"
        stroke={drk(70)}
        strokeWidth="1.1"
      />
      <rect x="135" y="17.2" width="2" height="3.6" rx="0.6" fill={drk(70)} />
      <rect x="121" y="17" width="9" height="4" fill={drk(70)} />
      {/* Big temperature + secondary readings. */}
      <text x="15" y="53" className="b3d-ink b3d-ink--big">
        23.4°
      </text>
      <text x="15" y="69" className="b3d-ink">
        HUM 41%
      </text>
      <text x="15" y="81" className="b3d-ink">
        1013 hPa
      </text>
      {/* Sun icon (circle + rays) — unambiguous weather glyph. */}
      <g stroke={drk(85)} strokeWidth="2" strokeLinecap="round">
        <circle cx="119" cy="50" r="9" fill={drk(16)} />
        {rays.map((a, i) => (
          <line
            key={i}
            x1={(119 + Math.cos(a) * 12).toFixed(1)}
            y1={(50 + Math.sin(a) * 12).toFixed(1)}
            x2={(119 + Math.cos(a) * 16).toFixed(1)}
            y2={(50 + Math.sin(a) * 16).toFixed(1)}
          />
        ))}
      </g>
      {/* Trend sparkline. */}
      <polyline
        points="15,89 30,85 45,87 60,81 75,84 90,78 105,82 120,75 135,79"
        fill="none"
        stroke={drk(65)}
        strokeWidth="1.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {/* Glass sheen (kept subtle so the print stays readable). */}
      <path d="M7 7 H145 L58 95 H7 Z" fill="url(#g-b3d-glass)" />
      {/* Source-driver bond strip + fingers. */}
      <rect x="7" y="96" width="138" height="8" rx="1" fill={drk(85)} />
      {Array.from({ length: 14 }, (_, i) => 13 + i * 9.6).map((x) => (
        <rect
          key={x}
          x={x}
          y="97.5"
          width="4.5"
          height="5"
          fill="var(--cmp-steel-dark)"
          opacity="0.8"
        />
      ))}
    </svg>
  )
}

/** BME280 (36×36): brushed metal lid on an epoxy base, LGA pads, inlet
 *  port with bore shadow, laser marks. */
function SensorArt() {
  return (
    <svg className="b3d-art" viewBox="0 0 36 36" aria-hidden="true">
      <defs>
        <radialGradient id="g-b3d-lid" cx="0.32" cy="0.28" r="1">
          <stop offset="0" style={stop('var(--cmp-silver)')} />
          <stop offset="0.55" style={stop('var(--cmp-steel)')} />
          <stop offset="1" style={stop('var(--cmp-steel-dark)')} />
        </radialGradient>
        <radialGradient id="g-b3d-lid-hi" cx="0.3" cy="0.26" r="0.55">
          <stop offset="0" style={stop('var(--cmp-silver)', 0.85)} />
          <stop offset="1" style={stop('var(--cmp-silver)', 0)} />
        </radialGradient>
      </defs>
      <rect x="0" y="0" width="36" height="36" rx="2" fill={EPOXY} />
      {/* Nickel-plated metal lid + specular highlight. */}
      <rect x="2.5" y="2.5" width="31" height="31" rx="1.5" fill="url(#g-b3d-lid)" />
      <rect x="2.5" y="2.5" width="31" height="31" rx="1.5" fill="url(#g-b3d-lid-hi)" />
      {/* Crimp seam of the lid onto the base. */}
      <rect
        x="4.6"
        y="4.6"
        width="26.8"
        height="26.8"
        rx="1"
        fill="none"
        stroke="var(--cmp-steel-dark)"
        strokeWidth="0.6"
        opacity="0.5"
      />
      <rect
        x="2.5"
        y="2.5"
        width="31"
        height="31"
        rx="1.5"
        fill="none"
        stroke="var(--cmp-steel-dark)"
        strokeWidth="0.7"
        opacity="0.6"
      />
      {/* Vent/inlet port with bore shadow + rim glint. */}
      <circle cx="11" cy="11" r="3.2" fill="var(--board-mask)" />
      <circle
        cx="11"
        cy="11"
        r="3.2"
        fill="none"
        stroke="var(--cmp-steel-dark)"
        strokeWidth="0.8"
      />
      <circle cx="10.1" cy="10.1" r="1.1" fill="var(--cmp-silver)" opacity="0.5" />
      {/* Laser marking. */}
      <rect x="8" y="21" width="18" height="1.5" fill={drk(60)} />
      <rect x="8" y="24.4" width="12" height="1.5" fill={drk(60)} />
      <rect x="8" y="27.8" width="15" height="1.5" fill={drk(60)} />
      {/* LGA pads. */}
      {[6, 15.5, 25].map((x) => (
        <g key={x}>
          <rect x={x} y="-1.2" width="5" height="3.4" rx="1" fill={GOLD} />
          <rect x={x} y="33.8" width="5" height="3.4" rx="1" fill={GOLD} />
        </g>
      ))}
      <rect x="-1.2" y="14" width="3.4" height="8" rx="1" fill={GOLD} />
      <rect x="33.8" y="14" width="3.4" height="8" rx="1" fill={GOLD} />
    </svg>
  )
}

/** TP4056 module (84×56): charger board — terminal pads, SOP-8 with
 *  gull-wing pins, DW01 + FET, passives, steel USB-C shell, LEDs. */
function ChargerArt() {
  return (
    <svg className="b3d-art" viewBox="0 0 84 56" aria-hidden="true">
      <MetalDefs id="g-b3d-usb" vertical={false} />
      {/* Board. */}
      <rect x="0" y="0" width="84" height="56" rx="4" fill="var(--board-mask-edge)" />
      {/* USB-C shell overhanging the right edge, with connector mouth + tongue. */}
      <rect x="70" y="18.5" width="3.5" height="4" rx="1" fill="var(--cmp-steel)" />
      <rect x="70" y="33.5" width="3.5" height="4" rx="1" fill="var(--cmp-steel)" />
      <rect x="72" y="17" width="17" height="22" rx="6" fill="url(#g-b3d-usb)" />
      <rect
        x="72"
        y="17"
        width="17"
        height="22"
        rx="6"
        fill="none"
        stroke="var(--cmp-steel-dark)"
        strokeWidth="0.8"
      />
      <rect x="82.5" y="20.5" width="7" height="15" rx="3.2" fill="var(--board-mask)" />
      <rect
        x="84.5"
        y="24.6"
        width="3.4"
        height="6.8"
        rx="1.5"
        fill="var(--cmp-steel-dark)"
        opacity="0.85"
      />
      {/* SOP-8 TP4056. */}
      <rect x="16" y="15" width="21" height="15" rx="1.5" fill={EPOXY} />
      <rect
        x="16.8"
        y="15.8"
        width="19.4"
        height="4"
        rx="1"
        fill="var(--cmp-steel-dark)"
        opacity="0.25"
      />
      {[18.5, 23.5, 28.5, 33].map((x) => (
        <g key={x}>
          <rect x={x} y="11.5" width="2.8" height="3.8" fill={GOLD} />
          <rect x={x} y="29.6" width="2.8" height="3.8" fill={GOLD} />
        </g>
      ))}
      <circle cx="19.5" cy="18.5" r="1.3" fill="var(--cmp-steel)" opacity="0.85" />
      {/* DW01 + FET protection pair (SOT-23). */}
      <rect x="16" y="40" width="9.5" height="7.5" rx="1" fill={EPOXY} />
      <rect x="31" y="40" width="12" height="7.5" rx="1" fill={EPOXY} />
      {[17.5, 21, 24.5].map((x) => (
        <rect key={x} x={x} y="47.2" width="2" height="2.4" fill={GOLD} />
      ))}
      {/* Passives. */}
      {[
        [48, 13],
        [48, 21],
        [48, 35],
      ].map(([x, y]) => (
        <g key={`${x}-${y}`}>
          <rect x={x} y={y} width="8" height="4" rx="0.8" fill={CERAMIC} />
          <rect x={x} y={y} width="1.8" height="4" fill="var(--cmp-steel)" />
          <rect x={x + 6.2} y={y} width="1.8" height="4" fill="var(--cmp-steel)" />
        </g>
      ))}
      {/* Status LEDs. */}
      <rect x="60" y="24" width="4.5" height="3.2" rx="0.8" fill="var(--led-green)" />
      <rect x="60" y="31" width="4.5" height="3.2" rx="0.8" fill="var(--led-amber)" />
      {/* Terminal pads: B+ B- OUT+ OUT-. */}
      {[7, 20, 34, 47].map((y) => (
        <g key={y}>
          <circle cx="6.5" cy={y} r="3.6" fill={GOLD} />
          <circle cx="6.5" cy={y} r="1.5" fill="var(--board-mask)" />
        </g>
      ))}
      {/* Silk text. */}
      <rect x="16" y="6" width="19" height="1.6" fill="var(--board-silk)" opacity="0.5" />
      <rect x="46" y="49" width="17" height="1.6" fill="var(--board-silk)" opacity="0.5" />
    </svg>
  )
}

/** Electrolytic can top (38×38): bright aluminum with K-vent score. */
function CapArt() {
  return (
    <svg className="b3d-art" viewBox="0 0 38 38" aria-hidden="true">
      <defs>
        <radialGradient id="g-b3d-alu" cx="0.34" cy="0.3" r="1">
          <stop offset="0" style={stop('var(--cmp-silver)')} />
          <stop offset="0.5" style={stop('var(--cmp-steel)')} />
          <stop offset="0.82" style={stop('var(--cmp-steel-dark)')} />
          <stop offset="1" style={stop('var(--cmp-steel)')} />
        </radialGradient>
      </defs>
      <circle cx="19" cy="19" r="19" fill="url(#g-b3d-alu)" />
      <circle
        cx="19"
        cy="19"
        r="18"
        fill="none"
        stroke="var(--cmp-steel-dark)"
        strokeWidth="0.8"
        opacity="0.6"
      />
      <circle
        cx="19"
        cy="19"
        r="13.5"
        fill="none"
        stroke="var(--cmp-steel-dark)"
        strokeWidth="0.7"
        opacity="0.45"
      />
      {/* K-vent score. */}
      <path
        d="M19 6 V32 M8 13 L30 25 M30 13 L8 25"
        stroke="var(--cmp-steel-dark)"
        strokeWidth="1.6"
        opacity="0.75"
        fill="none"
      />
    </svg>
  )
}

/** 32.768 kHz SMD crystal (28×14): steel can, end metallization. */
function CrystalArt() {
  return (
    <svg className="b3d-art" viewBox="0 0 28 14" aria-hidden="true">
      <MetalDefs id="g-b3d-xtal" />
      <rect x="3" y="0" width="22" height="14" rx="4" fill="url(#g-b3d-xtal)" />
      <rect x="0" y="1.5" width="4.5" height="11" rx="1.2" fill="var(--cmp-steel)" />
      <rect x="23.5" y="1.5" width="4.5" height="11" rx="1.2" fill="var(--cmp-steel)" />
      <rect x="9" y="6" width="11" height="1.5" fill={drk(55)} />
    </svg>
  )
}

/** 0805 resistor (20×10): tin terminals, ceramic body, resistive coat
 *  with "103" laser marking. */
function ResistorArt() {
  return (
    <svg className="b3d-art" viewBox="0 0 20 10" aria-hidden="true">
      <rect x="0" y="0" width="20" height="10" rx="1" fill={CERAMIC} />
      <rect x="0" y="0" width="4" height="10" rx="1" fill="var(--cmp-steel)" />
      <rect x="16" y="0" width="4" height="10" rx="1" fill="var(--cmp-steel)" />
      <rect x="5" y="1" width="10" height="8" fill={EPOXY} />
      {[7.4, 9.7, 12].map((x) => (
        <rect key={x} x={x} y="3" width="1.5" height="4" fill={CERAMIC} opacity="0.9" />
      ))}
    </svg>
  )
}

const ART: Partial<Record<PartKind, () => JSX.Element>> = {
  mcu: McuArt,
  sensor: SensorArt,
  charger: ChargerArt,
  eink: EinkArt,
  cap: CapArt,
  crystal: CrystalArt,
  resistor: ResistorArt,
}

export default function PartArt({ kind }: { kind: PartKind }) {
  const Art = ART[kind]
  return Art ? <Art /> : null
}
