// The untangling model: a 3D force layout whose forces are set by the quantum observables
// in the current frame. Nothing here is scripted; the two lobes fall out of the physics.
import {
  forceCenter,
  forceLink,
  forceManyBody,
  forceSimulation,
  type Force,
  type SimLink,
  type SimNode,
} from 'd3-force-3d'
import type { Edge } from '../transport'

/**
 * Tuned on recorded runs of three graph types (see DECISIONS, Phase 4). With these, a run
 * starts as a ball about 90 units across and ends as two lobes centred near x = -60 and +60.
 */
export interface LayoutOptions {
  /** R: how far along the axis a fully decided node is pulled. */
  radius: number
  /** k: the partition pull is k |z_i|. */
  strength: number
  repulsion: number
  repulsionReach: number
  /**
   * A weak pull on every node toward the centre. In a good cut nearly every link crosses
   * between the sides, so a side has almost no springs of its own; without this, repulsion
   * spreads each side into a disc 200 units wide.
   */
  gather: number
}

export const PARTITION_RADIUS = 80
export const PARTITION_STRENGTH = 0.6
export const LAYOUT_DEFAULTS: LayoutOptions = {
  radius: PARTITION_RADIUS,
  strength: PARTITION_STRENGTH,
  repulsion: -40,
  repulsionReach: 200,
  gather: 0.08,
}
const HOT_ALPHA = 0.3 // held while a run is live, so the layout keeps responding
const START_RADIUS = 26

export type Axis = 'x' | 'y'

export interface LayoutNode extends SimNode {
  index: number
  /** The partition coordinate z_i of the current frame: -1 to 1. Not the position `z`. */
  side: number
  radius: number
}

export interface LayoutLink extends SimLink<LayoutNode> {
  /** Probability this edge is cut, 0 to 1. */
  cut: number
}

/** An edge likely to be cut goes long and slack; one inside a partition tightens. */
export const linkDistance = (cut: number) => 30 + 60 * cut
export const linkStrength = (cut: number) => 0.2 + 0.8 * (1 - cut)

export interface PartitionForce extends Force<LayoutNode> {
  axis(axis: Axis): this
}

/**
 * Pulls node i toward `side_i * R` on one axis with strength `k * |side_i|`. An undecided
 * node (side 0) feels nothing; a decided one is drawn out to its lobe.
 */
export function forcePartition(k: number, R: number, axis: Axis = 'x'): PartitionForce {
  let nodes: LayoutNode[] = []
  let along: Axis = axis
  const force = ((alpha: number) => {
    for (const node of nodes) {
      const pull = k * Math.abs(node.side) * alpha
      if (along === 'x') node.vx += (node.side * R - node.x) * pull
      else node.vy += (node.side * R - node.y) * pull
    }
  }) as PartitionForce
  force.initialize = (initial) => {
    nodes = initial
  }
  force.axis = (next) => {
    along = next
    return force
  }
  return force
}

/** Node radius from degree, 1.6 to 2.6, fixed for the run. */
export function nodeRadii(n: number, edges: readonly Edge[]): number[] {
  const degree = new Array<number>(n).fill(0)
  for (const [i, j] of edges) {
    degree[i] += 1
    degree[j] += 1
  }
  const lo = Math.min(...degree)
  const hi = Math.max(...degree)
  return degree.map((d) => (hi === lo ? 2.1 : 1.6 + (d - lo) / (hi - lo)))
}

/** A small seeded generator (mulberry32 over an FNV-1a hash of the text). */
export function seededRandom(text: string): () => number {
  let state = 2166136261
  for (let i = 0; i < text.length; i++) {
    state = Math.imul(state ^ text.charCodeAt(i), 16777619)
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface Layout {
  readonly nodes: LayoutNode[]
  /** One per edge, in the graph's edge order; `source` and `target` are node objects. */
  readonly links: LayoutLink[]
  /** Feed in a frame: z_i per node, cut probability per edge. */
  setObservables(side: ArrayLike<number>, cut: ArrayLike<number>): void
  /** Hot while a run is live; cooling lets the final partition settle instead of jitter. */
  setHot(hot: boolean): void
  setAxis(axis: Axis): void
  tick(iterations?: number): void
}

/**
 * Starting positions are drawn from `seedText` (the run id), and the simulation's own
 * randomness is seeded from it too, so a replay moves identically every time.
 */
export function createLayout(
  n: number,
  edges: readonly Edge[],
  seedText: string,
  overrides: Partial<LayoutOptions> = {},
): Layout {
  const options = { ...LAYOUT_DEFAULTS, ...overrides }
  const random = seededRandom(seedText)
  const radii = nodeRadii(n, edges)
  const nodes: LayoutNode[] = radii.map((radius, index) => {
    // uniform inside a ball: a tangle with volume, not a shell
    const u = random() * 2 - 1
    const angle = random() * 2 * Math.PI
    const r = START_RADIUS * Math.cbrt(random())
    const ring = Math.sqrt(1 - u * u)
    return {
      index,
      x: r * ring * Math.cos(angle),
      y: r * ring * Math.sin(angle),
      z: r * u,
      vx: 0,
      vy: 0,
      vz: 0,
      side: 0,
      radius,
    }
  })
  const links: LayoutLink[] = edges.map(([source, target]) => ({ source, target, cut: 0.5 }))

  const partition = forcePartition(options.strength, options.radius)
  const gather: Force<LayoutNode> = (alpha) => {
    const pull = options.gather * alpha
    for (const node of nodes) {
      node.vx -= node.x * pull
      node.vy -= node.y * pull
      node.vz -= node.z * pull
    }
  }
  const springs = forceLink<LayoutNode, LayoutLink>(links)
    .distance((link) => linkDistance(link.cut))
    .strength((link) => linkStrength(link.cut))
  const simulation = forceSimulation(nodes, 3)
    .stop() // ticked by the render loop, not by d3's timer
    .randomSource(random)
    .alpha(HOT_ALPHA)
    .alphaTarget(HOT_ALPHA)
    .force(
      'charge',
      forceManyBody<LayoutNode>().strength(options.repulsion).distanceMax(options.repulsionReach),
    )
    .force('link', springs)
    .force('center', forceCenter<LayoutNode>().strength(0.1))
    .force('gather', gather)
    .force('partition', partition)

  return {
    nodes,
    links,
    setObservables(side, cut) {
      for (let i = 0; i < nodes.length; i++) nodes[i].side = side[i] ?? 0
      for (let e = 0; e < links.length; e++) links[e].cut = cut[e] ?? 0.5
      // d3 caches both per link; passing the accessors again recomputes them
      springs.distance((link) => linkDistance(link.cut)).strength((link) => linkStrength(link.cut))
    },
    setHot(hot) {
      simulation.alphaTarget(hot ? HOT_ALPHA : 0)
    },
    setAxis(axis) {
      partition.axis(axis)
    },
    tick(iterations = 1) {
      simulation.tick(iterations)
    },
  }
}
