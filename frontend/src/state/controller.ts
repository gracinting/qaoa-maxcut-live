// Connects a RunSource to the store and turns the page's controls into calls on it.
// The controller is the only code that knows which source is live.
import {
  LIMITS,
  ReplaySource,
  WebSocketSource,
  type ConnectionStatus,
  type RunMessage,
  type RunSource,
  type StartRequest,
} from '../transport'
import { clampSpeed, type GraphChoice, type RunStore } from './store'

export interface SourceFactories {
  replay(url: string): RunSource
  live(url: string, onStatus: (status: ConnectionStatus) => void): RunSource
}

const defaultFactories: SourceFactories = {
  replay: (url) => new ReplaySource(url),
  live: (url, onStatus) => new WebSocketSource(url, { onStatus }),
}

/** Where the run is, as the source sees it. The store's `playing` is what the page shows. */
type Phase = 'idle' | 'running' | 'paused' | 'done'

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

export class RunController {
  private readonly store: RunStore
  private readonly factories: SourceFactories
  private source: RunSource | null = null
  private unsubscribe: (() => void) | null = null
  private phase: Phase = 'idle'
  private pauseAfterNextFrame = false
  private startAfterDone = false

  constructor(store: RunStore, factories: Partial<SourceFactories> = {}) {
    this.store = store
    this.factories = { ...defaultFactories, ...factories }
  }

  /** Load a recorded run. With `autoplay` it starts as soon as the file is in. */
  async openReplay(url: string, options: { autoplay?: boolean } = {}): Promise<void> {
    const source = this.attach('replay', this.factories.replay(url))
    try {
      await source.connect()
    } catch (error) {
      if (this.source === source) this.fail(`Could not load the recording. ${describe(error)}`)
      return
    }
    if (this.source !== source) return // another source was opened while this one loaded
    this.store.getState().setConnection('open')
    if (options.autoplay) this.play()
  }

  /** Connect to a backend. The run starts when the user presses play. */
  async openLive(url: string): Promise<void> {
    const source = this.attach(
      'live',
      this.factories.live(url, (status) => {
        if (this.source === source) this.onStatus(status)
      }),
    )
    try {
      await source.connect()
    } catch (error) {
      if (this.source === source) this.fail(`No backend at ${url}. ${describe(error)}`)
      return
    }
    if (this.source === source) this.store.getState().setConnection('open')
  }

  play(): void {
    if (this.source === null) return
    if (this.phase === 'paused') {
      if (this.send((source) => source.resume())) {
        this.phase = 'running'
        this.store.getState().setPlaying(true)
      }
    } else if (this.phase !== 'running') {
      this.start()
    }
  }

  pause(): void {
    if (this.phase !== 'running') return
    if (this.send((source) => source.pause())) {
      this.phase = 'paused'
      this.pauseAfterNextFrame = false
      this.store.getState().setPlaying(false)
    }
  }

  toggle(): void {
    if (this.phase === 'running') this.pause()
    else this.play()
  }

  /** Show the next or the previous frame and hold there. A live run can only go forward. */
  step(direction: 1 | -1): void {
    const source = this.source
    if (source === null) return
    if (source.seek === undefined) {
      this.stepLive(direction)
      return
    }
    if (this.phase === 'idle') {
      if (direction === 1 && this.start()) this.pause() // frame 0 arrives with the start
      return
    }
    const { cursor, frames, hello } = this.store.getState()
    const target = cursor + direction
    // one past what has been played is the next recorded frame; further would leave a gap
    if (target < 0 || target > Math.min(frames.length, hello?.optimizer.steps ?? 0)) return
    if (this.phase === 'running') this.pause()
    if (this.send((replay) => replay.seek?.(target)) && this.phase === 'done') {
      this.phase = 'paused' // the source rewound into a paused run
    }
  }

  setSpeed(stepsPerSecond: number): void {
    const speed = clampSpeed(stepsPerSecond)
    this.store.getState().setSpeed(speed)
    if (this.phase === 'running' || this.phase === 'paused') {
      this.send((source) => source.setSpeed(speed))
    }
  }

  /** Live only: run a different graph, ending the current run first if there is one. */
  newRun(choice: GraphChoice): void {
    this.store.getState().setGraph(choice)
    if (this.source === null || !this.source.capabilities.live) return
    if (this.phase === 'running' || this.phase === 'paused') {
      this.startAfterDone = this.send((source) => source.stop())
    } else {
      this.start()
    }
  }

  close(): void {
    this.unsubscribe?.()
    this.source?.close()
    this.source = this.unsubscribe = null
    this.phase = 'idle'
    this.pauseAfterNextFrame = this.startAfterDone = false
  }

  private attach(kind: 'replay' | 'live', source: RunSource): RunSource {
    this.close()
    const state = this.store.getState()
    state.setSource(kind)
    state.setConnection('connecting')
    this.source = source
    this.unsubscribe = source.subscribe((msg) => {
      if (this.source === source) this.receive(msg)
    })
    return source
  }

  private receive(msg: RunMessage): void {
    this.store.getState().receive(msg)
    if (msg.type === 'hello') {
      this.phase = 'running'
    } else if (msg.type === 'frame' && this.pauseAfterNextFrame) {
      this.pause()
    } else if (msg.type === 'done') {
      this.phase = 'done'
      if (this.startAfterDone) {
        this.startAfterDone = false
        this.start()
      }
    }
  }

  private onStatus(status: ConnectionStatus): void {
    const state = this.store.getState()
    state.setConnection(status)
    if (status === 'reconnecting') {
      // the server ends a run when its socket closes, so there is nothing left to resume
      this.phase = 'idle'
      this.pauseAfterNextFrame = this.startAfterDone = false
      state.setPlaying(false)
      state.setProblem('The connection to the backend was lost. Reconnecting.')
    } else if (status === 'open') {
      state.setProblem(null)
    }
  }

  private stepLive(direction: 1 | -1): void {
    if (direction === -1) return
    if (this.phase === 'running') {
      this.pause()
    } else if (this.phase === 'paused') {
      if (this.send((source) => source.resume())) {
        this.phase = 'running'
        this.pauseAfterNextFrame = true
      }
    } else if (this.start()) {
      this.pauseAfterNextFrame = true // hold on frame 0
    }
  }

  private start(): boolean {
    return this.send((source) => source.start(this.request()))
  }

  /** A replay plays its file whatever the graph says; a live run uses all of it. */
  private request(): StartRequest {
    const { graph, speed } = this.store.getState()
    return {
      graph: { kind: graph.kind, n: graph.n, seed: graph.seed },
      p: graph.p,
      optimizer: {
        name: 'adam',
        lr: 0.05,
        steps: LIMITS.steps.default,
        init: 'random',
        seed: graph.seed,
      },
      steps_per_s: speed,
    }
  }

  /** Run a call on the source. A source that throws (not connected) becomes a message. */
  private send(call: (source: RunSource) => void): boolean {
    if (this.source === null) return false
    try {
      call(this.source)
      return true
    } catch (error) {
      this.store.getState().setProblem(describe(error))
      return false
    }
  }

  private fail(problem: string): void {
    const state = this.store.getState()
    state.setConnection('failed')
    state.setProblem(problem)
  }
}
