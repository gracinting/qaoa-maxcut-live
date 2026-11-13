import { Color } from 'three'
import { describe, expect, it } from 'vitest'
import { createRunStore } from '../state/store'
import live from '../transport/__fixtures__/live.json'
import type { DoneMessage, HelloMessage, RunMessage } from '../transport'
import { mixColor } from './colors'
import { cameraDistance, GraphView, sidesFromBits } from './GraphView'
import type { SceneTokens } from './materials'

const messages = live as unknown as RunMessage[]
const hello = messages[0] as HelloMessage
const done = messages.at(-1) as DoneMessage
const tokens: SceneTokens = {
  palette: { a: [0.1, 0.8, 0.9], b: [0.9, 0.5, 0.0], neutral: [0.3, 0.35, 0.4] },
  background: new Color(0, 0, 0),
  text: new Color(1, 1, 1),
  blend: 'add',
  bloom: 0.5,
  glow: 1,
}

function stateAfter(received: RunMessage[]) {
  const store = createRunStore()
  received.forEach((msg) => {
    store.getState().receive(msg)
  })
  return store.getState()
}

/** Run the render loop for a while at 60 frames a second. */
function settle(view: GraphView, state: ReturnType<typeof stateAfter>, seconds: number) {
  for (let frame = 0; frame < seconds * 60; frame++) view.update(1 / 60, state)
}

describe('sidesFromBits', () => {
  it('reads bit 0 as partition A', () => {
    expect(sidesFromBits('0110', [0.5, -0.5, -0.5, 0.5])).toEqual([1, -1, -1, 1])
  })

  it('takes the complement when that is where the nodes already are', () => {
    // the same cut, written the other way round
    expect(sidesFromBits('1001', [0.5, -0.5, -0.5, 0.5])).toEqual([1, -1, -1, 1])
  })
})

describe('cameraDistance', () => {
  it('backs away as the viewport narrows, and has a closest distance when it is wide', () => {
    expect(cameraDistance(0.46, 45)).toBeGreaterThan(cameraDistance(1, 45))
    expect(cameraDistance(1, 45)).toBeGreaterThan(cameraDistance(1.6, 45))
    expect(cameraDistance(3, 45)).toBe(cameraDistance(2.4, 45))
  })
})

describe('GraphView', () => {
  it('holds one instance per node and one segment per edge', () => {
    const view = new GraphView(hello, tokens)
    expect(view.nodes.count).toBe(hello.graph.n)
    expect(view.edges.geometry.instanceCount).toBe(hello.graph.edges.length)
  })

  it('keeps an undecided graph together and grey', () => {
    const view = new GraphView(hello, tokens)
    const state = stateAfter(messages.slice(0, 2)) // hello and frame 0
    settle(view, state, 6)
    for (let i = 0; i < hello.graph.n; i++) {
      expect(Math.hypot(...view.position(i))).toBeLessThan(70)
      const z = state.frames[0].z[i]
      expect(Math.abs(z)).toBeLessThan(0.2)
      const expected = mixColor(z, tokens.palette)
      view.color(i).forEach((channel, c) => expect(channel).toBeCloseTo(expected[c], 3))
    }
    expect(view.cutPlane.visible).toBe(false)
  })

  it('ends a finished run as two sides, in their colours, with the cut plane between', () => {
    const view = new GraphView(hello, tokens)
    const state = stateAfter(messages)
    settle(view, state, 12)
    const lastFrame = state.frames[state.cursor]
    const sides = sidesFromBits(done.best.bits, lastFrame.z)
    sides.forEach((side, i) => {
      const [x] = view.position(i)
      expect(Math.sign(x)).toBe(side)
      expect(Math.abs(x)).toBeGreaterThan(25)
      const expected = side > 0 ? tokens.palette.a : tokens.palette.b
      view.color(i).forEach((channel, c) => expect(channel).toBeCloseTo(expected[c], 2))
    })
    expect(view.cutPlane.visible).toBe(true)
  })

  it('comes to rest after a finished run', () => {
    const view = new GraphView(hello, tokens)
    const state = stateAfter(messages)
    settle(view, state, 20)
    const before = view.position(0)
    settle(view, state, 1)
    view.position(0).forEach((value, axis) => expect(value).toBeCloseTo(before[axis], 2))
  })

  it('shows expectations again, without the plane, when a finished run is scrubbed back', () => {
    const view = new GraphView(hello, tokens)
    settle(view, stateAfter(messages), 8)
    expect(view.cutPlane.visible).toBe(true)
    settle(view, stateAfter([...messages, messages[3]]), 8) // a seek back to step 2
    expect(view.cutPlane.visible).toBe(false)
  })

  it('stays as it is when the store has moved on to another run', () => {
    const view = new GraphView(hello, tokens)
    settle(view, stateAfter(messages.slice(0, 6)), 2)
    const other = stateAfter([{ ...hello, run_id: 'another-run' }])
    expect(() => {
      settle(view, other, 1)
    }).not.toThrow()
  })

  it('adds light for an edge on a dark stage and takes light away on a light one', () => {
    // An undecided edge should be faint either way: nearly black when its colour is added
    // to a dark page, nearly white when its colour multiplies a light one.
    const state = stateAfter(messages.slice(0, 2))
    const dark = new GraphView(hello, tokens)
    const light = new GraphView(hello, { ...tokens, blend: 'multiply', bloom: 0, glow: 0.25 })
    settle(dark, state, 3)
    settle(light, state, 3)
    for (let edge = 0; edge < hello.graph.edges.length; edge++) {
      dark.edgeColor(edge).forEach((channel) => expect(channel).toBeLessThan(0.2))
      light.edgeColor(edge).forEach((channel) => expect(channel).toBeGreaterThan(0.5))
    }
  })

  it('glows less when the theme asks for less', () => {
    const state = stateAfter(messages)
    const dark = new GraphView(hello, tokens)
    const light = new GraphView(hello, { ...tokens, glow: 0.25 })
    settle(dark, state, 6)
    settle(light, state, 6)
    expect(dark.glowOf(0)).toBeCloseTo(1.2, 2)
    expect(light.glowOf(0)).toBeCloseTo(0.3, 2)
  })
})
