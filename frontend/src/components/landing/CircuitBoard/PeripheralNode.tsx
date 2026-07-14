import { Link } from 'react-router-dom'
import type { CSSProperties } from 'react'
import type { BoardNode } from './boardData'
import { BOARD_W, BOARD_H } from './boardData'
import NodeArt from './nodeArt'

interface Props {
  node: BoardNode
  onActivate: (id: string | null) => void
  /** When set, the node is a button that calls this instead of navigating. */
  onSelect?: (id: string) => void
}

/** One peripheral breakout board: styled as a small dark PCB (mounting holes,
 *  refdes silkscreen, component art, label strip). Positioned on desktop by
 *  percentages derived from the shared viewBox. Renders as a link into
 *  /app/explore, or as an in-page scroll button when onSelect is provided. */
export default function PeripheralNode({ node, onActivate, onSelect }: Props) {
  const style = {
    '--nx': `${((node.x / BOARD_W) * 100).toFixed(3)}%`,
    '--ny': `${((node.y / BOARD_H) * 100).toFixed(3)}%`,
  } as CSSProperties

  const hoverProps = {
    onMouseEnter: () => onActivate(node.id),
    onMouseLeave: () => onActivate(null),
    onFocus: () => onActivate(node.id),
    onBlur: () => onActivate(null),
  }

  const inner = (
    <>
      <span className="board-node-refdes">{node.refdes}</span>
      <NodeArt kind={node.anim} />
      <span className="board-node-label">{node.label}</span>
    </>
  )

  return (
    <li className="board-node-slot" style={style}>
      {onSelect ? (
        <button
          type="button"
          className="board-node"
          data-node={node.id}
          onClick={() => onSelect(node.id)}
          {...hoverProps}
        >
          {inner}
        </button>
      ) : (
        <Link
          to={`/app/explore?q=${encodeURIComponent(node.searchTerm)}`}
          className="board-node"
          data-node={node.id}
          {...hoverProps}
        >
          {inner}
        </Link>
      )}
    </li>
  )
}
