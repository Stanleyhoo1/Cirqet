import { useCallback, useEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import { useScrollProgress } from '../useScrollProgress'
import { BOARD_W, BOARD_H, PARTS, STATIC_P, type BoardPart } from './boardParts'
import PartArt from './partArt'
import './board3d.css'

/** The teardown: an assembled PCB rendered at an angle with CSS 3D
 *  transforms; scrolling the tall scroller lifts each component off the
 *  board along its own vector while screen-space callouts itemize the
 *  build. Leader lines TRACK the flying parts: every progress frame we
 *  read the parts' projected screen boxes (getBoundingClientRect includes
 *  the 3D projection) and re-aim the SVG lines.
 *
 *  3D caveats encoded here: nothing between .b3d-viewport and the parts
 *  sets overflow/opacity/filter (would flatten preserve-3d), and all
 *  readable text lives in the unrotated .b3d-callouts overlay. */

/* Callout label positions (% of the stage). Only the labels are fixed —
 * the leader lines are re-aimed at the moving parts every frame. */
const CALLOUT_POS: Record<string, { left?: string; right?: string; top: string }> = {
  ds1: { left: '2%', top: '36%' },
  u1: { right: '2%', top: '32%' },
  u2: { right: '1%', top: '46%' },
  ps1: { right: '4%', top: '64%' },
  c1: { left: '4%', top: '66%' },
}

function partStyle(p: BoardPart): CSSProperties {
  return {
    left: p.x,
    top: p.y,
    width: p.w,
    height: p.h,
    '--depth': `${p.depth}px`,
    '--start': p.start,
    '--lift': `${p.lift}px`,
    '--sx': `${p.sx}px`,
    '--sy': `${p.sy}px`,
    '--rz': `${p.rz}deg`,
  } as CSSProperties
}

/** Extrusion walls: the four side faces that make a part read as a solid
 *  body instead of a floating sticker. Folded down from the top face. */
function Walls() {
  return (
    <>
      <span className="b3d-wall b3d-wall--n" />
      <span className="b3d-wall b3d-wall--s" />
      <span className="b3d-wall b3d-wall--w" />
      <span className="b3d-wall b3d-wall--e" />
    </>
  )
}

/** Cylinder sleeve for the electrolytic cap: 12 segments standing around
 *  the rim — dark PVC sleeve shaded by the light (upper-left), with the
 *  bright polarity stripe on the camera-facing side, like a real can. */
const CAP_SEGS = Array.from({ length: 12 }, (_, i) => {
  const angle = (i / 12) * 360
  const rad = ((angle - 90) / 180) * Math.PI
  const lit = Math.max(0, Math.cos(rad + Math.PI * 0.75))
  const stripe = angle >= 150 && angle <= 180
  const pct = stripe ? 78 : Math.round(4 + lit * 14)
  return { angle, pct }
})

const HEADER_PINS = Array.from({ length: 8 }, (_, i) => i)

function PartBody({ part }: { part: BoardPart }) {
  switch (part.kind) {
    case 'eink':
      return (
        <>
          <Walls />
          <span className="b3d-eink-fpc" />
          <PartArt kind="eink" />
        </>
      )
    case 'header':
      return (
        <>
          <Walls />
          {HEADER_PINS.map((i) => (
            <span
              key={i}
              className="b3d-pin"
              style={{ '--pin-x': `${9 + i * 15}px` } as CSSProperties}
            >
              <span className="b3d-pin-shaft" />
              <span className="b3d-pin-tip" />
            </span>
          ))}
        </>
      )
    case 'cap':
      return (
        <>
          {CAP_SEGS.map((s) => (
            <span
              key={s.angle}
              className="b3d-cap-seg"
              style={
                {
                  '--seg-rot': `${s.angle}deg`,
                  background: `color-mix(in srgb, var(--cmp-silver) ${s.pct}%, var(--cmp-epoxy))`,
                } as CSSProperties
              }
            />
          ))}
          <PartArt kind="cap" />
        </>
      )
    default:
      return (
        <>
          <Walls />
          <PartArt kind={part.kind} />
        </>
      )
  }
}

/** Board top face: silkscreen print + copper pads. Pads stay on the board
 *  when parts lift — the exposed footprints sell the teardown. */
function BoardFace() {
  return (
    <svg className="b3d-silk" viewBox={`0 0 ${BOARD_W} ${BOARD_H}`} aria-hidden="true">
      {/* Faint traces between footprints. */}
      <g className="b3d-traces">
        <path d="M180 84 H200 L212 96" />
        <path d="M324 110 H344 L352 118" />
        <path d="M268 174 V200 L242 226" />
        <path d="M324 160 L352 188 V208" />
        <path d="M264 52 H254" />
        <path d="M160 232 L188 260 H166" />
      </g>
      {PARTS.map((p) => (
        <g key={p.id}>
          {/* Footprint outline + refdes. */}
          <rect
            className="b3d-fp"
            x={p.x - 3}
            y={p.y - 3}
            width={p.w + 6}
            height={p.h + 6}
            rx={3}
          />
          <text className="b3d-fp-ref" x={p.x - 3} y={p.y - 7}>
            {p.refdes}
          </text>
          {/* Copper pads at the footprint's short edges. */}
          <rect
            className="b3d-pad"
            x={p.x - 2}
            y={p.y + p.h * 0.2}
            width={5}
            height={p.h * 0.6}
            rx={1}
          />
          <rect
            className="b3d-pad"
            x={p.x + p.w - 3}
            y={p.y + p.h * 0.2}
            width={5}
            height={p.h * 0.6}
            rx={1}
          />
        </g>
      ))}
      {/* Board legend + mounting holes. */}
      <text className="b3d-legend" x={BOARD_W - 12} y={BOARD_H - 12} textAnchor="end">
        CIRQET DEV KIT · REV A
      </text>
      {[
        [14, 14],
        [BOARD_W - 14, 14],
        [14, BOARD_H - 14],
        [BOARD_W - 14, BOARD_H - 14],
      ].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} className="b3d-hole" cx={cx} cy={cy} r={5} />
      ))}
    </svg>
  )
}

export default function Board3D() {
  const stageRef = useRef<HTMLDivElement>(null)
  const partEls = useRef<Record<string, HTMLElement | null>>({})
  const lineEls = useRef<Record<string, SVGLineElement | null>>({})
  const calloutEls = useRef<Record<string, HTMLElement | null>>({})

  /** Re-aim each leader from its callout edge to its part's current
   *  projected position (rects include the 3D transform), in the overlay's
   *  1000×600 viewBox space. Runs inside the scroll hook's rAF — the
   *  forced layout reads the just-written --p. */
  const updateLeaders = useCallback(() => {
    const stage = stageRef.current
    if (!stage) return
    const s = stage.getBoundingClientRect()
    if (!s.width || !s.height) return
    for (const p of PARTS) {
      if (!p.callout) continue
      const line = lineEls.current[p.id]
      const part = partEls.current[p.id]
      const co = calloutEls.current[p.id]
      if (!line || !part || !co) continue
      const pr = part.getBoundingClientRect()
      const cr = co.getBoundingClientRect()
      const x1 = (((p.callout === 'left' ? cr.right + 8 : cr.left - 8) - s.left) / s.width) * 1000
      const y1 = ((cr.top + cr.height / 2 - s.top) / s.height) * 600
      let x2 = ((pr.left + pr.width / 2 - s.left) / s.width) * 1000
      let y2 = ((pr.top + pr.height / 2 - s.top) / s.height) * 600
      // Stop just short of the part so the line points at it, not through it.
      const dx = x2 - x1
      const dy = y2 - y1
      const len = Math.hypot(dx, dy) || 1
      const trim = Math.min(len * 0.15, 34)
      x2 -= (dx / len) * trim
      y2 -= (dy / len) * trim
      line.setAttribute('x1', x1.toFixed(1))
      line.setAttribute('y1', y1.toFixed(1))
      line.setAttribute('x2', x2.toFixed(1))
      line.setAttribute('y2', y2.toFixed(1))
    }
  }, [])

  const ref = useScrollProgress<HTMLDivElement>({
    mode: 'scroller',
    reducedValue: STATIC_P,
    onChange: updateLeaders,
  })

  // Initial aim + once more after fonts/layout settle.
  useEffect(() => {
    updateLeaders()
    const t = window.setTimeout(updateLeaders, 350)
    return () => window.clearTimeout(t)
  }, [updateLeaders])

  return (
    <div className="b3d-scroller" ref={ref}>
      <div className="b3d-stage" ref={stageRef}>
        <div className="b3d-fit">
          <div className="b3d-viewport">
            <div className="b3d-world">
              <div className="b3d-board">
                <BoardFace />
                <span className="b3d-edge b3d-edge--front" aria-hidden="true" />
                <span className="b3d-edge b3d-edge--right" aria-hidden="true" />
                {/* Ground shadows stay on the board plane while parts rise. */}
                {PARTS.map((p) => (
                  <span
                    key={p.id}
                    className="b3d-shadow"
                    style={{ left: p.x - 4, top: p.y - 4, width: p.w + 8, height: p.h + 8 }}
                    aria-hidden="true"
                  />
                ))}
              </div>
              {PARTS.map((p) => (
                <div
                  key={p.id}
                  ref={(el) => {
                    partEls.current[p.id] = el
                  }}
                  className={`b3d-part b3d-part--${p.kind}`}
                  style={partStyle(p)}
                >
                  <PartBody part={p} />
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Screen-space itemization: crisp text, never rotated. */}
        <div className="b3d-callouts" aria-hidden="true">
          <svg className="b3d-leaders" viewBox="0 0 1000 600" preserveAspectRatio="none">
            {PARTS.filter((p) => p.callout).map((p) => (
              <line
                key={p.id}
                ref={(el) => {
                  lineEls.current[p.id] = el
                }}
                className="b3d-leader"
                style={{ '--start': p.start } as CSSProperties}
              />
            ))}
          </svg>
          {PARTS.filter((p) => p.callout).map((p) => {
            const pos = CALLOUT_POS[p.id]
            return (
              <div
                key={p.id}
                ref={(el) => {
                  calloutEls.current[p.id] = el
                }}
                className="b3d-callout"
                style={
                  {
                    left: pos.left,
                    right: pos.right,
                    top: pos.top,
                    '--start': p.start,
                  } as CSSProperties
                }
              >
                <span className="b3d-callout-ref">{p.refdes}</span>
                <span className="b3d-callout-mpn">{p.mpn}</span>
                {p.price ? <span className="b3d-callout-price">{p.price}</span> : null}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
