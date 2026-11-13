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
import { clampSpeed, type RunChoice, type RunStore } from './store'

export interface SourceFactories {
  replay(url: string): RunSource
  live(
    url: string,
    onStatus: (status: ConnectionStatus) => void,
    format: 'json' | 'msgpack',
  ): RunSource
}

const defaultFactories: SourceFactories = {
  replay: (url) => new ReplaySource(url),
  live: (url, onStatus, format) => new WebSocketSource(url, { onStatus, format }),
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
  private liveUrl: string | null = null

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
  async openLive(url: string, format: 'json' | 'msgpack' = 'json'): Promise<void> {
    this.liveUrl = url
    const onStatus = (status: ConnectionStatus) => {
      if (this.source === source) this.onStatus(status)
    }
    const source = this.attach('live', this.factories.live(url, onStatus, format))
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
    if (source.seek === undefined) this.stepLive(direction)
    else if (this.phase === 'idle') this.seek(0)
    else this.seek(this.store.getState().cursor + direction)
  }

  /** Replay only: show any step of the recording and hold there. */
  seek(step: number): void {
    if (this.source?.seek === undefined) return
    if (this.phase === 'idle' && !this.start()) return // frame 0 arrives with the start
    if (this.phase === 'running') this.pause()
    const { frames, hello } = this.store.getState()
    const target = Math.min(hello?.optimizer.steps ?? 0, Math.max(0, Math.round(step) || 0))
    // A replay hands over one frame per seek. Ask for every frame not seen yet on the way,
    // in order, so the store's frames never have a gap.
    for (let unseen = frames.length; unseen < target; unseen++) {
      this.send((replay) => replay.seek?.(unseen))
    }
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
  newRun(choice: RunChoice): void {
    this.store.getState().setChoice(choice)
    if (this.source === null || !this.source.capabilities.live) return
    if (this.phase === 'running' || this.phase === 'paused') {
      this.startAfterDone = this.send((source) => source.stop())
    } else {
      this.start()
    }
  }

  /** Where the server keeps the run that just ended, if it was asked to record it. */
  recordingUrl(): string | null {
    const recorded = this.store.getState().done?.recorded
    if (recorded == null || this.liveUrl === null) return null
    const server = new URL(this.liveUrl)
    server.protocol = server.protocol === 'wss:' ? 'https:' : 'http:'
    return new URL(recorded, server).href
  }

  /** Play back the run the server just recorded, from the server. */
  async replayRecording(): Promise<void> {
    const url = this.recordingUrl()
    if (url !== null) await this.openReplay(url, { autoplay: true })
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

  /** A replay plays its file whatever this says; a live run uses all of it. */
  private request(): StartRequest {
    const { choice, speed } = this.store.getState()
    return {
      graph: { kind: choice.kind, n: choice.n, seed: choice.seed },
      p: choice.p,
      optimizer: {
        name: choice.optimizer,
        lr: 0.05,
        steps: LIMITS.steps.default,
        init: 'random',
        seed: choice.seed,
      },
      steps_per_s: speed,
      ...(choice.record ? { record: true } : {}),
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
