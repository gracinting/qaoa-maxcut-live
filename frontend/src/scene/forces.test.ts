import { forceSimulation } from 'd3-force-3d'
import { describe, expect, it } from 'vitest'
import type { Edge } from '../transport'
import {
  createLayout,
  forcePartition,
  linkDistance,
  linkStrength,
  nodeRadii,
  PARTITION_RADIUS,
  PARTITION_STRENGTH,
  type LayoutNode,
} from './forces'

function node(side: number, x = 0): LayoutNode {
  return { index: 0, x, y: 3, z: -2, vx: 0, vy: 0, vz: 0, side, radius: 2 }
}

function settle(nodes: LayoutNode[], ticks = 300, axis: 'x' | 'y' = 'x') {
  const simulation = forceSimulation(nodes, 3)
    .stop()
    .alphaTarget(0.3)
    .force('partition', forcePartition(PARTITION_STRENGTH, PARTITION_RADIUS, axis))
  simulation.tick(ticks)
  return nodes
}

describe('forcePartition', () => {
  it('moves a node with z = 1 to within 5 units of +R after 300 ticks', () => {
    const [moved] = settle([node(1)])
    expect(Math.abs(moved.x - PARTITION_RADIUS)).toBeLessThan(5)
  })

  it('moves a node with z = -1 to within 5 units of -R', () => {
    const [moved] = settle([node(-1)])
    expect(Math.abs(moved.x + PARTITION_RADIUS)).toBeLessThan(5)
  })

  it('pulls a half-decided node toward half the radius', () => {
    const [moved] = settle([node(0.5)], 600)
    expect(Math.abs(moved.x - PARTITION_RADIUS / 2)).toBeLessThan(5)
  })

  it('leaves an undecided node alone', () => {
    const [still] = settle([node(0, 12)])
    expect(still.x).toBe(12)
  })

  it('acts along one axis only', () => {
    const [moved] = settle([node(1)])
    expect(moved.y).toBe(3)
    expect(moved.z).toBe(-2)
    const [vertical] = settle([node(1)], 300, 'y')
    expect(vertical.x).toBe(0)
    expect(Math.abs(vertical.y - PARTITION_RADIUS)).toBeLessThan(5)
  })
})

describe('link springs', () => {
  it('are short and stiff inside a partition, long and slack across the cut', () => {
    expect(linkDistance(0)).toBe(30)
    expect(linkDistance(1)).toBe(90)
    expect(linkStrength(0)).toBeCloseTo(1)
    expect(linkStrength(1)).toBeCloseTo(0.2)
  })
})

describe('nodeRadii', () => {
  it('maps degree onto 1.6 to 2.6', () => {
    const edges: Edge[] = [
      [0, 1, 1],
      [0, 2, 1],
      [0, 3, 1],
      [1, 2, 1],
    ]
    const radii = nodeRadii(4, edges) // degrees 3, 2, 2, 1
    expect(radii[0]).toBeCloseTo(2.6)
    expect(radii[3]).toBeCloseTo(1.6)
    expect(radii[1]).toBeCloseTo(2.1)
  })

  it('is the middle size when every degree is the same', () => {
    const ring: Edge[] = [
      [0, 1, 1],
      [1, 2, 1],
      [0, 2, 1],
    ]
    expect(nodeRadii(3, ring)).toEqual([2.1, 2.1, 2.1])
  })
})

describe('createLayout', () => {
  const edges: Edge[] = [
    [0, 1, 1],
    [1, 2, 1],
    [2, 3, 1],
    [0, 3, 1],
  ]
  const positions = (layout: ReturnType<typeof createLayout>) =>
    layout.nodes.map((n) => [n.x, n.y, n.z])

  it('seeds positions from the run id, so a replay is identical every time', () => {
    const first = createLayout(4, edges, 'ring-4-p1-s0')
    const second = createLayout(4, edges, 'ring-4-p1-s0')
    expect(positions(first)).toEqual(positions(second))
    first.tick(50)
    second.tick(50)
    expect(positions(first)).toEqual(positions(second))
    expect(positions(createLayout(4, edges, 'ring-4-p1-s1'))).not.toEqual(positions(first))
  })

  it('splits a decided ring into two lobes with the cut edges spanning the gap', () => {
    const layout = createLayout(4, edges, 'ring-4-p1-s0')
    layout.setObservables([1, -1, 1, -1], [1, 1, 1, 1])
    layout.tick(400)
    const xs = layout.nodes.map((n) => n.x)
    expect(xs[0]).toBeGreaterThan(20)
    expect(xs[2]).toBeGreaterThan(20)
    expect(xs[1]).toBeLessThan(-20)
    expect(xs[3]).toBeLessThan(-20)
  })

  it('keeps an undecided graph as one ball around the origin', () => {
    const layout = createLayout(4, edges, 'ring-4-p1-s0')
    layout.setObservables([0, 0, 0, 0], [0.5, 0.5, 0.5, 0.5])
    layout.tick(400)
    for (const n of layout.nodes) expect(Math.hypot(n.x, n.y, n.z)).toBeLessThan(60)
    const centroid = layout.nodes.reduce((sum, n) => sum + n.x, 0) / 4
    expect(Math.abs(centroid)).toBeLessThan(1)
  })

  it('stops moving once it is allowed to cool', () => {
    const layout = createLayout(4, edges, 'ring-4-p1-s0')
    layout.setObservables([1, -1, 1, -1], [1, 1, 1, 1])
    layout.setHot(false)
    layout.tick(600)
    const before = positions(layout)
    layout.tick(10)
    positions(layout).forEach((p, i) =>
      p.forEach((value, axis) => expect(value).toBeCloseTo(before[i][axis], 3)),
    )
  })
})
