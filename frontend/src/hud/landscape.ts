// The p = 1 cost surface: where the optimizer's path sits on it, and how it is painted.

type RGB = [number, number, number]

/** The remainder in [0, period). A value already in range comes back exactly as it was. */
const mod = (value: number, period: number) => {
  const remainder = value % period
  return remainder < 0 ? remainder + period : remainder
}

/**
 * Bring a (gamma, beta) pair into the plotted window, [0, pi] x [0, pi / 2], without
 * changing its cost. Beta has period pi / 2. With integer edge weights gamma has period
 * 2 pi, and (gamma, beta) costs the same as (2 pi - gamma, pi / 2 - beta).
 */
export function foldAngles(gamma: number, beta: number): [number, number] {
  let g = mod(gamma, 2 * Math.PI)
  let b = mod(beta, Math.PI / 2)
  if (g > Math.PI) {
    g = 2 * Math.PI - g
    b = Math.PI / 2 - b
  }
  return [g, b]
}

export function hexToRgb(value: string): RGB {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value.trim())
  if (match === null) return [128, 128, 128]
  return [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)]
}

/**
 * The surface as RGBA pixels, one per grid point: gamma runs left to right and beta bottom
 * to top, shaded from `low` at the smallest cost to `high` at the largest.
 */
export function heatmapPixels(cost: readonly (readonly number[])[], low: RGB, high: RGB) {
  const width = cost.length
  const height = cost[0]?.length ?? 0
  const values = cost.flat()
  const floor = Math.min(...values)
  const span = Math.max(...values) - floor
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width; i++) {
    for (let j = 0; j < height; j++) {
      const t = span > 0 ? (cost[i][j] - floor) / span : 0
      const at = ((height - 1 - j) * width + i) * 4 // image rows run top to bottom
      for (let c = 0; c < 3; c++) data[at + c] = low[c] + (high[c] - low[c]) * t
      data[at + 3] = 255
    }
  }
  return { data, width, height }
}
