import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import run from '../transport/__fixtures__/run.json'
import {
  helloFromMeta,
  ReplaySource,
  type ConnectionStatus,
  type RunFile,
  type RunListener,
  type RunMessage,
  type RunSource,
  type StartRequest,
} from '../transport'
import { RunController } from './controller'
import { createRunStore, currentFrame, DEFAULT_CHOICE } from './store'

const file = run as unknown as RunFile
const LAST = file.frames.length - 1

/** A live source driven by the test: it records what it is asked and emits on demand. */
class FakeLive implements RunSource {
  readonly capabilities = { seek: false, live: true }
  calls: string[] = []
  requests: StartRequest[] = []
  connected = true
  failConnect = false
  format: 'json' | 'msgpack' | undefined
  onStatus: (status: ConnectionStatus) => void = () => undefined
  private listeners = new Set<RunListener>()

  connect(): Promise<void> {
    return this.failConnect ? Promise.reject(new Error('no backend')) : Promise.resolve()
  }
  start(req: StartRequest): void {
    this.record('start')
    this.requests.push(req)
  }
  pause(): void {
    this.record('pause')
  }
  resume(): void {
    this.record('resume')
  }
  stop(): void {
    this.record('stop')
  }
  setSpeed(stepsPerSecond: number): void {
    this.record(`speed ${stepsPerSecond}`)
  }
  subscribe(cb: RunListener): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }
  close(): void {
    this.calls.push('close')
  }
  emit(msg: RunMessage): void {
    for (const listener of [...this.listeners]) listener(msg)
  }
  frame(step: number): void {
    this.emit({ v: 1, type: 'frame', ...file.frames[step] })
  }
  hello(): void {
    this.emit(helloFromMeta(file.meta))
  }
  done(step: number): void {
    const best = { bits: '01010101', cut: 8, ratio: 1 }
    this.emit({ v: 1, type: 'done', step, best, wall_ms: 5 })
  }
  private record(call: string): void {
    if (!this.connected) throw new Error('WebSocketSource: not connected')
    this.calls.push(call)
  }
}

function setup() {
  const store = createRunStore()
  const live = new FakeLive()
  const fetchRun = vi.fn(() =>
    Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(file) } as Response),
  )
  const controller = new RunController(store, {
    replay: (url) => new ReplaySource(url, { fetch: fetchRun }),
    live: (_url, onStatus, format) => {
      live.onStatus = onStatus
      live.format = format
      return live
    },
  })
  const steps = () => store.getState().frames.map((f) => f.step)
  const shown = () => currentFrame(store.getState())?.step
  return { store, controller, live, fetchRun, steps, shown, state: () => store.getState() }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('RunController with a replay', () => {
  it('loads the file and waits for play', async () => {
    const { controller, state, fetchRun } = setup()
    await controller.openReplay('/runs/a.json')
    expect(fetchRun).toHaveBeenCalledWith('/runs/a.json')
    expect(state()).toMatchObject({ sourceKind: 'replay', connection: 'open', hello: null })
    controller.play()
    expect(state().hello?.run_id).toBe(file.meta.run_id)
    expect(state()).toMatchObject({ playing: true, cursor: 0 })
  })

  it('autoplays at the stored speed', async () => {
    const { controller, state, steps } = setup()
    state().setSpeed(10)
    await controller.openReplay('/runs/a.json', { autoplay: true })
    vi.advanceTimersByTime(300)
    expect(steps()).toEqual([0, 1, 2, 3])
  })

  it('pauses and resumes', async () => {
    const { controller, state, steps } = setup()
    state().setSpeed(10)
    await controller.openReplay('/runs/a.json', { autoplay: true })
    vi.advanceTimersByTime(100)
    controller.pause()
    expect(state().playing).toBe(false)
    vi.advanceTimersByTime(1000)
    expect(steps()).toEqual([0, 1])
    controller.toggle()
    expect(state().playing).toBe(true)
    vi.advanceTimersByTime(0)
    expect(steps()).toEqual([0, 1, 2])
    controller.toggle()
    expect(state().playing).toBe(false)
  })

  it('steps one frame at a time in both directions, pausing first', async () => {
    const { controller, state, shown, steps } = setup()
    state().setSpeed(10)
    await controller.openReplay('/runs/a.json', { autoplay: true })
    vi.advanceTimersByTime(200)
    controller.step(-1)
    expect(state().playing).toBe(false)
    expect(shown()).toBe(1)
    controller.step(-1)
    controller.step(-1) // already at the first frame
    expect(shown()).toBe(0)
    controller.step(1)
    controller.step(1)
    controller.step(1) // one past what was played: the next recorded frame
    expect(shown()).toBe(3)
    expect(steps()).toEqual([0, 1, 2, 3])
    vi.advanceTimersByTime(1000)
    expect(shown()).toBe(3)
  })

  it('stepping forward from a fresh file shows frame 0 and stays paused', async () => {
    const { controller, state, shown } = setup()
    await controller.openReplay('/runs/a.json')
    controller.step(1)
    expect(shown()).toBe(0)
    expect(state().playing).toBe(false)
    vi.advanceTimersByTime(1000)
    expect(shown()).toBe(0)
  })

  it('does not step past the end', async () => {
    const { controller, state, shown } = setup()
    state().setSpeed(60)
    await controller.openReplay('/runs/a.json', { autoplay: true })
    vi.runAllTimers()
    expect(state().done?.step).toBe(LAST)
    controller.step(1)
    expect(shown()).toBe(LAST)
    expect(state().done).not.toBeNull()
  })

  it('play after the end starts over', async () => {
    const { controller, state, steps } = setup()
    state().setSpeed(60)
    await controller.openReplay('/runs/a.json', { autoplay: true })
    vi.runAllTimers()
    controller.play()
    expect(state()).toMatchObject({ playing: true, done: null, runSeq: 2 })
    expect(steps()).toEqual([0])
  })

  it('play after stepping back from the end continues to the end', async () => {
    const { controller, state, shown } = setup()
    state().setSpeed(60)
    await controller.openReplay('/runs/a.json', { autoplay: true })
    vi.runAllTimers()
    controller.step(-1)
    controller.step(-1)
    expect(shown()).toBe(LAST - 2)
    controller.play()
    vi.runAllTimers()
    expect(shown()).toBe(LAST)
    expect(state()).toMatchObject({ playing: false, runSeq: 1 })
    expect(state().frames).toHaveLength(LAST + 1)
  })

  it('changes speed while playing and clamps it', async () => {
    const { controller, state, steps } = setup()
    state().setSpeed(1)
    await controller.openReplay('/runs/a.json', { autoplay: true })
    controller.setSpeed(50)
    vi.advanceTimersByTime(40)
    expect(steps()).toEqual([0, 1, 2])
    controller.setSpeed(900)
    expect(state().speed).toBe(60)
    expect(state().error).toBeNull()
  })

  it('seeks anywhere in the recording, filling in the frames it skips over', async () => {
    const { controller, state, shown, steps } = setup()
    state().setSpeed(10)
    await controller.openReplay('/runs/a.json', { autoplay: true })
    vi.advanceTimersByTime(100)
    controller.seek(12)
    expect(state().playing).toBe(false)
    expect(shown()).toBe(12)
    expect(steps()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) // no gaps
    controller.seek(4)
    expect(shown()).toBe(4)
    expect(steps()).toHaveLength(13)
    controller.seek(999)
    expect(shown()).toBe(LAST)
    controller.seek(-5)
    expect(shown()).toBe(0)
    controller.play()
    vi.advanceTimersByTime(0)
    expect(shown()).toBe(1)
  })

  it('seeks in a file that has not been played yet, and holds there', async () => {
    const { controller, state, shown } = setup()
    await controller.openReplay('/runs/a.json')
    controller.seek(7)
    expect(shown()).toBe(7)
    expect(state()).toMatchObject({ playing: false })
    expect(state().frames).toHaveLength(8)
    vi.advanceTimersByTime(2000)
    expect(shown()).toBe(7)
  })

  it('seeks back from the end and can play to the end again', async () => {
    const { controller, state, shown } = setup()
    state().setSpeed(60)
    await controller.openReplay('/runs/a.json', { autoplay: true })
    vi.runAllTimers()
    controller.seek(3)
    expect(shown()).toBe(3)
    controller.play()
    vi.runAllTimers()
    expect(shown()).toBe(LAST)
    expect(state().runSeq).toBe(1)
  })

  it('reports a file that cannot be loaded', async () => {
    const store = createRunStore()
    const controller = new RunController(store, {
      replay: (url) =>
        new ReplaySource(url, {
          fetch: () => Promise.resolve({ ok: false, status: 404 } as Response),
        }),
    })
    await controller.openReplay('/runs/missing.json', { autoplay: true })
    expect(store.getState().connection).toBe('failed')
    expect(store.getState().problem).toMatch(/404/)
    controller.play() // nothing to play: no throw
  })

  it('ignores a file that finishes loading after another was opened', async () => {
    const { controller, state } = setup()
    const first = controller.openReplay('/runs/a.json', { autoplay: true })
    const second = controller.openReplay('/runs/b.json')
    await Promise.all([first, second])
    expect(state().hello).toBeNull() // only the first asked to autoplay, and it was replaced
    expect(state().connection).toBe('open')
  })
})

describe('RunController with a live backend', () => {
  it('connects, then starts the chosen graph on play', async () => {
    const { controller, live, state } = setup()
    state().setSpeed(20)
    state().setChoice({ ...DEFAULT_CHOICE, kind: 'regular3', n: 10, seed: 4, p: 2 })
    await controller.openLive('ws://test/ws')
    live.onStatus('open')
    expect(state()).toMatchObject({ sourceKind: 'live', connection: 'open', playing: false })
    controller.play()
    expect(live.requests).toEqual([
      {
        graph: { kind: 'regular3', n: 10, seed: 4 },
        p: 2,
        optimizer: { name: 'adam', lr: 0.05, steps: 200, init: 'random', seed: 4 },
        steps_per_s: 20,
      },
    ])
  })

  it('sends the chosen optimizer, and asks for a recording only when wanted', async () => {
    const { controller, live, state } = setup()
    await controller.openLive('ws://test/ws')
    controller.play()
    expect(live.requests[0].optimizer.name).toBe('adam')
    expect(live.requests[0]).not.toHaveProperty('record')
    live.hello()
    live.frame(0)
    live.done(0)
    state().setChoice({ ...DEFAULT_CHOICE, optimizer: 'spsa', record: true })
    controller.play()
    expect(live.requests[1].optimizer.name).toBe('spsa')
    expect(live.requests[1].record).toBe(true)
  })

  it('asks the backend for the wire format it was given', async () => {
    const { controller, live } = setup()
    await controller.openLive('ws://test/ws')
    expect(live.format).toBe('json')
    await controller.openLive('ws://test/ws', 'msgpack')
    expect(live.format).toBe('msgpack')
  })

  it('cannot seek: a live run has no file to seek in', async () => {
    const { controller, live, shown } = setup()
    await controller.openLive('ws://test/ws')
    controller.play()
    live.hello()
    live.frame(0)
    live.frame(1)
    live.calls = []
    controller.seek(0)
    expect(live.calls).toEqual([])
    expect(shown()).toBe(1)
  })

  it('replays a run the server recorded, from the server', async () => {
    const { controller, live, state, fetchRun } = setup()
    await controller.openLive('wss://backend.example/ws')
    controller.play()
    live.hello()
    live.frame(0)
    live.emit({
      v: 1,
      type: 'done',
      step: 0,
      best: { bits: '01010101', cut: 8, ratio: 1 },
      wall_ms: 5,
      recorded: '/runs/ring-8-p1-s7-20261111T010203004.json',
    })
    expect(controller.recordingUrl()).toBe(
      'https://backend.example/runs/ring-8-p1-s7-20261111T010203004.json',
    )
    await controller.replayRecording()
    expect(fetchRun).toHaveBeenCalledWith(
      'https://backend.example/runs/ring-8-p1-s7-20261111T010203004.json',
    )
    expect(state()).toMatchObject({ sourceKind: 'replay', playing: true })
    expect(live.calls).toContain('close')
  })

  it('has no recording to replay when the run was not recorded', async () => {
    const { controller, live } = setup()
    await controller.openLive('ws://test/ws')
    controller.play()
    live.hello()
    live.frame(0)
    live.done(0)
    expect(controller.recordingUrl()).toBeNull()
  })

  it('pauses, resumes and forwards the speed', async () => {
    const { controller, live, state } = setup()
    await controller.openLive('ws://test/ws')
    controller.play()
    live.hello()
    live.frame(0)
    controller.pause()
    controller.play()
    controller.setSpeed(30)
    expect(live.calls).toEqual(['start', 'pause', 'resume', 'speed 30'])
    expect(state().playing).toBe(true)
  })

  it('single step resumes for exactly one frame', async () => {
    const { controller, live, state } = setup()
    await controller.openLive('ws://test/ws')
    controller.play()
    live.hello()
    live.frame(0)
    controller.pause()
    live.calls = []
    controller.step(1)
    expect(live.calls).toEqual(['resume'])
    expect(state().playing).toBe(false)
    live.frame(1)
    expect(live.calls).toEqual(['resume', 'pause'])
    live.frame(2) // a frame that was already on its way
    expect(live.calls).toEqual(['resume', 'pause'])
  })

  it('cannot step backwards: a live run has no rewind', async () => {
    const { controller, live, shown } = setup()
    await controller.openLive('ws://test/ws')
    controller.play()
    live.hello()
    live.frame(0)
    live.frame(1)
    live.calls = []
    controller.step(-1)
    expect(live.calls).toEqual([])
    expect(shown()).toBe(1)
  })

  it('a new graph stops the current run and starts when it has ended', async () => {
    const { controller, live, state } = setup()
    await controller.openLive('ws://test/ws')
    controller.play()
    live.hello()
    live.frame(0)
    controller.newRun({ ...DEFAULT_CHOICE, kind: 'ring', n: 8, seed: 1, p: 1 })
    expect(live.calls).toEqual(['start', 'stop'])
    live.done(0)
    expect(live.calls).toEqual(['start', 'stop', 'start'])
    expect(live.requests[1].graph).toEqual({ kind: 'ring', n: 8, seed: 1 })
    expect(state().choice).toMatchObject({ kind: 'ring', n: 8, seed: 1, p: 1 })
  })

  it('a new graph starts at once when nothing is running', async () => {
    const { controller, live } = setup()
    await controller.openLive('ws://test/ws')
    controller.newRun({ ...DEFAULT_CHOICE, kind: 'ring', n: 8, seed: 1, p: 1 })
    expect(live.calls).toEqual(['start'])
  })

  it('play after done starts a new run', async () => {
    const { controller, live } = setup()
    await controller.openLive('ws://test/ws')
    controller.play()
    live.hello()
    live.frame(0)
    live.done(0)
    controller.play()
    expect(live.calls).toEqual(['start', 'start'])
  })

  it('falls idle when the connection drops, because the server ended the run', async () => {
    const { controller, live, state } = setup()
    await controller.openLive('ws://test/ws')
    live.onStatus('open')
    controller.play()
    live.hello()
    live.frame(0)
    live.onStatus('reconnecting')
    expect(state()).toMatchObject({ connection: 'reconnecting', playing: false })
    expect(state().problem).toMatch(/reconnect/i)
    live.onStatus('open')
    expect(state().problem).toBeNull()
    controller.play()
    expect(live.calls).toEqual(['start', 'start'])
  })

  it('reports a backend that is not there', async () => {
    const { controller, live, state } = setup()
    live.failConnect = true
    await controller.openLive('ws://test/ws')
    expect(state().connection).toBe('failed')
    expect(state().problem).toMatch(/ws:\/\/test\/ws/)
  })

  it('turns a failed send into a message, not an exception', async () => {
    const { controller, live, state } = setup()
    await controller.openLive('ws://test/ws')
    live.connected = false
    controller.play()
    expect(state().problem).toMatch(/not connected/)
    expect(state().playing).toBe(false)
  })

  it('closes the old source when switching, and ignores what it says afterwards', async () => {
    const { controller, live, state } = setup()
    await controller.openLive('ws://test/ws')
    await controller.openReplay('/runs/a.json')
    expect(live.calls).toContain('close')
    live.hello()
    expect(state().hello).toBeNull()
    expect(state().sourceKind).toBe('replay')
  })
})
