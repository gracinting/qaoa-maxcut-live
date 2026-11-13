import type {
  Best,
  ErrorCode,
  ErrorMessage,
  HelloMessage,
  RunFileMeta,
  ServerMessage,
  TopEntry,
} from './protocol.gen'
import { LIMITS, PROTOCOL_VERSION } from './protocol.gen'

const SERVER_TYPES: ReadonlySet<string> = new Set(['hello', 'frame', 'done', 'error', 'pong'])

/** Enough of a check to route a parsed socket message; the backend owns real validation. */
export function isServerMessage(value: unknown): value is ServerMessage {
  if (typeof value !== 'object' || value === null) return false
  const { v, type } = value as { v?: unknown; type?: unknown }
  return v === PROTOCOL_VERSION && typeof type === 'string' && SERVER_TYPES.has(type)
}

/**
 * The best cut among a frame's top bitstrings; of equal cuts, the more probable one. This
 * is the server's rule for `done.best`. The ratio is left unrounded on both sides because
 * IEEE division gives Python and JavaScript the same double.
 */
export function bestOf(top: readonly TopEntry[], cMax: number): Best {
  if (top.length === 0) return { bits: '', cut: 0, ratio: 0 }
  let [bits, prob, cut] = top[0]
  for (const [b, p, c] of top) {
    if (c > cut || (c === cut && p > prob)) [bits, prob, cut] = [b, p, c]
  }
  return { bits, cut, ratio: cut / cMax }
}

/** The `hello` a live server would have sent for a recorded run. */
export function helloFromMeta(meta: RunFileMeta): HelloMessage {
  return {
    v: 1,
    type: 'hello',
    run_id: meta.run_id,
    graph: meta.graph,
    p: meta.p,
    optimizer: meta.optimizer,
    c_max: meta.c_max,
    n_optimal: meta.n_optimal,
    optimal: meta.optimal,
    // a one-layer recording may carry its cost surface; a live run never does
    ...(meta.landscape == null ? {} : { landscape: meta.landscape }),
  }
}

export function errorMessage(code: ErrorCode, message: string): ErrorMessage {
  return { v: 1, type: 'error', code, message }
}

export function speedInRange(stepsPerSecond: number): boolean {
  return stepsPerSecond >= LIMITS.steps_per_s.min && stepsPerSecond <= LIMITS.steps_per_s.max
}
