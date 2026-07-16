import { useState } from 'react'
import { BOARD_NODES } from './boardData'
import TraceLayer from './TraceLayer'
import SpineTraces from './SpineTraces'
import McuModule from './McuModule'
import PeripheralNode from './PeripheralNode'
import './circuitBoard.css'

interface BoardSceneProps {
  /** When provided, nodes render as buttons that call this with the node id
   *  (used on the Explore page to scroll to a category) instead of linking
   *  into /explore. */
  onNodeSelect?: (id: string) => void
}

/** The hero flat-lay: a dark PCB with the MCU module at its center and the
 *  part categories mounted around it as breakout boards, joined by copper
 *  traces. Hover/focus on a node lights its trace and runs its component
 *  simulation; every node links into /explore, or (with onNodeSelect)
 *  acts as an in-page scroll trigger.
 *
 *  Desktop: nodes absolutely positioned over a shared-viewBox trace SVG.
 *  Mobile (<720px): MCU on top, nodes stacked, wire spine down the left. */
export default function BoardScene({ onNodeSelect }: BoardSceneProps = {}) {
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
      <McuModule onActivate={setActive} onSelect={onNodeSelect} />
      <ul className="board-nodes">
        {BOARD_NODES.map((node) => (
          <PeripheralNode
            key={node.id}
            node={node}
            onActivate={setActive}
            onSelect={onNodeSelect}
          />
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
