import { describe, expect, it } from 'vitest'
import { foldAngles, heatmapPixels, hexToRgb } from './landscape'

const PI = Math.PI

describe('foldAngles', () => {
  it('leaves a point inside the plotted window alone', () => {
    expect(foldAngles(1.2, 0.4)).toEqual([1.2, 0.4])
  })

  it('uses the period of pi / 2 in beta', () => {
    const [gamma, beta] = foldAngles(1.2, 0.4 + PI / 2)
    expect(gamma).toBeCloseTo(1.2)
    expect(beta).toBeCloseTo(0.4)
    expect(foldAngles(1.2, 0.4 - PI)[1]).toBeCloseTo(0.4)
  })

  it('mirrors a gamma beyond pi: (gamma, beta) and (2 pi - gamma, pi / 2 - beta) cost the same', () => {
    const [gamma, beta] = foldAngles(2 * PI - 1.2, PI / 2 - 0.4)
    expect(gamma).toBeCloseTo(1.2)
    expect(beta).toBeCloseTo(0.4)
  })

  it('handles negative angles', () => {
    const [gamma, beta] = foldAngles(-1.2, -0.4)
    expect(gamma).toBeCloseTo(1.2)
    expect(beta).toBeCloseTo(0.4)
  })

  it('always lands inside the window', () => {
    for (const [g, b] of [
      [7.5, 3.3],
      [-9.1, 0.01],
      [PI, PI / 2],
      [0, 0],
    ]) {
      const [gamma, beta] = foldAngles(g, b)
      expect(gamma).toBeGreaterThanOrEqual(0)
      expect(gamma).toBeLessThanOrEqual(PI)
      expect(beta).toBeGreaterThanOrEqual(0)
      expect(beta).toBeLessThanOrEqual(PI / 2)
    }
  })
})

describe('heatmapPixels', () => {
  // cost[i][j]: i over gamma (left to right), j over beta (bottom to top)
  const cost = [
    [0, 1, 2],
    [3, 4, 10],
  ]
  const low: [number, number, number] = [0, 0, 0]
  const high: [number, number, number] = [100, 200, 250]
  const { data, width, height } = heatmapPixels(cost, low, high)
  const pixel = (x: number, y: number) =>
    Array.from(data.slice((y * width + x) * 4, (y * width + x) * 4 + 4))

  it('is one opaque pixel per grid point, gamma across and beta up', () => {
    expect([width, height]).toEqual([2, 3])
    expect(data).toHaveLength(2 * 3 * 4)
    expect(pixel(0, 2)).toEqual([0, 0, 0, 255]) // bottom left is cost[0][0], the lowest
    expect(pixel(1, 0)).toEqual([100, 200, 250, 255]) // top right is cost[1][2], the highest
  })

  it('shades in between in proportion', () => {
    expect(pixel(0, 0)).toEqual([20, 40, 50, 255]) // cost[0][2] = 2 of 10
  })

  it('survives a flat surface', () => {
    const flat = heatmapPixels([[5, 5]], low, high)
    expect(Array.from(flat.data.slice(0, 4))).toEqual([0, 0, 0, 255])
  })
})

describe('hexToRgb', () => {
  it('reads the token format', () => {
    expect(hexToRgb('#6ee7f9')).toEqual([110, 231, 249])
    expect(hexToRgb(' #0A0B0D ')).toEqual([10, 11, 13])
  })

  it('falls back to mid grey for anything else', () => {
    expect(hexToRgb('')).toEqual([128, 128, 128])
    expect(hexToRgb('rgba(1, 2, 3, 0.5)')).toEqual([128, 128, 128])
  })
})
