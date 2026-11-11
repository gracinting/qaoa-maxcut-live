import { useEffect } from 'react'
import type { RunController } from './controller'

/** Steps per second for the digit keys 1 to 9. Key 6 is the default speed. */
export const SPEED_PRESETS = [1, 2, 4, 6, 8, 12, 20, 30, 60] as const

export type KeyAction =
  | { type: 'toggle' }
  | { type: 'step'; direction: 1 | -1 }
  | { type: 'speed'; stepsPerSecond: number }

interface KeyPress {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
}

interface KeyTarget {
  tagName: string
  type?: string
}

const TEXT_ENTRY = new Set(['text', 'number', 'search', 'url', 'email', 'password', ''])

/** What a key press means for playback, or null when the focused control should have it. */
export function keyAction(press: KeyPress, target: KeyTarget | null): KeyAction | null {
  if (press.metaKey || press.ctrlKey || press.altKey) return null
  const tag = target?.tagName ?? ''
  const typing = tag === 'TEXTAREA' || (tag === 'INPUT' && TEXT_ENTRY.has(target?.type ?? ''))
  const usesArrows = typing || tag === 'SELECT' || (tag === 'INPUT' && target?.type === 'range')

  if (press.key === ' ') {
    return typing || tag === 'BUTTON' || tag === 'SELECT' ? null : { type: 'toggle' }
  }
  if (press.key === 'ArrowRight' || press.key === 'ArrowLeft') {
    return usesArrows ? null : { type: 'step', direction: press.key === 'ArrowRight' ? 1 : -1 }
  }
  if (/^[1-9]$/.test(press.key)) {
    return typing ? null : { type: 'speed', stepsPerSecond: SPEED_PRESETS[Number(press.key) - 1] }
  }
  return null
}

/** Space plays or pauses, the arrow keys step, digits 1 to 9 set the speed. */
export function useKeyboard(controller: RunController): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      const type = target instanceof HTMLInputElement ? target.type : undefined
      const action = keyAction(event, target ? { tagName: target.tagName, type } : null)
      if (action === null) return
      event.preventDefault()
      if (action.type === 'toggle') controller.toggle()
      else if (action.type === 'step') controller.step(action.direction)
      else controller.setSpeed(action.stepsPerSecond)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [controller])
}
