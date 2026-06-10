import { useState } from 'react'

/** Infinite-scrolling strip of every supplier Cirqet searches. Logos live in
 *  frontend/public/images/suppliers/ and are rendered monochrome via a CSS
 *  filter so mismatched brand colors don't clash. Any logo that fails to
 *  load falls back to a styled text chip, so a missing file never leaves a
 *  hole in the strip. The track holds two copies of the list; CSS translates
 *  it by -50% and loops. Pauses on hover, static under reduced motion. */

/** `h` overrides the display height: square or stacked marks (TME, Farnell)
 *  need more height than wide wordmarks to read at the same visual weight. */
const SUPPLIERS: { name: string; file: string; h?: number }[] = [
  { name: 'Digi-Key', file: 'digikey.svg' },
  { name: 'Mouser', file: 'mouser.svg' },
  { name: 'Adafruit', file: 'adafruit.svg' },
  { name: 'SparkFun', file: 'sparkfun.svg' },
  { name: 'Seeed Studio', file: 'seeed-studio.png' },
  { name: 'Pololu', file: 'pololu.png' },
  { name: 'Farnell', file: 'farnell.png', h: 34 },
  { name: 'LCSC', file: 'lcsc.svg', h: 34 },
  { name: 'TME', file: 'tme.png', h: 44 },
  { name: 'RS Components', file: 'rs-components.svg' },
]

function SupplierLogo({ name, file, h }: { name: string; file: string; h?: number }) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <span className="marquee-chip">
        <span className="marquee-chip-dot" aria-hidden="true" />
        {name}
      </span>
    )
  }
  return (
    <img
      className="marquee-logo"
      src={`/images/suppliers/${file}`}
      alt={name}
      loading="lazy"
      style={h ? { height: h } : undefined}
      onError={() => setFailed(true)}
    />
  )
}

export default function SupplierMarquee() {
  return (
    <div className="marquee" role="list" aria-label="Suppliers searched by CirqetAI">
      <div className="marquee-fade marquee-fade--left" aria-hidden="true" />
      <div className="marquee-fade marquee-fade--right" aria-hidden="true" />
      <div className="marquee-track">
        {SUPPLIERS.map((s) => (
          <span key={s.name} className="marquee-item" role="listitem">
            <SupplierLogo {...s} />
          </span>
        ))}
        {/* Second copy makes the -50% translate loop seamless. */}
        {SUPPLIERS.map((s) => (
          <span key={`${s.name}-dup`} className="marquee-item" aria-hidden="true">
            <SupplierLogo {...s} />
          </span>
        ))}
      </div>
    </div>
  )
}
