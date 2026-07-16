import { Link } from 'react-router-dom'
import { MCU_NODE } from './boardData'

/** The central microcontroller module — an ESP32-class castellated module
 *  seated in the middle of the board. Itself a link to the microcontroller
 *  category. Carries the one always-on animation on the board: the green
 *  status LED heartbeat. */
export default function McuModule({
  onActivate,
  onSelect,
}: {
  onActivate: (id: string | null) => void
  /** When set, the module is a button that calls this instead of navigating. */
  onSelect?: (id: string) => void
}) {
  const hoverProps = {
    onMouseEnter: () => onActivate(MCU_NODE.id),
    onMouseLeave: () => onActivate(null),
    onFocus: () => onActivate(MCU_NODE.id),
    onBlur: () => onActivate(null),
  }

  const inner = (
    <>
      <span className="board-mcu-pins board-mcu-pins--left" aria-hidden="true" />
      <span className="board-mcu-pins board-mcu-pins--right" aria-hidden="true" />
      <span className="board-mcu-body">
        <span className="board-mcu-head">
          <span className="board-mcu-refdes">{MCU_NODE.refdes}</span>
          <span className="board-mcu-led" aria-hidden="true" />
        </span>
        <span className="board-mcu-shield" aria-hidden="true">
          <span className="board-mcu-legend">CIRQET-1</span>
          <span className="board-mcu-legend board-mcu-legend--sub">REV A</span>
        </span>
        <span className="board-mcu-foot">
          <span className="board-mcu-xtal" aria-hidden="true" />
          <span className="board-mcu-label">{MCU_NODE.label}</span>
        </span>
      </span>
    </>
  )

  return onSelect ? (
    <button
      type="button"
      className="board-mcu"
      onClick={() => onSelect(MCU_NODE.id)}
      {...hoverProps}
    >
      {inner}
    </button>
  ) : (
    <Link
      to={`/explore?q=${encodeURIComponent(MCU_NODE.searchTerm)}`}
      className="board-mcu"
      {...hoverProps}
    >
      {inner}
    </Link>
  )
}
