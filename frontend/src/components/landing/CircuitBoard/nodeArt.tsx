import type { NodeAnim } from './boardData'

/** The per-category component simulations. Each art is a small decorative
 *  SVG (viewBox 0 0 72 44); its moving parts carry `na-*` classes whose
 *  keyframes live in circuitBoard.css and run only while the parent node
 *  is hovered/focused. Colors are token references only. */

const OledArt = () => (
  <svg viewBox="0 0 72 44" aria-hidden="true">
    <rect className="na-oled-screen" x="10" y="6" width="52" height="32" rx="2" />
    <clipPath id="na-oled-clip">
      <rect x="12" y="8" width="48" height="28" />
    </clipPath>
    <g clipPath="url(#na-oled-clip)">
      <path
        className="na-oled-wave"
        d="M-16 22 Q-9.5 10 -3 22 T10 22 T23 22 T36 22 T49 22 T62 22 T75 22 T88 22"
      />
    </g>
    <rect className="na-oled-pixel" x="55" y="10" width="3" height="3" />
  </svg>
)

const SensorArt = () => (
  <svg viewBox="0 0 72 44" aria-hidden="true">
    <circle className="na-sensor-dot" cx="36" cy="22" r="3.5" />
    <circle className="na-sensor-ring" cx="36" cy="22" r="9" />
    <circle className="na-sensor-ring na-sensor-ring--late" cx="36" cy="22" r="16" />
  </svg>
)

const MotorArt = () => (
  <svg viewBox="0 0 72 44" aria-hidden="true">
    <circle className="na-motor-housing" cx="36" cy="22" r="16" />
    <g className="na-motor-rotor">
      <circle className="na-motor-hub" cx="36" cy="22" r="3" />
      <path className="na-motor-blade" d="M36 22 L36 10" />
      <path className="na-motor-blade" d="M36 22 L46.4 28" />
      <path className="na-motor-blade" d="M36 22 L25.6 28" />
    </g>
  </svg>
)

const RfArt = () => (
  <svg viewBox="0 0 72 44" aria-hidden="true">
    <line className="na-rf-mast" x1="18" y1="36" x2="18" y2="16" />
    <circle className="na-rf-tip" cx="18" cy="14" r="2.5" />
    <path className="na-rf-arc" d="M23.1 7.9 A8 8 0 0 1 23.1 20.1" />
    <path className="na-rf-arc na-rf-arc--2" d="M27 3.3 A14 14 0 0 1 27 24.7" />
    <path className="na-rf-arc na-rf-arc--3" d="M29.6 0.4 A18 18 0 0 1 29.6 27.6" />
  </svg>
)

const PowerArt = () => (
  <svg viewBox="0 0 72 44" aria-hidden="true">
    <path className="na-power-ripple" d="M2 22 l4 -6 4 6 4 -6 4 6 4 -6 4 6" />
    <circle className="na-power-cap" cx="38" cy="22" r="10" />
    <path className="na-power-vent" d="M33 22 h10 M38 17 v10" />
    <circle className="na-power-ring" cx="38" cy="22" r="10" />
    <path className="na-power-dc" d="M50 22 H70" />
  </svg>
)

const PassivesArt = () => (
  <svg viewBox="0 0 72 44" aria-hidden="true">
    <path className="na-res-lead" d="M4 22 H20 M52 22 H68" />
    <rect className="na-res-body" x="20" y="14" width="32" height="16" rx="3" />
    <rect className="na-res-band na-res-band--1" x="26" y="14" width="4" height="16" />
    <rect className="na-res-band na-res-band--2" x="34" y="14" width="4" height="16" />
    <rect className="na-res-band na-res-band--3" x="42" y="14" width="4" height="16" />
  </svg>
)

const ARTS: Record<NodeAnim, () => JSX.Element> = {
  oled: OledArt,
  sensor: SensorArt,
  motor: MotorArt,
  rf: RfArt,
  power: PowerArt,
  passives: PassivesArt,
}

export default function NodeArt({ kind }: { kind: NodeAnim }) {
  const Art = ARTS[kind]
  return (
    <span className="board-node-art">
      <Art />
    </span>
  )
}
