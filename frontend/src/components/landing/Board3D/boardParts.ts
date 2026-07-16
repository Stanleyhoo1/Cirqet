/** Part placement + explosion data for the 3D teardown board.
 *  Coordinates are in board units (the world is a 480×320 px plane).
 *
 *  Explosion: each part has a normalized progress
 *    t = max(0, (--p − start) / (1 − start))
 *  and flies along its own vector — `lift` up off the board (+z) plus a
 *  lateral (`sx`, `sy`) scatter in board-plane coordinates radiating away
 *  from the board center, with a slight `rz` spin. Starts are deliberately
 *  late (≥ 0.24): the board dwells assembled for the first quarter of the
 *  scroll before coming apart. The static fallback (mobile / reduced
 *  motion) pins --p at 0.9, past every start.
 *
 *  Same fictional solar-weather-station build as the ExplodedView BOM. */

export type PartKind =
  'eink' | 'mcu' | 'sensor' | 'charger' | 'header' | 'cap' | 'crystal' | 'resistor'

export interface BoardPart {
  id: string
  refdes: string
  mpn: string
  price: string | null
  kind: PartKind
  /** Top-left position + footprint on the 480×320 board plane. */
  x: number
  y: number
  w: number
  h: number
  /** Component body height above the board (extrusion depth), px. */
  depth: number
  /** Explosion lift off the board (+z), px. */
  lift: number
  /** Lateral scatter in board-plane coordinates, px. */
  sx: number
  sy: number
  /** Spin while flying, deg. */
  rz: number
  /** --p threshold where this part starts moving. */
  start: number
  /** Which side its callout sits on (null = no callout). */
  callout: 'left' | 'right' | null
}

export const BOARD_W = 480
export const BOARD_H = 320

/** The static fallback progress (mobile <720px, prefers-reduced-motion).
 *  Must stay past every part's start (+ the callout reveal slope). */
export const STATIC_P = 0.9

export const PARTS: BoardPart[] = [
  {
    id: 'ds1',
    refdes: 'DS1',
    mpn: 'GDEY029T94',
    price: '$8.10',
    kind: 'eink',
    x: 28,
    y: 28,
    w: 152,
    h: 112,
    depth: 5,
    lift: 340,
    sx: -70,
    sy: -48,
    rz: -7,
    start: 0.24,
    callout: 'left',
  },
  {
    id: 'u1',
    refdes: 'U1',
    mpn: 'ESP32-S3-WROOM-1',
    price: '$4.20',
    kind: 'mcu',
    x: 212,
    y: 88,
    w: 112,
    h: 86,
    depth: 8,
    lift: 280,
    sx: 42,
    sy: -38,
    rz: 6,
    start: 0.3,
    callout: 'right',
  },
  {
    id: 'u2',
    refdes: 'U2',
    mpn: 'BME280',
    price: '$3.85',
    kind: 'sensor',
    x: 366,
    y: 48,
    w: 36,
    h: 36,
    depth: 6,
    lift: 220,
    sx: 72,
    sy: -56,
    rz: 12,
    start: 0.38,
    callout: 'right',
  },
  {
    id: 'ps1',
    refdes: 'PS1',
    mpn: 'TP4056',
    price: '$0.92',
    kind: 'charger',
    x: 352,
    y: 208,
    w: 84,
    h: 56,
    depth: 7,
    lift: 180,
    sx: 76,
    sy: 46,
    rz: -9,
    start: 0.44,
    callout: 'right',
  },
  {
    id: 'j1',
    refdes: 'J1',
    mpn: '2.54mm HDR-8',
    price: null,
    kind: 'header',
    x: 44,
    y: 262,
    w: 122,
    h: 18,
    depth: 9,
    lift: 150,
    sx: -56,
    sy: 56,
    rz: 8,
    start: 0.5,
    callout: null,
  },
  {
    id: 'c1',
    refdes: 'C1',
    mpn: 'EEU-FM 470u',
    price: '$0.38',
    kind: 'cap',
    x: 204,
    y: 216,
    w: 38,
    h: 38,
    depth: 13,
    lift: 135,
    sx: -30,
    sy: 52,
    rz: 0,
    start: 0.56,
    callout: 'left',
  },
  {
    id: 'x1',
    refdes: 'X1',
    mpn: '32.768k',
    price: null,
    kind: 'crystal',
    x: 344,
    y: 132,
    w: 28,
    h: 14,
    depth: 5,
    lift: 115,
    sx: 56,
    sy: -18,
    rz: -14,
    start: 0.62,
    callout: null,
  },
  {
    id: 'r1',
    refdes: 'R1',
    mpn: 'RC0805',
    price: null,
    kind: 'resistor',
    x: 254,
    y: 42,
    w: 20,
    h: 10,
    depth: 3,
    lift: 100,
    sx: 26,
    sy: -56,
    rz: 18,
    start: 0.66,
    callout: null,
  },
  {
    id: 'r2',
    refdes: 'R2',
    mpn: 'RC0805',
    price: null,
    kind: 'resistor',
    x: 286,
    y: 58,
    w: 20,
    h: 10,
    depth: 3,
    lift: 120,
    sx: 48,
    sy: -46,
    rz: -16,
    start: 0.7,
    callout: null,
  },
]
