import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { StageFocus } from '../scene/Stage'
import { usePrefersReducedMotion } from '../scene/usePrefersReducedMotion'

const easeOut = (t: number) => 1 - (1 - t) ** 3

/**
 * A number that counts toward its target instead of jumping. Used for every figure in the
 * HUD, so digits move at 12 steps a second the way they do at 60.
 */
export function useTween(target: number, durationMs = 180): number {
  const [shown, setShown] = useState(target)
  const latest = useRef(target)
  const still = usePrefersReducedMotion()

  useEffect(() => {
    if (still) return
    const from = latest.current
    const startedAt = performance.now()
    let frame = requestAnimationFrame(function tick(now: number) {
      const t = Math.min(1, (now - startedAt) / durationMs)
      latest.current = from + (target - from) * easeOut(t)
      setShown(latest.current)
      if (t < 1) frame = requestAnimationFrame(tick)
    })
    return () => {
      cancelAnimationFrame(frame)
    }
  }, [target, durationMs, still])

  return still ? target : shown
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window.matchMedia !== 'function') return () => undefined
      const media = window.matchMedia(query)
      media.addEventListener('change', onChange)
      return () => {
        media.removeEventListener('change', onChange)
      }
    },
    () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
    () => false,
  )
}

/** Under this width the right panels stack under the title and the chart is a sparkline. */
export const NARROW = '(max-width: 719px)'

interface Viewport {
  width: number
  height: number
  narrow: boolean
}

interface Edges {
  left: number
  top: number
  right: number
  bottom: number
}

const PANELS = ['title', 'stats', 'chart', 'controls', 'drawer'] as const
type PanelEdges = Partial<Record<(typeof PANELS)[number], Edges>>

const CENTRED: StageFocus = { x: 0, y: 0, cover: 0 }

/**
 * Where the graph has room.
 *
 * On a narrow screen the panels stack at the top and the sparkline sits at the bottom, so
 * the free part of the stage is a band below the middle.
 *
 * On a wide one the panels hold the corners and the graph has the middle half of the
 * height. A panel in the top or bottom quarter is out of its way. One that comes an eighth
 * of the height into that band (the drawer, or the taller controls of live mode) can hide
 * a node anywhere along its width, so it takes that whole width from the stage. On the
 * way in it takes a share, so the graph moves over smoothly as a window is resized.
 */
export function freeCentre(view: Viewport, panels: PanelEdges): StageFocus {
  if (view.narrow) {
    if (panels.controls === undefined) return CENTRED
    const top = Math.max(panels.controls.bottom, panels.drawer?.bottom ?? 0)
    const bottom = panels.chart?.top ?? view.height
    return { x: 0, y: Math.round((top + bottom) / 2 - view.height / 2), cover: 0 }
  }
  const quarter = view.height / 4
  let left = 0
  let right = 0
  for (const name of PANELS) {
    const panel = panels[name]
    if (panel === undefined) continue
    const reach = Math.min(panel.bottom, view.height - quarter) - Math.max(panel.top, quarter)
    const share = Math.min(1, Math.max(0, reach / (view.height / 8)))
    if (panel.left + panel.right > view.width) {
      right = Math.max(right, share * (view.width - panel.left))
    } else {
      left = Math.max(left, share * panel.right)
    }
  }
  return { x: Math.round((left - right) / 2), y: 0, cover: Math.round(left + right) }
}

let lastFocus = CENTRED

/** useSyncExternalStore compares snapshots by identity: hand back the same object until it moves. */
function measureFocus(): StageFocus {
  if (typeof window.matchMedia !== 'function') return CENTRED
  const panels: PanelEdges = {}
  for (const name of PANELS) {
    const element = document.querySelector(`.panel--${name}`)
    if (element !== null) panels[name] = element.getBoundingClientRect()
  }
  const next = freeCentre(
    {
      width: window.innerWidth,
      height: window.innerHeight,
      narrow: window.matchMedia(NARROW).matches,
    },
    panels,
  )
  const moved = next.x !== lastFocus.x || next.y !== lastFocus.y || next.cover !== lastFocus.cover
  if (moved) lastFocus = next
  return lastFocus
}

function onLayoutChange(onChange: () => void): () => void {
  const sizes = new ResizeObserver(onChange)
  const watchPanels = () => {
    sizes.disconnect()
    document.querySelectorAll('.hud, .panel').forEach((element) => {
      sizes.observe(element)
    })
  }
  watchPanels()
  // the drawer comes and goes without resizing any other panel
  const panels = new MutationObserver(() => {
    watchPanels()
    onChange()
  })
  const hud = document.querySelector('.hud')
  if (hud !== null) panels.observe(hud, { childList: true })
  // a panel rises into place as it appears: measure again where it comes to rest
  hud?.addEventListener('animationend', onChange)
  window.addEventListener('resize', onChange)
  return () => {
    sizes.disconnect()
    panels.disconnect()
    hud?.removeEventListener('animationend', onChange)
    window.removeEventListener('resize', onChange)
  }
}

/** Where to draw the centre of the graph so that the panels do not cover it. */
export function useStageFocus(): StageFocus {
  return useSyncExternalStore(onLayoutChange, measureFocus, () => CENTRED)
}
