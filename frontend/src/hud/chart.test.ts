import { describe, expect, it } from 'vitest'
import { chartScale, linePath, paramExtent, ratioFloor } from './chart'

describe('ratioFloor', () => {
  it('sits just under the lowest value shown, on a 0.05 grid', () => {
    expect(ratioFloor([0.656, 0.8, 0.905], 0.6)).toBeCloseTo(0.55)
    expect(ratioFloor([0.52, 0.75], 0.6)).toBeCloseTo(0.5)
    expect(ratioFloor([], 0.6)).toBeCloseTo(0.55)
  })
})

describe('chartScale', () => {
  const box = { width: 280, height: 112, pad: 8 }
  const scale = chartScale(200, 0.5, box)

  it('maps steps across the width and ratios up the height', () => {
    expect(scale.x(0)).toBe(8)
    expect(scale.x(200)).toBe(272)
    expect(scale.y(1)).toBe(8)
    expect(scale.y(0.5)).toBe(104)
    expect(scale.y(0.75)).toBe(56)
  })

  it('survives a run with no steps', () => {
    const flat = chartScale(0, 0.5, box)
    expect(Number.isFinite(flat.x(0))).toBe(true)
  })
})

describe('linePath', () => {
  it('is an SVG path through the points', () => {
    expect(
      linePath([
        [0, 1],
        [2.5, 3],
        [4, 5.123456],
      ]),
    ).toBe('M0,1L2.5,3L4,5.12')
  })

  it('is empty for no points', () => {
    expect(linePath([])).toBe('')
  })
})

describe('paramExtent', () => {
  it('pads the data and never collapses to a point', () => {
    const [lo, hi] = paramExtent([0.4, 0.5, 0.6])
    expect(lo).toBeLessThan(0.4)
    expect(hi).toBeGreaterThan(0.6)
    const [flatLo, flatHi] = paramExtent([0.3])
    expect(flatHi - flatLo).toBeGreaterThanOrEqual(0.2)
    expect((flatLo + flatHi) / 2).toBeCloseTo(0.3)
  })

  it('has a default for no data', () => {
    expect(paramExtent([])).toEqual([0, 1])
  })
})
