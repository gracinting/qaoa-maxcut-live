// The one store. Messages from a RunSource go in through `receive`; the scene and the HUD
// read from it. Live and replay both append to `frames`; replay may also move `cursor` back.
import { useStore } from 'zustand'
import { createStore, type StoreApi } from 'zustand/vanilla'
import {
  LIMITS,
  type ConnectionStatus,
  type DoneMessage,
  type ErrorMessage,
  type Frame,
  type GraphKind,
  type HelloMessage,
  type OptimizerSpec,
  type RunMessage,
} from '../transport'

export type SourceKind = 'replay' | 'live'

/** A replay file counts as `open` once it has loaded. */
export type Connection = ConnectionStatus | 'idle' | 'failed'

/** What the controls choose for the next live run. */
export interface RunChoice {
  kind: GraphKind
  n: number
  seed: number
  p: number
  optimizer: OptimizerSpec['name']
  /** Ask the server to keep the run as a file. */
  record: boolean
}

export interface RunState {
  hello: HelloMessage | null
  /** Every frame received so far, in step order. */
  frames: Frame[]
  /** Index into `frames` of the frame on screen; -1 before the first one. */
  cursor: number
  playing: boolean
  speed: number
  sourceKind: SourceKind
  done: DoneMessage | null
  /** The last `error` the source sent, until the next run begins. */
  error: ErrorMessage | null
  /** A problem on this side of the wire: a file that did not load, a lost connection. */
  problem: string | null
  connection: Connection
  choice: RunChoice
  /** Counts runs, so a restart of the same run id still reads as a new run. */
  runSeq: number

  receive(msg: RunMessage): void
  setPlaying(playing: boolean): void
  setSpeed(stepsPerSecond: number): void
  /** Switching source drops the current run. */
  setSource(kind: SourceKind): void
  setConnection(connection: Connection): void
  setProblem(problem: string | null): void
  setChoice(choice: RunChoice): void
}

export type RunStore = StoreApi<RunState>

const EMPTY_RUN = { hello: null, frames: [], cursor: -1, playing: false, done: null, error: null }

export const DEFAULT_CHOICE: RunChoice = {
  kind: 'wan',
  n: 12,
  seed: 7,
  p: 3,
  optimizer: 'adam',
  record: false,
}

export function clampSpeed(stepsPerSecond: number): number {
  const { min, max } = LIMITS.steps_per_s
  return Math.min(max, Math.max(min, Math.round(stepsPerSecond) || min))
}

export function createRunStore(): RunStore {
  return createStore<RunState>()((set) => ({
    ...EMPTY_RUN,
    speed: LIMITS.steps_per_s.default,
    sourceKind: 'replay',
    problem: null,
    connection: 'idle',
    choice: DEFAULT_CHOICE,
    runSeq: 0,

    receive: (msg) => {
      set((state) => {
        switch (msg.type) {
          case 'hello':
            return {
              ...EMPTY_RUN,
              hello: msg,
              playing: true,
              problem: null,
              runSeq: state.runSeq + 1,
            }
          case 'frame': {
            // A step we already hold is a seek: move the cursor and keep `frames` as it
            // is, so nothing that reads the series redraws.
            const at = state.frames.findIndex((frame) => frame.step === msg.step)
            if (at >= 0) return { cursor: at }
            return { frames: [...state.frames, msg], cursor: state.frames.length }
          }
          case 'done':
            return { done: msg, playing: false }
          case 'error':
            return { error: msg }
        }
      })
    },
    setPlaying: (playing) => {
      set({ playing })
    },
    setSpeed: (stepsPerSecond) => {
      set({ speed: clampSpeed(stepsPerSecond) })
    },
    setSource: (sourceKind) => {
      set({ ...EMPTY_RUN, sourceKind, problem: null, connection: 'idle' })
    },
    setConnection: (connection) => {
      set({ connection })
    },
    setProblem: (problem) => {
      set({ problem })
    },
    setChoice: (choice) => {
      set({ choice })
    },
  }))
}

// ------------------------------------------------------------------ selectors

export function currentFrame(state: RunState): Frame | null {
  return state.frames[state.cursor] ?? null
}

/** Computes from `frames` once per array, so a selector returns a stable value. */
function perFrames<T>(compute: (frames: Frame[]) => T): (state: RunState) => T {
  const cache = new WeakMap<Frame[], T>()
  return (state) => {
    let value = cache.get(state.frames)
    if (value === undefined) {
      value = compute(state.frames)
      cache.set(state.frames, value)
    }
    return value
  }
}

/** The approximation ratio at every step received: the cost curve. */
export const ratioSeries = perFrames((frames) => frames.map((frame) => frame.ratio))

/** One trail per layer: that layer's (gamma, beta) at every step received. */
export const paramSeries = perFrames((frames): [gamma: number, beta: number][][] => {
  const layers = frames[0]?.gamma.length ?? 0
  return Array.from({ length: layers }, (_, layer) =>
    frames.map((frame): [number, number] => [frame.gamma[layer], frame.beta[layer]]),
  )
})

// ------------------------------------------------------------- the app's store

export const runStore = createRunStore()

export function useRunStore<T>(selector: (state: RunState) => T): T {
  return useStore(runStore, selector)
}
