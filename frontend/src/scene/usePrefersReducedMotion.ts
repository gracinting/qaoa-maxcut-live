import { useSyncExternalStore } from 'react'

const QUERY = '(prefers-reduced-motion: reduce)'

function subscribe(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => undefined
  const media = window.matchMedia(QUERY)
  media.addEventListener('change', onChange)
  return () => {
    media.removeEventListener('change', onChange)
  }
}

const matches = () => typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches

/** True when the user asked for less motion. The force layout still moves: it is the content. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, matches, () => false)
}
