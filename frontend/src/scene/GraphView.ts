// The graph as three.js objects, and the per-frame update that drives them. A plain class,
// not a component: it is mutated sixty times a second, which React state must not be.
import {
  EdgesGeometry,
  Group,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  LineSegments,
  Mesh,
  PlaneGeometry,
  type InstancedInterleavedBuffer,
  type InterleavedBufferAttribute,
  type MeshStandardMaterial,
} from 'three'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { currentFrame, type RunState } from '../state/store'
import type { Frame, HelloMessage } from '../transport'
import { glowFor, mixColor } from './colors'
import { createLayout, type Layout } from './forces'
import {
  createCutMaterials,
  createEdgeMaterial,
  createNodeMaterial,
  type SceneTokens,
} from './materials'

const SIMULATION_HZ = 60
const POSITION_EASE = 0.08 // per 60 Hz frame: positions trail the simulation
const VALUE_EASE = 0.12 // colours and edge weights trail the streamed values
const CUT_EASE = 0.05
const SETTLE_SECONDS = 1.5 // after the run ends, how long the layout stays hot
const CUT_PLANE_SIZE = 78
const CUT_PLANE_OPACITY = 0.07 // as seen: see `shown`
const CUT_OUTLINE_OPACITY = 0.32
/** Half the width the camera keeps in view: the two lobes after a run, with a margin. */
const FRAME_HALF_WIDTH = 112
const CLOSEST_CAMERA = 185

/** Frame-rate independent form of "move this fraction of the way per 60 Hz frame". */
const easing = (perFrame: number, delta: number) =>
  1 - Math.pow(1 - perFrame, delta * SIMULATION_HZ)

/**
 * The scene is blended in linear light and converted for the display afterwards, so on a
 * dark stage an opacity of 0.12 would be seen as about 0.38. This is the value to blend
 * with there for an opacity to be seen as given. On a light stage the plain value is
 * already close, because the eye compresses differences between bright tones.
 */
const shownOnDark = (opacity: number) => Math.pow(opacity, 2.2)

const smoothstep = (lo: number, hi: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)))
  return t * t * (3 - 2 * t)
}

/**
 * The best sampled bitstring as a side per node. A bitstring and its complement are the
 * same cut, so take whichever agrees with where the nodes already are.
 */
export function sidesFromBits(bits: string, z: readonly number[]): number[] {
  const sides = Array.from(bits, (bit) => (bit === '0' ? 1 : -1))
  const agreement = sides.reduce((sum, side, i) => sum + side * (z[i] ?? 0), 0)
  return agreement < 0 ? sides.map((side) => -side) : sides
}

/** How far out the camera must be for both lobes to fit across the viewport. */
export function cameraDistance(aspect: number, fovDegrees: number): number {
  const halfTan = Math.tan((fovDegrees * Math.PI) / 360)
  return Math.max(CLOSEST_CAMERA, FRAME_HALF_WIDTH / (halfTan * aspect))
}

type Triple = [number, number, number]

export class GraphView {
  /** Add this to the scene. */
  readonly root = new Group()
  readonly nodes: InstancedMesh<IcosahedronGeometry, MeshStandardMaterial>
  readonly edges: LineSegments2
  /** The faint plane between the lobes that marks the final cut. */
  readonly cutPlane = new Group()

  private readonly hello: HelloMessage
  private readonly tokens: SceneTokens
  private readonly layout: Layout
  private readonly glow: InstancedBufferAttribute
  private readonly widths: InstancedBufferAttribute
  private readonly edgePositions: InstancedInterleavedBuffer
  private readonly edgeColors: InstancedInterleavedBuffer
  private readonly cutMaterials: ReturnType<typeof createCutMaterials>
  private readonly planeGeometry = new PlaneGeometry(CUT_PLANE_SIZE, CUT_PLANE_SIZE)
  private readonly shown: (opacity: number) => number

  // what is on screen, trailing the simulation and the streamed values
  private readonly positions: Float32Array
  private readonly sides: Float32Array
  private readonly cuts: Float32Array
  private readonly colors: Float32Array
  // what the current frame asks for
  private readonly targetSides: Float32Array
  private readonly targetCuts: Float32Array

  private frame: Frame | null = null
  private collapsed = false
  private collapsedFor = 0
  private cutShown = 0
  private backlog = 0

  constructor(hello: HelloMessage, tokens: SceneTokens) {
    const { n, edges } = hello.graph
    this.hello = hello
    this.tokens = tokens
    this.shown = tokens.blend === 'add' ? shownOnDark : (opacity) => opacity
    this.layout = createLayout(n, edges, hello.run_id)

    this.nodes = new InstancedMesh(new IcosahedronGeometry(1, 3), createNodeMaterial(), n)
    this.glow = new InstancedBufferAttribute(new Float32Array(n).fill(glowFor(0) * tokens.glow), 1)
    this.nodes.geometry.setAttribute('instanceGlow', this.glow)
    this.nodes.setColorAt(0, tokens.background) // allocates the per-instance colours
    this.nodes.frustumCulled = false // instance bounds change every frame

    const geometry = new LineSegmentsGeometry()
    geometry.setPositions(new Float32Array(edges.length * 6))
    geometry.setColors(new Float32Array(edges.length * 6))
    this.widths = new InstancedBufferAttribute(new Float32Array(edges.length).fill(1), 1)
    geometry.setAttribute('instanceWidth', this.widths)
    this.edges = new LineSegments2(geometry, createEdgeMaterial(tokens.blend))
    this.edges.frustumCulled = false
    // setPositions and setColors each made one interleaved buffer; write into those from now on
    const buffer = (name: string) =>
      (geometry.getAttribute(name) as InterleavedBufferAttribute).data as InstancedInterleavedBuffer
    this.edgePositions = buffer('instanceStart')
    this.edgeColors = buffer('instanceColorStart')

    this.cutMaterials = createCutMaterials(tokens.text)
    this.cutPlane.add(
      new Mesh(this.planeGeometry, this.cutMaterials.fill),
      new LineSegments(new EdgesGeometry(this.planeGeometry), this.cutMaterials.outline),
    )
    this.cutPlane.rotation.y = Math.PI / 2 // facing along x, the partition axis
    this.cutPlane.visible = false

    this.positions = new Float32Array(this.layout.nodes.flatMap((node) => [node.x, node.y, node.z]))
    this.sides = new Float32Array(n)
    this.cuts = new Float32Array(edges.length).fill(0.5)
    this.colors = new Float32Array(n * 3)
    this.targetSides = new Float32Array(n)
    this.targetCuts = new Float32Array(edges.length).fill(0.5)

    this.root.add(this.edges, this.nodes, this.cutPlane)
    this.update(0, null)
  }

  /** Where node i is drawn. */
  position(i: number): Triple {
    return [this.positions[i * 3], this.positions[i * 3 + 1], this.positions[i * 3 + 2]]
  }

  /** The colour node i is drawn in, in linear RGB. */
  color(i: number): Triple {
    return [this.colors[i * 3], this.colors[i * 3 + 1], this.colors[i * 3 + 2]]
  }

  /** How strongly node i emits. */
  glowOf(i: number): number {
    return this.glow.array[i]
  }

  /** The colour edge e is composed with at its first end: its opacity is folded in. */
  edgeColor(e: number): Triple {
    const colors = this.edgeColors.array
    return [colors[e * 6], colors[e * 6 + 1], colors[e * 6 + 2]]
  }

  /** Advance by `delta` seconds toward what the store shows. Call once per rendered frame. */
  update(delta: number, state: RunState | null): void {
    const frame = state !== null && state.hello === this.hello ? currentFrame(state) : null
    const done = state?.done ?? null
    // On the final frame of a finished run the scene shows the best sampled bitstring, a
    // definite cut. Everywhere else it shows the streamed expectations.
    const collapsed =
      state !== null && done !== null && frame !== null && state.cursor === state.frames.length - 1
    if (frame !== null && (frame !== this.frame || collapsed !== this.collapsed)) {
      this.retarget(frame, collapsed && done !== null ? done.best.bits : null)
    }

    // Physics at a fixed rate, whatever the display's refresh rate. Hot while the run is
    // live; once it has ended and had time to settle, it cools and comes to rest.
    this.collapsedFor = collapsed ? this.collapsedFor + delta : 0
    this.layout.setHot(this.collapsedFor < SETTLE_SECONDS)
    this.backlog += delta
    while (this.backlog >= 1 / SIMULATION_HZ) {
      this.layout.tick()
      this.backlog -= 1 / SIMULATION_HZ
    }

    this.drawNodes(delta)
    this.drawEdges(delta)

    this.cutShown += ((collapsed ? 1 : 0) - this.cutShown) * easing(CUT_EASE, delta)
    this.cutPlane.visible = this.cutShown > 0.01
    this.cutMaterials.fill.opacity = this.shown(CUT_PLANE_OPACITY) * this.cutShown
    this.cutMaterials.outline.opacity = this.shown(CUT_OUTLINE_OPACITY) * this.cutShown
  }

  dispose(): void {
    this.nodes.geometry.dispose()
    this.nodes.material.dispose()
    this.edges.geometry.dispose()
    this.edges.material.dispose()
    this.planeGeometry.dispose()
    this.cutMaterials.fill.dispose()
    this.cutMaterials.outline.dispose()
  }

  private retarget(frame: Frame, bestBits: string | null): void {
    const { edges } = this.hello.graph
    this.frame = frame
    this.collapsed = bestBits !== null
    this.collapsedFor = 0
    if (bestBits !== null) {
      const sides = sidesFromBits(bestBits, frame.z)
      this.targetSides.set(sides)
      edges.forEach(([i, j], e) => (this.targetCuts[e] = sides[i] === sides[j] ? 0 : 1))
    } else {
      this.targetSides.set(frame.z)
      this.targetCuts.set(frame.cut_prob)
    }
    this.layout.setObservables(this.targetSides, this.targetCuts)
  }

  /** Position, size, colour and glow of every node. */
  private drawNodes(delta: number): void {
    const move = easing(POSITION_EASE, delta)
    const blend = easing(VALUE_EASE, delta)
    const matrix = this.nodes.instanceMatrix.array
    const rgb: Triple = [0, 0, 0]
    this.layout.nodes.forEach((node, i) => {
      const p = i * 3
      this.positions[p] += (node.x - this.positions[p]) * move
      this.positions[p + 1] += (node.y - this.positions[p + 1]) * move
      this.positions[p + 2] += (node.z - this.positions[p + 2]) * move
      this.sides[i] += (this.targetSides[i] - this.sides[i]) * blend

      const m = i * 16
      matrix.fill(0, m, m + 16)
      matrix[m] = matrix[m + 5] = matrix[m + 10] = node.radius
      matrix[m + 12] = this.positions[p]
      matrix[m + 13] = this.positions[p + 1]
      matrix[m + 14] = this.positions[p + 2]
      matrix[m + 15] = 1

      this.colors.set(mixColor(this.sides[i], this.tokens.palette, rgb), p)
      this.glow.array[i] = glowFor(this.sides[i]) * this.tokens.glow
    })
    this.nodes.instanceMatrix.needsUpdate = true
    this.glow.needsUpdate = true
    if (this.nodes.instanceColor !== null) {
      this.nodes.instanceColor.array.set(this.colors)
      this.nodes.instanceColor.needsUpdate = true
    }
  }

  /**
   * An edge unlikely to be cut is a dim neutral line. A likely cut brightens, thickens and
   * takes its two endpoints' colours.
   */
  private drawEdges(delta: number): void {
    const blend = easing(VALUE_EASE, delta)
    const positions = this.edgePositions.array
    const colors = this.edgeColors.array
    const { neutral } = this.tokens.palette
    this.hello.graph.edges.forEach(([i, j], e) => {
      this.cuts[e] += (this.targetCuts[e] - this.cuts[e]) * blend
      const cut = this.cuts[e]
      const opacity = this.shown(0.12 + 0.78 * cut)
      const tint = smoothstep(0.5, 0.7, cut)
      // what a fully transparent edge leaves the stage as: add nothing, or multiply by one
      const clear = this.tokens.blend === 'add' ? 0 : 1
      const o = e * 6
      for (let c = 0; c < 3; c++) {
        positions[o + c] = this.positions[i * 3 + c]
        positions[o + 3 + c] = this.positions[j * 3 + c]
        const from = neutral[c] + (this.colors[i * 3 + c] - neutral[c]) * tint
        const to = neutral[c] + (this.colors[j * 3 + c] - neutral[c]) * tint
        colors[o + c] = clear + (from - clear) * opacity
        colors[o + 3 + c] = clear + (to - clear) * opacity
      }
      this.widths.array[e] = 1 + 1.5 * cut
    })
    this.edgePositions.needsUpdate = true
    this.edgeColors.needsUpdate = true
    this.widths.needsUpdate = true
  }
}
