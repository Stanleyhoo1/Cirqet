/** Mobile wire spine: a thin left-gutter SVG drawing the single bus that
 *  the stacked node rows tap into. The dash-flow runs top → bottom so the
 *  signal reads as flowing down the page from the MCU. Row taps are drawn
 *  by each row's ::before rule in circuitBoard.css. */
export default function SpineTraces() {
  return (
    <svg
      className="board-spine"
      viewBox="0 0 24 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path className="board-spine-bus" d="M12 0 V100" />
      <path className="board-spine-flow" d="M12 0 V100" pathLength={300} />
    </svg>
  )
}
