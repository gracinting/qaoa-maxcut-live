import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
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

function freeBandOffset(): number {
  if (typeof window.matchMedia !== 'function' || !window.matchMedia(NARROW).matches) return 0
  const controls = document.querySelector('.panel--controls')
  if (controls === null) return 0
  const top = controls.getBoundingClientRect().bottom
  const bottom = document.querySelector('.panel--chart')?.getBoundingClientRect().top
  return Math.round((top + (bottom ?? window.innerHeight)) / 2 - window.innerHeight / 2)
}

function onLayoutChange(onChange: () => void): () => void {
  const observer = new ResizeObserver(onChange)
  document.querySelectorAll('.hud, .panel').forEach((element) => {
    observer.observe(element)
  })
  window.addEventListener('resize', onChange)
  return () => {
    observer.disconnect()
    window.removeEventListener('resize', onChange)
  }
}

/**
 * On a narrow screen the panels stack at the top and the sparkline sits at the bottom, so
 * the free part of the stage is a band below the middle. This is how far, in pixels, the
 * centre of that band is below the centre of the viewport; 0 on a wide screen.
 */
export function useStageFocus(): number {
  return useSyncExternalStore(onLayoutChange, freeBandOffset, () => 0)
}
