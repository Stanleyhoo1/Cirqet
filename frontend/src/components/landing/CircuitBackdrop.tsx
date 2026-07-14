/** Decorative PCB-trace background for the hero. Traces are SVG paths with
 *  an animated dash that reads as signals flowing; vias are small circles.
 *  Faded out with a CSS mask so it never competes with the headline.
 *  Animation is disabled by the global reduced-motion rules in landing.css.
 *
 *  Split into three depth layers for the hero parallax (Landing writes
 *  --hp onto the hero via useScrollProgress; landing.css translates each
 *  layer at a different rate): deep = base traces, mid = vias + flow,
 *  near = silkscreen glyphs (part outlines, refdes, ruler). */
export default function CircuitBackdrop() {
  return (
    <div className="circuit-backdrop" aria-hidden="true">
      <svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMid slice">
        <g className="circuit-layer circuit-layer--deep">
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
        </g>
        <g className="circuit-layer circuit-layer--mid">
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
        </g>
        <g className="circuit-layer circuit-layer--near">
          <g className="circuit-silk">
            {/* Part outlines with pin-1 tick marks. */}
            <rect x="90" y="150" width="54" height="34" rx="3" />
            <line x1="90" y1="158" x2="98" y2="158" />
            <rect x="1050" y="140" width="42" height="42" rx="3" />
            <rect x="150" y="395" width="38" height="24" rx="3" />
            <rect x="1010" y="470" width="60" height="26" rx="3" />
            {/* Silkscreen designators. */}
            <text x="96" y="205">C7</text>
            <text x="1052" y="205">U9</text>
            <text x="152" y="440">R14</text>
            <text x="1012" y="516">J2</text>
            {/* Fab ruler, bottom-left. */}
            <line className="circuit-ruler" x1="80" y1="545" x2="280" y2="545" />
            <line x1="80" y1="539" x2="80" y2="551" />
            <line x1="180" y1="541" x2="180" y2="549" />
            <line x1="280" y1="539" x2="280" y2="551" />
            <text x="118" y="536">1000 MIL</text>
          </g>
        </g>
      </svg>
    </div>
  )
}
