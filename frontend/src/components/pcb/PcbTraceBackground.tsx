import './pcb-trace-bg.css'

// Full-page PCB background — copper/gold traces with animated current pulses.
//
// Trace routes are hand-authored on a 1440x900 grid using PCB routing rules:
// orthogonal runs with 45° bends (every diagonal segment has |dx| === |dy|),
// and no two traces cross or pass within 25 units of each other (verified
// with a segment-intersection script; re-check if editing coordinates).
// Each path starts off-canvas at a board edge and terminates at a via, so the
// animated pulse reads as current flowing into the board. `end` is the via
// position; `dur`/`delay` desynchronize the pulses (negative delays start
// them mid-path on load).
type Trace = { d: string; end: [number, number]; dur: number; delay: number }

const TRACES: Trace[] = [
  // left edge
  { d: 'M -40 120 L 240 120 L 320 200 L 320 340', end: [320, 340], dur: 6.5, delay: -2.1 },
  { d: 'M -40 210 L 190 210 L 250 270 L 250 430 L 320 500', end: [320, 500], dur: 8, delay: -5.4 },
  { d: 'M -40 400 L 120 400 L 180 460 L 180 520', end: [180, 520], dur: 5.5, delay: -1.2 },
  { d: 'M -40 650 L 170 650 L 250 570 L 400 570', end: [400, 570], dur: 7, delay: -3.8 },
  // right edge
  { d: 'M 1480 110 L 1230 110 L 1150 190 L 1150 280', end: [1150, 280], dur: 7.5, delay: -0.6 },
  { d: 'M 1480 250 L 1290 250 L 1220 320 L 1060 320', end: [1060, 320], dur: 6, delay: -4.3 },
  { d: 'M 1480 410 L 1330 410 L 1280 460 L 1280 520', end: [1280, 520], dur: 5.5, delay: -2.8 },
  { d: 'M 1480 630 L 1270 630 L 1190 550 L 1190 440', end: [1190, 440], dur: 8.5, delay: -6.1 },
  // top edge
  { d: 'M 470 -40 L 470 90 L 410 150 L 410 250', end: [410, 250], dur: 6, delay: -3.2 },
  { d: 'M 990 -40 L 990 80 L 1050 140 L 1050 260', end: [1050, 260], dur: 6.5, delay: -1.7 },
  // bottom edge
  { d: 'M 130 940 L 130 770 L 190 710 L 190 670', end: [190, 670], dur: 7, delay: -4.9 },
  { d: 'M 270 940 L 270 830 L 330 770 L 330 680', end: [330, 680], dur: 5.5, delay: -0.9 },
  { d: 'M 620 940 L 620 810 L 700 730 L 850 730', end: [850, 730], dur: 7.5, delay: -2.5 },
  { d: 'M 1090 940 L 1090 820 L 1020 750 L 1020 650', end: [1020, 650], dur: 6, delay: -5.7 },
  { d: 'M 1320 940 L 1320 780 L 1250 710 L 1250 660', end: [1250, 660], dur: 8, delay: -3.4 },
]

export default function PcbTraceBackground() {
  return (
    <div className="pcb-trace-bg" aria-hidden="true">
      <svg viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
        {TRACES.map((t, i) => (
          <g key={i}>
            <path className="pcb-trace" d={t.d} />
            {/* pathLength normalizes every trace to 100 units so one dash
                pattern + keyframe works for all of them */}
            <path
              className="pcb-trace-pulse"
              d={t.d}
              pathLength={100}
              style={{ animationDuration: `${t.dur}s`, animationDelay: `${t.delay}s` }}
            />
            <circle className="pcb-via" cx={t.end[0]} cy={t.end[1]} r={4.5} />
          </g>
        ))}
      </svg>
    </div>
  )
}
