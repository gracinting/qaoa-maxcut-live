import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import liveFixture from './__fixtures__/live.json'
import runFixture from './__fixtures__/run.json'
import type { RunFile } from './protocol.gen'
import { ReplaySource } from './ReplaySource'
import type { RunMessage, StartRequest } from './RunSource'

// The same run, seen both ways. `python -m server.codegen` writes both files: run.json with
// the recorder, live.json by capturing what the server's Session sends for the same request.
const run = runFixture as unknown as RunFile
const live = liveFixture as unknown as RunMessage[]
const LAST = run.frames.length - 1

function request(stepsPerSecond = 60): StartRequest {
  return {
    graph: { kind: 'ring', n: 8, seed: 7 },
    p: 1,
    optimizer: run.meta.optimizer,
    steps_per_s: stepsPerSecond,
  }
}

function fakeFetch(body: unknown, status = 200): typeof fetch {
  const response = { ok: status < 400, status, json: () => Promise.resolve(body) }
  return () => Promise.resolve(response as Response)
}

async function connected(body: unknown = run) {
  const source = new ReplaySource('/runs/fixture.json', { fetch: fakeFetch(body) })
  await source.connect()
  const messages: RunMessage[] = []
  const unsubscribe = source.subscribe((msg) => messages.push(msg))
  return { source, messages, unsubscribe }
}

const types = (messages: RunMessage[]) => messages.map((m) => m.type)
const steps = (messages: RunMessage[]) =>
  messages.flatMap((m) => (m.type === 'frame' ? [m.step] : []))

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('ReplaySource', () => {
  it('replays a run file as the message sequence the live server sent', async () => {
    const { source, messages } = await connected()
    source.start(request())
    vi.runAllTimers()
    expect(live).toHaveLength(run.frames.length + 2)
    expect(messages).toEqual(live)
  })

  it('can seek but is not live', async () => {
    const { source } = await connected()
    expect(source.capabilities).toEqual({ seek: true, live: false })
  })

  it('answers start with hello and frame 0 at once, like the server', async () => {
    const { source, messages } = await connected()
    source.start(request(1))
    expect(types(messages)).toEqual(['hello', 'frame'])
    expect(messages[0]).toEqual(live[0])
    expect(messages[0]).not.toHaveProperty('created')
    expect(messages[0]).not.toHaveProperty('wall_ms')
  })

  it('paces frames at the requested speed', async () => {
    const { source, messages } = await connected()
    source.start(request(10))
    vi.advanceTimersByTime(1000)
    expect(steps(messages)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    vi.advanceTimersByTime(99)
    expect(steps(messages).at(-1)).toBe(10)
    vi.advanceTimersByTime(1)
    expect(steps(messages).at(-1)).toBe(11)
  })

  it('holds frames while paused and resumes from the next step', async () => {
    const { source, messages } = await connected()
    source.start(request(10))
    vi.advanceTimersByTime(250)
    source.pause()
    vi.advanceTimersByTime(5000)
    expect(steps(messages)).toEqual([0, 1, 2])
    source.resume()
    vi.advanceTimersByTime(0)
    expect(steps(messages)).toEqual([0, 1, 2, 3])
    vi.advanceTimersByTime(100)
    expect(steps(messages).at(-1)).toBe(4)
  })

  it('applies a new speed without waiting out the old interval', async () => {
    const { source, messages } = await connected()
    source.start(request(1))
    vi.advanceTimersByTime(100)
    source.setSpeed(50) // the next frame is now due 20 ms after frame 0, which has passed
    vi.advanceTimersByTime(0)
    expect(steps(messages)).toEqual([0, 1])
    vi.advanceTimersByTime(40)
    expect(steps(messages)).toEqual([0, 1, 2, 3])
  })

  it('stops with done carrying the last emitted step', async () => {
    const { source, messages } = await connected()
    source.start(request(10))
    vi.advanceTimersByTime(250)
    source.stop()
    const done = messages.at(-1)
    expect(done).toMatchObject({ v: 1, type: 'done', step: 2, wall_ms: run.meta.wall_ms })
    vi.advanceTimersByTime(5000)
    expect(messages.at(-1)).toBe(done)
  })

  it('picks the best cut among the top bitstrings of the last frame', async () => {
    const { source, messages } = await connected()
    source.start(request())
    vi.runAllTimers()
    const done = messages.at(-1)
    const top = run.frames[LAST].top
    const bestCut = Math.max(...top.map(([, , cut]) => cut))
    const [bits] = top.find(([, , cut]) => cut === bestCut)! // first of equals: most probable
    expect(done).toMatchObject({
      type: 'done',
      step: LAST,
      best: { bits, cut: bestCut, ratio: bestCut / run.meta.c_max },
    })
  })

  it('seek emits the requested frame and playback continues after it', async () => {
    const { source, messages } = await connected()
    source.start(request(10))
    source.pause()
    source.seek(12)
    expect(messages.at(-1)).toEqual({ v: 1, type: 'frame', ...run.frames[12] })
    vi.advanceTimersByTime(1000)
    expect(steps(messages)).toEqual([0, 12]) // still paused
    source.resume()
    vi.advanceTimersByTime(0)
    expect(steps(messages)).toEqual([0, 12, 13])
  })

  it('seek while playing restarts the interval from the new frame', async () => {
    const { source, messages } = await connected()
    source.start(request(10))
    vi.advanceTimersByTime(50)
    source.seek(5)
    vi.advanceTimersByTime(99)
    expect(steps(messages)).toEqual([0, 5])
    vi.advanceTimersByTime(1)
    expect(steps(messages)).toEqual([0, 5, 6])
  })

  it('seek clamps to the recorded range', async () => {
    const { source, messages } = await connected()
    source.start(request(10))
    source.pause()
    source.seek(999)
    expect(steps(messages).at(-1)).toBe(LAST)
    source.seek(-3)
    expect(steps(messages).at(-1)).toBe(0)
    source.seek(4.7)
    expect(steps(messages).at(-1)).toBe(4)
  })

  it('seek after done rewinds into a paused run that can finish again', async () => {
    const { source, messages } = await connected()
    source.start(request())
    vi.runAllTimers()
    expect(messages.at(-1)?.type).toBe('done')
    source.seek(LAST - 1)
    source.resume()
    vi.runAllTimers()
    expect(types(messages).slice(-3)).toEqual(['frame', 'frame', 'done'])
    expect(steps(messages).slice(-2)).toEqual([LAST - 1, LAST])
  })

  it('can start again after done', async () => {
    const { source, messages } = await connected()
    source.start(request())
    vi.runAllTimers()
    source.start(request())
    vi.runAllTimers()
    expect(messages).toEqual([...live, ...live])
  })

  it('answers a second start with already_running and keeps playing', async () => {
    const { source, messages } = await connected()
    source.start(request(10))
    source.start(request(10))
    expect(messages.at(-1)).toMatchObject({ v: 1, type: 'error', code: 'already_running' })
    vi.advanceTimersByTime(100)
    expect(steps(messages)).toEqual([0, 1])
  })

  it('answers controls with no run in progress with bad_request', async () => {
    const { source, messages } = await connected()
    source.pause()
    source.resume()
    source.stop()
    source.seek(3)
    expect(messages).toHaveLength(4)
    for (const msg of messages) expect(msg).toMatchObject({ type: 'error', code: 'bad_request' })
  })

  it('answers a speed outside 1 to 60 with limit_exceeded', async () => {
    const { source, messages } = await connected()
    source.setSpeed(61)
    source.start(request(0.5))
    expect(messages.map((m) => (m.type === 'error' ? m.code : m.type))).toEqual([
      'limit_exceeded',
      'limit_exceeded',
    ])
  })

  it('stops delivering after unsubscribe and after close', async () => {
    const { source, messages, unsubscribe } = await connected()
    const second: RunMessage[] = []
    source.subscribe((msg) => second.push(msg))
    source.start(request(10))
    unsubscribe()
    vi.advanceTimersByTime(100)
    expect(steps(messages)).toEqual([0])
    expect(steps(second)).toEqual([0, 1])
    source.close()
    vi.advanceTimersByTime(5000)
    expect(steps(second)).toEqual([0, 1])
  })

  it('rejects a run file of another version', async () => {
    const source = new ReplaySource('/runs/v2.json', { fetch: fakeFetch({ ...run, version: 2 }) })
    await expect(source.connect()).rejects.toThrow(/version/)
  })

  it('rejects a missing run file', async () => {
    const source = new ReplaySource('/runs/missing.json', { fetch: fakeFetch(null, 404) })
    await expect(source.connect()).rejects.toThrow(/404/)
  })

  it('refuses to start before connect', () => {
    const source = new ReplaySource('/runs/fixture.json', { fetch: fakeFetch(run) })
    expect(() => source.start(request())).toThrow(/connect/)
  })
})
