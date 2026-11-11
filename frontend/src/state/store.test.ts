import { beforeEach, describe, expect, it } from 'vitest'
import live from '../transport/__fixtures__/live.json'
import type { RunMessage } from '../transport'
import { createRunStore, currentFrame, paramSeries, ratioSeries } from './store'

const messages = live as unknown as RunMessage[]
const hello = messages[0]
const frames = messages.filter((m) => m.type === 'frame')
const done = messages.at(-1)!

let store: ReturnType<typeof createRunStore>
const state = () => store.getState()
const receive = (...msgs: RunMessage[]) => {
  msgs.forEach((msg) => state().receive(msg))
}

beforeEach(() => {
  store = createRunStore()
})

describe('run store', () => {
  it('starts empty, on replay, paused', () => {
    expect(state()).toMatchObject({
      hello: null,
      frames: [],
      cursor: -1,
      playing: false,
      speed: 12,
      sourceKind: 'replay',
      done: null,
    })
    expect(currentFrame(state())).toBeNull()
  })

  it('hello begins a run', () => {
    receive(hello)
    expect(state().hello).toBe(hello)
    expect(state().playing).toBe(true)
    expect(state().runSeq).toBe(1)
  })

  it('appends frames and follows the newest', () => {
    receive(hello, ...frames.slice(0, 5))
    expect(state().frames).toHaveLength(5)
    expect(state().cursor).toBe(4)
    expect(currentFrame(state())).toBe(frames[4])
  })

  it('a frame it already has only moves the cursor: that is a seek', () => {
    receive(hello, ...frames.slice(0, 5))
    const before = state().frames
    receive(frames[1])
    expect(state().cursor).toBe(1)
    expect(state().frames).toBe(before)
    expect(currentFrame(state())).toBe(frames[1])
    receive(frames[2])
    expect(state().cursor).toBe(2)
    expect(state().frames).toBe(before)
  })

  it('done ends playback and is kept', () => {
    receive(hello, ...frames, done)
    expect(state().done).toBe(done)
    expect(state().playing).toBe(false)
    expect(state().cursor).toBe(frames.length - 1)
  })

  it('a new hello clears the previous run', () => {
    receive(hello, ...frames, done, hello)
    expect(state()).toMatchObject({ frames: [], cursor: -1, done: null, playing: true, runSeq: 2 })
  })

  it('keeps the last error until the next run', () => {
    const error: RunMessage = { v: 1, type: 'error', code: 'bad_request', message: 'no run' }
    receive(error)
    expect(state().error).toBe(error)
    receive(hello)
    expect(state().error).toBeNull()
  })

  it('switching source clears the run but keeps the speed', () => {
    receive(hello, ...frames.slice(0, 3))
    state().setSpeed(30)
    state().setSource('live')
    expect(state()).toMatchObject({ sourceKind: 'live', hello: null, frames: [], speed: 30 })
  })

  it('clamps speed to 1 to 60', () => {
    state().setSpeed(500)
    expect(state().speed).toBe(60)
    state().setSpeed(0)
    expect(state().speed).toBe(1)
  })
})

describe('selectors', () => {
  it('ratioSeries is one ratio per frame', () => {
    receive(hello, ...frames)
    expect(ratioSeries(state())).toEqual(frames.map((f) => (f.type === 'frame' ? f.ratio : 0)))
  })

  it('paramSeries is one (gamma, beta) trail per layer', () => {
    receive(hello, ...frames.slice(0, 3))
    const trails = paramSeries(state())
    expect(trails).toHaveLength(1) // the fixture is p = 1
    expect(trails[0]).toHaveLength(3)
    const first = frames[0]
    if (first.type !== 'frame') throw new Error('fixture')
    expect(trails[0][0]).toEqual([first.gamma[0], first.beta[0]])
  })

  it('series keep their identity until a frame is added, so charts do not redraw on seek', () => {
    receive(hello, ...frames.slice(0, 5))
    const ratios = ratioSeries(state())
    const trails = paramSeries(state())
    receive(frames[2])
    state().setSpeed(20)
    expect(ratioSeries(state())).toBe(ratios)
    expect(paramSeries(state())).toBe(trails)
    receive(frames[5])
    expect(ratioSeries(state())).not.toBe(ratios)
    expect(ratioSeries(state())).toHaveLength(6)
  })
})
