// d3-force-3d ships no types and has no @types package. This declares the part the layout uses.
declare module 'd3-force-3d' {
  export interface SimNode {
    index?: number
    x: number
    y: number
    z: number
    vx: number
    vy: number
    vz: number
  }

  export interface Force<N extends SimNode> {
    (alpha: number): void
    initialize?(nodes: N[], random: () => number, numDimensions: number): void
  }

  export interface Simulation<N extends SimNode> {
    tick(iterations?: number): this
    stop(): this
    nodes(): N[]
    alpha(): number
    alpha(value: number): this
    alphaTarget(): number
    alphaTarget(value: number): this
    alphaDecay(value: number): this
    velocityDecay(value: number): this
    randomSource(source: () => number): this
    force(name: string, force: Force<N> | null): this
  }

  /** Starts its own timer: call `.stop()` at once to tick it by hand. */
  export function forceSimulation<N extends SimNode>(
    nodes?: N[],
    numDimensions?: number,
  ): Simulation<N>

  export interface SimLink<N extends SimNode> {
    source: number | N
    target: number | N
  }

  type LinkValue<L> = number | ((link: L, index: number, links: L[]) => number)

  export interface LinkForce<N extends SimNode, L extends SimLink<N>> extends Force<N> {
    links(): L[]
    /** Passing a number or a function recomputes the cached value for every link. */
    distance(value: LinkValue<L>): this
    strength(value: LinkValue<L>): this
    iterations(value: number): this
  }

  export function forceLink<N extends SimNode, L extends SimLink<N>>(links?: L[]): LinkForce<N, L>

  export interface ManyBodyForce<N extends SimNode> extends Force<N> {
    strength(value: number): this
    distanceMin(value: number): this
    distanceMax(value: number): this
  }

  export function forceManyBody<N extends SimNode>(): ManyBodyForce<N>

  export interface CenterForce<N extends SimNode> extends Force<N> {
    strength(value: number): this
  }

  export function forceCenter<N extends SimNode>(x?: number, y?: number, z?: number): CenterForce<N>
}
