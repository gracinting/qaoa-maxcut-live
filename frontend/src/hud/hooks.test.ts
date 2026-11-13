import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { freeCentre, useStageFocus } from './hooks'

const rect = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
})

// A 1600 x 1000 screen: the graph's band is the middle half, y from 250 to 750.
const wide = { width: 1600, height: 1000, narrow: false }
const corners = {
  title: rect(16, 16, 356, 200),
  stats: rect(1284, 16, 1584, 230),
  chart: rect(16, 820, 460, 984),
  controls: rect(1212, 760, 1584, 984),
}
const narrow = { width: 390, height: 800, narrow: true }

describe('freeCentre on a wide screen', () => {
  it('leaves the graph in the middle while the panels keep to the corners', () => {
    expect(freeCentre(wide, {})).toEqual({ x: 0, y: 0, cover: 0 })
    expect(freeCentre(wide, corners)).toEqual({ x: 0, y: 0, cover: 0 })
  })

  it('gives a panel that reaches an eighth of the height into the band its whole width', () => {
    // the taller controls of live mode: from x = 1212 to the right edge, 388 px
    const panels = { ...corners, controls: rect(1212, 625, 1584, 984) }
    expect(freeCentre(wide, panels)).toEqual({ x: -194, y: 0, cover: 388 })
    const taller = { ...corners, controls: rect(1212, 500, 1584, 984) }
    expect(freeCentre(wide, taller)).toEqual({ x: -194, y: 0, cover: 388 })
  })

  it('gives a panel a share of its width while it is on the way in', () => {
    // 50 px into the band, of the 125 that count in full
    const panels = { ...corners, controls: rect(1212, 700, 1584, 984) }
    expect(freeCentre(wide, panels)).toEqual({ x: -78, y: 0, cover: 155 })
  })

  it('moves the graph left of an open drawer', () => {
    const panels = { ...corners, drawer: rect(1212, 246, 1584, 744) }
    expect(freeCentre(wide, panels)).toEqual({ x: -194, y: 0, cover: 388 })
  })

  it('centres the graph between panels that reach in from both sides', () => {
    const panels = {
      ...corners,
      title: rect(16, 16, 356, 300), // 50 px in: 0.4 of its 356 px
      controls: rect(1212, 500, 1584, 984), // all the way: 388 px
    }
    expect(freeCentre(wide, panels)).toEqual({ x: -123, y: 0, cover: 530 })
  })
})

describe('freeCentre on a narrow screen', () => {
  const stacked = {
    controls: rect(10, 200, 380, 300),
    chart: rect(10, 700, 380, 790),
  }

  it('centres the graph between the stacked panels and the sparkline', () => {
    expect(freeCentre(narrow, stacked)).toEqual({ x: 0, y: 100, cover: 0 })
  })

  it('counts an open drawer as one more stacked panel', () => {
    const panels = { ...stacked, drawer: rect(10, 308, 380, 500) }
    expect(freeCentre(narrow, panels)).toEqual({ x: 0, y: 200, cover: 0 })
  })

  it('uses the bottom of the screen when there is no sparkline', () => {
    expect(freeCentre(narrow, { controls: stacked.controls })).toEqual({ x: 0, y: 150, cover: 0 })
  })

  it('stays in the middle before the panels are on the page', () => {
    expect(freeCentre(narrow, {})).toEqual({ x: 0, y: 0, cover: 0 })
  })
})

describe('useStageFocus', () => {
  it('returns the same object while nothing has moved', () => {
    const { result, rerender } = renderHook(() => useStageFocus())
    const first = result.current
    expect(first).toEqual({ x: 0, y: 0, cover: 0 })
    rerender()
    expect(result.current).toBe(first)
  })
})
