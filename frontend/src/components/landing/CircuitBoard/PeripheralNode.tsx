import { Link } from 'react-router-dom'
import type { CSSProperties } from 'react'
import type { BoardNode } from './boardData'
import { BOARD_W, BOARD_H } from './boardData'
import NodeArt from './nodeArt'

interface Props {
  node: BoardNode
  onActivate: (id: string | null) => void
}

/** One peripheral breakout board: a real link styled as a small dark PCB
 *  (mounting holes, refdes silkscreen, component art, label strip).
 *  Positioned on desktop by percentages derived from the shared viewBox. */
export default function PeripheralNode({ node, onActivate }: Props) {
  const style = {
    '--nx': `${((node.x / BOARD_W) * 100).toFixed(3)}%`,
    '--ny': `${((node.y / BOARD_H) * 100).toFixed(3)}%`,
  } as CSSProperties

  return (
    <li className="board-node-slot" style={style}>
      <Link
        to={`/app/explore?q=${encodeURIComponent(node.searchTerm)}`}
        className="board-node"
        data-node={node.id}
        onMouseEnter={() => onActivate(node.id)}
        onMouseLeave={() => onActivate(null)}
        onFocus={() => onActivate(node.id)}
        onBlur={() => onActivate(null)}
      >
        <span className="board-node-refdes">{node.refdes}</span>
        <NodeArt kind={node.anim} />
        <span className="board-node-label">{node.label}</span>
      </Link>
    </li>
  )
}
