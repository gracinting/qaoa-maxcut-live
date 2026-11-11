import type { PongMessage, ServerMessage, StartMessage } from './protocol.gen'

/** A `start` message without its envelope. The source adds `v` and `type`. */
export type StartRequest = Omit<StartMessage, 'v' | 'type'>

/** What a source delivers: every server message except the transport's own `pong`. */
export type RunMessage = Exclude<ServerMessage, PongMessage>

export type RunListener = (msg: RunMessage) => void

/**
 * One run's worth of messages, from wherever they come. The page is written against this
 * interface only, so it cannot tell a live backend from a recorded file: both answer
 * `start` with `hello`, one `frame` per step, then `done`.
 */
export interface RunSource {
  readonly capabilities: { seek: boolean; live: boolean }
  connect(): Promise<void>
  start(req: StartRequest): void
  pause(): void
  resume(): void
  stop(): void
  setSpeed(stepsPerSecond: number): void
  /** Replay only: jump to a step and emit its frame. */
  seek?(step: number): void
  /** Returns the function that unsubscribes. */
  subscribe(cb: RunListener): () => void
  close(): void
}
