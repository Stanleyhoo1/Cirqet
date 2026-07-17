import { CURATED_SHELVES } from '../../../explore/curatedShelves'

/** Which micro-animation a peripheral node plays on hover/focus. */
export type NodeAnim = 'oled' | 'sensor' | 'motor' | 'rf' | 'power' | 'passives'

export interface BoardNode {
  /** CuratedShelf id — the search term is resolved from the shelf config. */
  id: string
  /** Short display label (silkscreen legend). */
  label: string
  /** Reference-designator flavor text: U2, PS1, ANT1… */
  refdes: string
  anim: NodeAnim
  /** Node center in board viewBox units (0 0 1080 640). */
  x: number
  y: number
  searchTerm: string
}

/* The board coordinate system. TraceLayer paths, node positions, and the
 * CSS percentage placement all derive from this one viewBox. */
export const BOARD_W = 1080
export const BOARD_H = 640

/* Node card footprint in viewBox units (converted to % by BoardScene). */
export const NODE_W = 200
export const NODE_H = 116

/* MCU module footprint, centered on the board. */
export const MCU_W = 220
export const MCU_H = 260
export const MCU_X = (BOARD_W - MCU_W) / 2 // 430
export const MCU_Y = (BOARD_H - MCU_H) / 2 // 190

function term(id: string): string {
  const shelf = CURATED_SHELVES.find((s) => s.id === id)
  if (!shelf) throw new Error(`boardData: no curated shelf with id "${id}"`)
  return shelf.searchTerm
}

export const MCU_NODE = {
  id: 'microcontrollers',
  label: 'Microcontrollers',
  refdes: 'U1',
  searchTerm: term('microcontrollers'),
}

export const BOARD_NODES: BoardNode[] = [
  {
    id: 'sensors',
    label: 'Sensors',
    refdes: 'U2',
    anim: 'sensor',
    x: 150,
    y: 130,
    searchTerm: term('sensors'),
  },
  {
    id: 'power',
    label: 'Power & Regulation',
    refdes: 'PS1',
    anim: 'power',
    x: 120,
    y: 320,
    searchTerm: term('power'),
  },
  {
    id: 'passives',
    label: 'Passives',
    refdes: 'R1',
    anim: 'passives',
    x: 150,
    y: 510,
    searchTerm: term('passives'),
  },
  {
    id: 'wireless',
    label: 'Wireless & RF',
    refdes: 'ANT1',
    anim: 'rf',
    x: 930,
    y: 130,
    searchTerm: term('wireless'),
  },
  {
    id: 'displays',
    label: 'Displays & Lighting',
    refdes: 'DS1',
    anim: 'oled',
    x: 960,
    y: 320,
    searchTerm: term('displays'),
  },
  {
    id: 'motors',
    label: 'Motors & Robotics',
    refdes: 'M1',
    anim: 'motor',
    x: 930,
    y: 510,
    searchTerm: term('motors'),
  },
]

/** Hand-routed trace paths, MCU pin → node edge, in board viewBox units.
 *  Orthogonal runs joined by 45° bends — the same routing idiom as a real
 *  two-layer board (and CircuitBackdrop). Paths START at the MCU so the
 *  dash-flow animation reads as data flowing outward to the peripheral. */
export const TRACES: Record<string, string> = {
  sensors: 'M430 250 H370 L335 215 V165 L300 130 H250',
  power: 'M430 320 H220',
  passives: 'M430 390 H370 L335 425 V475 L300 510 H250',
  wireless: 'M650 250 H710 L745 215 V165 L780 130 H830',
  displays: 'M650 320 H860',
  motors: 'M650 390 H710 L745 425 V475 L780 510 H830',
}

/** Via positions (drilled at trace bends). */
export const VIAS: Array<[number, number]> = [
  [335, 215],
  [335, 425],
  [745, 215],
  [745, 425],
  [325, 320],
  [755, 320],
]
