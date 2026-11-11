import { describe, expect, it } from 'vitest'
import { glowFor, mixColor, type Palette } from './colors'

const palette: Palette = { a: [0.1, 0.8, 0.9], b: [0.9, 0.5, 0.0], neutral: [0.3, 0.35, 0.4] }

function expectColor(actual: readonly number[], expected: readonly number[]) {
  actual.forEach((channel, i) => expect(channel).toBeCloseTo(expected[i], 10))
}

describe('mixColor', () => {
  it('is partition A at z = 1', () => {
    expectColor(mixColor(1, palette), palette.a)
  })

  it('is partition B at z = -1', () => {
    expectColor(mixColor(-1, palette), palette.b)
  })

  it('is the neutral grey at z = 0', () => {
    expectColor(mixColor(0, palette), palette.neutral)
  })

  it('moves from grey toward its side as certainty grows', () => {
    const distanceToA = (z: number) =>
      Math.hypot(...mixColor(z, palette).map((c, i) => c - palette.a[i]))
    expect(distanceToA(0.9)).toBeLessThan(distanceToA(0.5))
    expect(distanceToA(0.5)).toBeLessThan(distanceToA(0.1))
  })

  it('clamps values outside -1 to 1', () => {
    expectColor(mixColor(1.4, palette), palette.a)
    expectColor(mixColor(-7, palette), palette.b)
  })

  it('writes into the array it is given', () => {
    const out: [number, number, number] = [0, 0, 0]
    expect(mixColor(1, palette, out)).toBe(out)
    expectColor(out, palette.a)
  })
})

describe('glowFor', () => {
  it('runs from 0.2 for an undecided node to 1.2 for a certain one', () => {
    expect(glowFor(0)).toBeCloseTo(0.2)
    expect(glowFor(1)).toBeCloseTo(1.2)
    expect(glowFor(-1)).toBeCloseTo(1.2)
    expect(glowFor(-0.5)).toBeCloseTo(0.7)
  })
})
