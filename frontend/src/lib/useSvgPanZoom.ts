import { useCallback, useEffect, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, RefObject } from 'react'

export interface ViewBox {
  x: number
  y: number
  w: number
  h: number
}
export interface ContentBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface SvgPanZoom {
  svgRef: RefObject<SVGSVGElement>
  /** Attach to the div wrapping the SVG — the wheel listener lives here so it
   *  also covers the reset button and any canvas padding. */
  wrapRef: RefObject<HTMLDivElement>
  viewBox: ViewBox
  onMouseDown: (e: ReactMouseEvent) => void
  resetView: () => void
}

/**
 * Shared viewBox pan/zoom for the schematic SVG viewers (block + symbols).
 *
 * - Wheel zooms around the cursor. The listener is native and non-passive on
 *   the wrapper element and always preventDefaults, so the wheel can never
 *   scroll-chain to the modal or the page — even at the zoom limits.
 * - Drag pans. Move/up listeners live on window, so the drag keeps working
 *   when the cursor leaves the panel; deltas are measured from the drag START,
 *   so re-entering after leaving the browser window resumes the pan exactly
 *   where it left off.
 * - Default view fits the whole diagram with a slim 2% margin, centered by
 *   preserveAspectRatio, and re-fits whenever the content bounds change.
 */
export function useSvgPanZoom(bounds: ContentBounds): SvgPanZoom {
  const contentW = bounds.maxX - bounds.minX
  const contentH = bounds.maxY - bounds.minY

  const [vb, setVb] = useState<ViewBox | null>(null)
  const fitPad = Math.max(contentW, contentH) * 0.02
  const viewBox: ViewBox = vb ?? {
    x: bounds.minX - fitPad,
    y: bounds.minY - fitPad,
    w: contentW + fitPad * 2,
    h: contentH + fitPad * 2,
  }

  const svgRef = useRef<SVGSVGElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const panRef = useRef({ active: false, sx: 0, sy: 0, svb: viewBox })

  // Keep the latest viewBox reachable from the native wheel / window pan
  // listeners (attached once; they can't close over React state).
  const viewBoxRef = useRef(viewBox)
  viewBoxRef.current = viewBox

  // New content → back to the fitted default view.
  useEffect(() => {
    setVb(null)
  }, [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY])

  // Constrain zoom + pan so the diagram can never be scrolled/zoomed entirely
  // out of view. Zoom is bounded to a fraction/multiple of the content size,
  // and pan is bounded so at least part of the content stays on screen.
  const clampVb = useCallback(
    (next: ViewBox): ViewBox => {
      const minW = contentW * 0.15 // hard zoom-in limit
      const maxW = contentW * 2 // hard zoom-out limit
      let { w, h } = next
      if (w < minW) {
        const k = minW / w
        w *= k
        h *= k
      } else if (w > maxW) {
        const k = maxW / w
        w *= k
        h *= k
      }

      // Allow panning until only a small sliver of content remains visible.
      const marginX = w * 0.5
      const marginY = h * 0.5
      const loX = bounds.minX - marginX
      const hiX = bounds.maxX - w + marginX
      const loY = bounds.minY - marginY
      const hiY = bounds.maxY - h + marginY
      const x = Math.min(Math.max(next.x, loX), Math.max(loX, hiX))
      const y = Math.min(Math.max(next.y, loY), Math.max(loY, hiY))
      return { x, y, w, h }
    },
    [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY, contentW],
  )

  const resetView = useCallback(() => setVb(null), [])

  // Native, non-passive wheel handler. React's synthetic onWheel is passive,
  // so preventDefault() there is ignored and the wheel bubbles up to scroll
  // the page (or zoom the whole page with ctrl/⌘+wheel). Attaching the
  // listener directly lets us cancel that default and keep zoom in the SVG.
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const onWheelNative = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const svg = svgRef.current
      if (!svg) return
      const cur = viewBoxRef.current

      // Freeze at the zoom limits. The zoom is cursor-anchored, so applying
      // the x/y shift while the width is clamped would turn further wheel
      // ticks into a pan drift — the "it keeps scrolling at max zoom" bug.
      // Instead, cap the factor so the limit is hit exactly, and once there,
      // extra ticks change nothing at all.
      const minW = contentW * 0.15
      const maxW = contentW * 2
      const targetW = Math.min(maxW, Math.max(minW, cur.w * (e.deltaY > 0 ? 1.1 : 0.9)))
      if (Math.abs(targetW - cur.w) < 1e-6) return
      const factor = targetW / cur.w

      const rect = svg.getBoundingClientRect()
      const mx = ((e.clientX - rect.left) / rect.width) * cur.w + cur.x
      const my = ((e.clientY - rect.top) / rect.height) * cur.h + cur.y
      setVb(
        clampVb({
          x: mx - (mx - cur.x) * factor,
          y: my - (my - cur.y) * factor,
          w: cur.w * factor,
          h: cur.h * factor,
        }),
      )
    }
    el.addEventListener('wheel', onWheelNative, { passive: false })
    return () => el.removeEventListener('wheel', onWheelNative)
  }, [clampVb, contentW])

  const onMouseDown = useCallback((e: ReactMouseEvent) => {
    if (e.button !== 0) return
    // Cancel the browser's default drag behaviour (text selection) so a pan
    // never turns into select-all across the SVG labels.
    e.preventDefault()
    panRef.current = { active: true, sx: e.clientX, sy: e.clientY, svb: { ...viewBoxRef.current } }
  }, [])

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!panRef.current.active) return
      const svg = svgRef.current
      if (!svg) return
      const rect = svg.getBoundingClientRect()
      const dx = ((e.clientX - panRef.current.sx) / rect.width) * panRef.current.svb.w
      const dy = ((e.clientY - panRef.current.sy) / rect.height) * panRef.current.svb.h
      setVb(
        clampVb({
          ...panRef.current.svb,
          x: panRef.current.svb.x - dx,
          y: panRef.current.svb.y - dy,
        }),
      )
    }
    const onUp = () => {
      panRef.current.active = false
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [clampVb])

  return { svgRef, wrapRef, viewBox, onMouseDown, resetView }
}
