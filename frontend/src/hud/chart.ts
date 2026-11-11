// Geometry for the two SVG charts. No charting library: the cost curve is a path.

export interface ChartBox {
  width: number
  height: number
  pad: number
}

/** The bottom of the ratio axis: just under the lowest value shown, on a 0.05 grid. */
export function ratioFloor(series: readonly number[], baseline: number): number {
  const lowest = Math.min(baseline, ...series)
  return Math.max(0, Math.floor((lowest - 0.01) / 0.05) * 0.05)
}

export function chartScale(steps: number, floor: number, box: ChartBox) {
  const innerWidth = box.width - 2 * box.pad
  const innerHeight = box.height - 2 * box.pad
  return {
    x: (step: number) => box.pad + (steps > 0 ? step / steps : 0) * innerWidth,
    y: (ratio: number) => box.pad + ((1 - ratio) / (1 - floor)) * innerHeight,
  }
}

const round = (value: number) => Math.round(value * 100) / 100

export function linePath(points: readonly (readonly [number, number])[]): string {
  return points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${round(x)},${round(y)}`).join('')
}

/** A padded [min, max] that never collapses, for one axis of the angle plane. */
export function paramExtent(values: readonly number[]): [number, number] {
  if (values.length === 0) return [0, 1]
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const span = Math.max(hi - lo, 0.16)
  const middle = (lo + hi) / 2
  return [middle - span * 0.625, middle + span * 0.625]
}
