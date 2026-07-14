import { BOARD_W, BOARD_H, BOARD_NODES, TRACES, VIAS } from './boardData'

/** Desktop copper layer: one SVG stretched 1:1 over the board scene so its
 *  viewBox units map exactly onto the HTML nodes' percentage positions.
 *  Pure decoration — the interactive elements are the HTML links above it.
 *
 *  Each route is three stacked paths sharing one `d`:
 *    .board-trace        always-visible copper route
 *    .board-trace-under  wide soft underlay, fades in when the node is active
 *    .board-trace-flow   dash "signal" that flows MCU → node when active
 *  `pathLength={300}` normalizes every route so one keyframe drives all six. */
export default function TraceLayer() {
  return (
    <svg
      className="board-copper"
      viewBox={`0 0 ${BOARD_W} ${BOARD_H}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <g>
        {BOARD_NODES.map((n) => (
          <path key={n.id} className="board-trace-under" data-node={n.id} d={TRACES[n.id]} />
        ))}
        {BOARD_NODES.map((n) => (
          <path key={n.id} className="board-trace" data-node={n.id} d={TRACES[n.id]} />
        ))}
        {BOARD_NODES.map((n) => (
          <path
            key={n.id}
            className="board-trace-flow"
            data-node={n.id}
            d={TRACES[n.id]}
            pathLength={300}
          />
        ))}
      </g>
      <g className="board-vias">
        {VIAS.map(([cx, cy]) => (
          <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={5} />
        ))}
      </g>
    </svg>
  )
}
