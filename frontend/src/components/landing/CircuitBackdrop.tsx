/** Decorative PCB-trace background for the hero. Traces are SVG paths with
 *  an animated dash that reads as signals flowing; vias are small circles.
 *  Faded out with a CSS mask so it never competes with the headline.
 *  Animation is disabled by the global reduced-motion rules in landing.css. */
export default function CircuitBackdrop() {
  return (
    <div className="circuit-backdrop" aria-hidden="true">
      <svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMid slice">
        <g className="circuit-traces">
          <path d="M-20 120 H 280 L 340 180 H 560" />
          <path d="M-20 300 H 180 L 240 240 H 420 L 480 300 H 660" />
          <path d="M1220 90 H 920 L 860 150 H 700" />
          <path d="M1220 260 H 1040 L 980 320 H 800 L 740 260" />
          <path d="M1220 460 H 960 L 900 400 H 760" />
          <path d="M-20 480 H 240 L 300 420 H 500 L 560 480 H 680" />
          <path d="M120 -20 V 80 L 180 140 V 260" />
          <path d="M1080 620 V 520 L 1020 460 V 380" />
        </g>
        <g className="circuit-traces circuit-traces--flow">
          <path d="M-20 120 H 280 L 340 180 H 560" />
          <path d="M1220 260 H 1040 L 980 320 H 800 L 740 260" />
          <path d="M-20 480 H 240 L 300 420 H 500 L 560 480 H 680" />
        </g>
        <g className="circuit-vias">
          <circle cx="560" cy="180" r="5" />
          <circle cx="660" cy="300" r="5" />
          <circle cx="700" cy="150" r="5" />
          <circle cx="740" cy="260" r="5" />
          <circle cx="760" cy="400" r="5" />
          <circle cx="680" cy="480" r="5" />
          <circle cx="180" cy="260" r="5" />
          <circle cx="1020" cy="380" r="5" />
        </g>
      </svg>
    </div>
  )
}
