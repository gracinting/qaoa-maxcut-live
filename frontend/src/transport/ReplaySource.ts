import { bestOf, errorMessage, helloFromMeta, speedInRange } from './messages'
import type { ErrorCode, RunFile } from './protocol.gen'
import { LIMITS } from './protocol.gen'
import type { RunListener, RunMessage, RunSource, StartRequest } from './RunSource'

type State = 'idle' | 'running' | 'paused' | 'done'

export interface ReplaySourceOptions {
  /** Defaults to the global `fetch`. */
  fetch?: typeof fetch
}

/**
 * Plays a recorded run file as if it were a live backend: `hello` built from `meta`, then
 * the frames on a timer at the requested speed, then `done`. It follows the server's rules
 * (frame 0 comes with `hello`, a second `start` is `already_running`, controls with no run
 * are `bad_request`), so nothing downstream needs a replay special case.
 *
 * `seek` is the one thing a live run cannot do. The graph in a `start` request is ignored:
 * the file decides what is played.
 */
export class ReplaySource implements RunSource {
  readonly capabilities = { seek: true, live: false } as const

  private readonly url: string
  private readonly fetchFn: typeof fetch
  private readonly listeners = new Set<RunListener>()
  private file: RunFile | null = null
  private state: State = 'idle'
  private cursor = 0 // index of the next frame to emit
  private speed: number = LIMITS.steps_per_s.default
  private timer: ReturnType<typeof setTimeout> | null = null
  private lastFrameAt = 0

  constructor(url: string, options: ReplaySourceOptions = {}) {
    this.url = url
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init))
  }

  async connect(): Promise<void> {
    const response = await this.fetchFn(this.url)
    if (!response.ok) {
      throw new Error(`ReplaySource: ${this.url} answered ${String(response.status)}`)
    }
    const doc = (await response.json()) as { version?: unknown; frames?: unknown } | null
    if (doc?.version !== 1) {
      throw new Error(`ReplaySource: ${this.url} is not a version 1 run file`)
    }
    if (!Array.isArray(doc.frames) || doc.frames.length === 0) {
      throw new Error(`ReplaySource: ${this.url} has no frames`)
    }
    this.file = doc as RunFile
  }

  start(req: StartRequest): void {
    const file = this.loaded()
    if (this.state === 'running' || this.state === 'paused') {
      this.reject('already_running', 'a run is in progress; stop it first')
      return
    }
    if (!speedInRange(req.steps_per_s)) {
      this.reject('limit_exceeded', 'steps_per_s must be between 1 and 60')
      return
    }
    this.speed = req.steps_per_s
    this.state = 'running'
    this.emit(helloFromMeta(file.meta))
    this.emitFrame(0)
  }

  pause(): void {
    if (!this.inRun()) return
    this.state = 'paused'
    this.cancelTimer()
  }

  resume(): void {
    if (!this.inRun() || this.state === 'running') return
    this.state = 'running'
    if (this.cursor >= this.loaded().frames.length) this.finish()
    else this.schedule(0)
  }

  stop(): void {
    if (this.inRun()) this.finish()
  }

  setSpeed(stepsPerSecond: number): void {
    if (!speedInRange(stepsPerSecond)) {
      this.reject('limit_exceeded', 'steps_per_s must be between 1 and 60')
      return
    }
    this.speed = stepsPerSecond
    // re-time the pending frame from when the last one went out
    if (this.timer !== null) this.schedule(this.lastFrameAt + 1000 / this.speed - Date.now())
  }

  seek(step: number): void {
    if (this.state === 'idle') {
      this.reject('bad_request', 'no run to seek in; start one first')
      return
    }
    const last = this.loaded().frames.length - 1
    const index = Math.min(last, Math.max(0, Math.trunc(step) || 0))
    if (this.state === 'done') this.state = 'paused' // rewound: `resume` plays on from here
    this.emitFrame(index)
  }

  subscribe(cb: RunListener): () => void {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }

  close(): void {
    this.cancelTimer()
    this.listeners.clear()
    this.state = 'idle'
  }

  private loaded(): RunFile {
    if (this.file === null) throw new Error('ReplaySource: call connect() and await it first')
    return this.file
  }

  /** True while running or paused; otherwise answers as the server does and returns false. */
  private inRun(): boolean {
    if (this.state === 'running' || this.state === 'paused') return true
    this.reject('bad_request', 'no run is in progress')
    return false
  }

  /** Emit one frame, then (if playing) either finish or time the next one. */
  private emitFrame(index: number): void {
    const { frames } = this.loaded()
    this.cancelTimer()
    this.cursor = index + 1
    this.lastFrameAt = Date.now()
    this.emit({ v: 1, type: 'frame', ...frames[index] })
    if (this.state !== 'running') return
    if (this.cursor >= frames.length) this.finish()
    else this.schedule(1000 / this.speed)
  }

  private finish(): void {
    const { meta, frames } = this.loaded()
    const last = frames[Math.max(0, this.cursor - 1)]
    this.cancelTimer()
    this.state = 'done'
    this.emit({
      v: 1,
      type: 'done',
      step: last.step,
      best: bestOf(last.top, meta.c_max),
      wall_ms: meta.wall_ms,
    })
  }

  private schedule(delayMs: number): void {
    this.cancelTimer()
    this.timer = setTimeout(
      () => {
        this.timer = null
        if (this.state === 'running') this.emitFrame(this.cursor)
      },
      Math.max(0, delayMs),
    )
  }

  private cancelTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  private reject(code: ErrorCode, message: string): void {
    this.emit(errorMessage(code, message))
  }

  private emit(msg: RunMessage): void {
    for (const listener of [...this.listeners]) listener(msg)
  }
}
