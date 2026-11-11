import { describe, expect, it } from 'vitest'
import { keyAction, SPEED_PRESETS } from './keyboard'

const press = (key: string, target: { tagName: string; type?: string } | null = null, mods = {}) =>
  keyAction({ key, metaKey: false, ctrlKey: false, altKey: false, ...mods }, target)

describe('keyAction', () => {
  it('space plays or pauses', () => {
    expect(press(' ')).toEqual({ type: 'toggle' })
  })

  it('arrow keys step', () => {
    expect(press('ArrowRight')).toEqual({ type: 'step', direction: 1 })
    expect(press('ArrowLeft')).toEqual({ type: 'step', direction: -1 })
  })

  it('digits 1 to 9 pick a speed preset, slowest to fastest', () => {
    expect(SPEED_PRESETS).toHaveLength(9)
    expect(press('1')).toEqual({ type: 'speed', stepsPerSecond: 1 })
    expect(press('6')).toEqual({ type: 'speed', stepsPerSecond: 12 })
    expect(press('9')).toEqual({ type: 'speed', stepsPerSecond: 60 })
    expect([...SPEED_PRESETS].sort((a, b) => a - b)).toEqual([...SPEED_PRESETS])
  })

  it('ignores other keys and shortcuts with a modifier', () => {
    expect(press('a')).toBeNull()
    expect(press('0')).toBeNull()
    expect(press('1', null, { metaKey: true })).toBeNull()
    expect(press(' ', null, { ctrlKey: true })).toBeNull()
  })

  it('leaves keys alone while a control that uses them has focus', () => {
    expect(press('5', { tagName: 'INPUT', type: 'number' })).toBeNull()
    expect(press('ArrowRight', { tagName: 'INPUT', type: 'range' })).toBeNull()
    expect(press('ArrowLeft', { tagName: 'SELECT' })).toBeNull()
    expect(press(' ', { tagName: 'BUTTON' })).toBeNull() // the button handles its own space
    expect(press('3', { tagName: 'BUTTON' })).toEqual({ type: 'speed', stepsPerSecond: 4 })
    expect(press('ArrowRight', { tagName: 'BUTTON' })).toEqual({ type: 'step', direction: 1 })
    expect(press(' ', { tagName: 'INPUT', type: 'range' })).toEqual({ type: 'toggle' })
  })
})
