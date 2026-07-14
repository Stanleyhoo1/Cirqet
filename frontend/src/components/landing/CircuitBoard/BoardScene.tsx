import { useState } from 'react'
import { BOARD_NODES } from './boardData'
import TraceLayer from './TraceLayer'
import SpineTraces from './SpineTraces'
import McuModule from './McuModule'
import PeripheralNode from './PeripheralNode'
import './circuitBoard.css'

/** The hero flat-lay: a dark PCB with the MCU module at its center and the
 *  part categories mounted around it as breakout boards, joined by copper
 *  traces. Hover/focus on a node lights its trace and runs its component
 *  simulation; every node is a plain link into /app/explore.
 *
 *  Desktop: nodes absolutely positioned over a shared-viewBox trace SVG.
 *  Mobile (<720px): MCU on top, nodes stacked, wire spine down the left. */
export default function BoardScene() {
  const [active, setActive] = useState<string | null>(null)

  return (
    <div
      className="board-scene"
      data-active={active ?? undefined}
      role="group"
      aria-label="Browse part categories"
    >
      <TraceLayer />
      <SpineTraces />
      <McuModule onActivate={setActive} />
      <ul className="board-nodes">
        {BOARD_NODES.map((node) => (
          <PeripheralNode key={node.id} node={node} onActivate={setActive} />
        ))}
      </ul>
      <span className="board-corner board-corner--tl" aria-hidden="true" />
      <span className="board-corner board-corner--tr" aria-hidden="true" />
      <span className="board-corner board-corner--bl" aria-hidden="true" />
      <span className="board-corner board-corner--br" aria-hidden="true" />
      <span className="board-fab-legend" aria-hidden="true">
        cirqet.dev-kit · fr-4 · 2-layer
      </span>
    </div>
  )
}
