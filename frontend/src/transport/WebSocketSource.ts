import { decode } from '@msgpack/msgpack'
import { isServerMessage } from './messages'
import { SUBPROTOCOLS, type ClientMessage } from './protocol.gen'
import type { RunListener, RunSource, StartRequest } from './RunSource'

export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'closed'

export interface WebSocketSourceOptions {
  /** Keep-alive interval. A connection silent for more than two of them is replaced. */
  pingMs?: number
  /** Delay before the first reconnect attempt; it doubles per failure up to `maxReconnectMs`. */
  reconnectMs?: number
  maxReconnectMs?: number
  /**
   * `msgpack` asks the server for binary frames by offering that subprotocol. The server
   * may still answer in JSON, and both are read. Requests are always sent as JSON.
   */
  format?: 'json' | 'msgpack'
  /** Defaults to `new WebSocket(url, protocols)`. Tests pass a fake. */
  createSocket?: (url: string, protocols: string[]) => WebSocket
  onStatus?: (status: ConnectionStatus) => void
}

const OPEN = 1 // WebSocket.OPEN

/**
 * The live backend. `connect()` resolves when the socket opens and rejects if the first
 * attempt fails, so a page can fall back to replay when there is no backend. Once a
 * connection has been open, a drop is retried forever with a growing delay.
 *
 * The server ends a run when its socket closes, so a reconnect comes back to an idle
 * session: watch `onStatus` and start again. Sending while disconnected throws.
 */
export class WebSocketSource implements RunSource {
  readonly capabilities = { seek: false, live: true } as const

  private readonly url: string
  private readonly pingMs: number
  private readonly reconnectMs: number
  private readonly maxReconnectMs: number
  private readonly protocols: string[]
  private readonly createSocket: (url: string, protocols: string[]) => WebSocket
  private readonly onStatus: (status: ConnectionStatus) => void
  private readonly listeners = new Set<RunListener>()
  private socket: WebSocket | null = null
  private status: ConnectionStatus = 'closed'
  private retryDelay: number
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private lastHeardAt = 0

  constructor(url: string, options: WebSocketSourceOptions = {}) {
    this.url = url
    this.pingMs = options.pingMs ?? 15_000
    this.reconnectMs = options.reconnectMs ?? 500
    this.maxReconnectMs = options.maxReconnectMs ?? 8_000
    this.protocols = options.format === 'msgpack' ? [SUBPROTOCOLS.msgpack, SUBPROTOCOLS.json] : []
    this.createSocket =
      options.createSocket ?? ((target, protocols) => new WebSocket(target, protocols))
    this.onStatus = options.onStatus ?? (() => undefined)
    this.retryDelay = this.reconnectMs
  }

  get connectionStatus(): ConnectionStatus {
    return this.status
  }

  connect(): Promise<void> {
    if (this.socket !== null || this.retryTimer !== null) return Promise.resolve()
    this.setStatus('connecting')
    return new Promise((resolve, reject) => {
      this.open(resolve, reject)
    })
  }

  start(req: StartRequest): void {
    this.send({ v: 1, type: 'start', ...req })
  }

  pause(): void {
    this.send({ v: 1, type: 'pause' })
  }

  resume(): void {
    this.send({ v: 1, type: 'resume' })
  }

  stop(): void {
    this.send({ v: 1, type: 'stop' })
  }

  setSpeed(stepsPerSecond: number): void {
    this.send({ v: 1, type: 'set_speed', steps_per_s: stepsPerSecond })
  }

  subscribe(cb: RunListener): () => void {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }

  close(): void {
    this.listeners.clear()
    this.stopTimers()
    const socket = this.socket
    this.socket = null
    if (socket !== null) {
      this.detach(socket)
      socket.close(1000)
    }
    this.setStatus('closed')
  }

  /** `settle` is given for the first attempt only: later attempts retry instead of failing. */
  private open(resolve?: () => void, reject?: (reason: Error) => void): void {
    const socket = this.createSocket(this.url, this.protocols)
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    socket.onopen = () => {
      this.retryDelay = this.reconnectMs
      this.lastHeardAt = Date.now()
      this.pingTimer = setInterval(() => {
        this.ping()
      }, this.pingMs)
      this.setStatus('open')
      resolve?.()
      resolve = reject = undefined
    }
    socket.onmessage = (event: MessageEvent<unknown>) => {
      this.receive(event.data)
    }
    socket.onclose = () => {
      this.socket = null
      this.stopTimers()
      if (reject !== undefined) {
        this.setStatus('closed')
        reject(new Error(`WebSocketSource: could not connect to ${this.url}`))
        return
      }
      this.reconnectLater()
    }
  }

  private reconnectLater(): void {
    this.setStatus('reconnecting')
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.open()
    }, this.retryDelay)
    this.retryDelay = Math.min(this.retryDelay * 2, this.maxReconnectMs)
  }

  private ping(): void {
    const socket = this.socket
    if (socket === null) return
    if (Date.now() - this.lastHeardAt > 2 * this.pingMs) {
      // Silent for too long. A dead connection can take minutes to report `close`,
      // so stop listening to it and replace it now.
      this.detach(socket)
      socket.close(4000)
      this.socket = null
      this.stopTimers()
      this.reconnectLater()
      return
    }
    this.send({ v: 1, type: 'ping' })
  }

  private receive(data: unknown): void {
    let parsed: unknown
    try {
      if (typeof data === 'string') parsed = JSON.parse(data)
      else if (ArrayBuffer.isView(data)) parsed = decode(data)
      else parsed = decode(new Uint8Array(data as ArrayBuffer))
    } catch {
      return
    }
    if (!isServerMessage(parsed)) return
    this.lastHeardAt = Date.now()
    if (parsed.type === 'pong') return
    for (const listener of [...this.listeners]) listener(parsed)
  }

  private send(msg: ClientMessage): void {
    if (this.socket?.readyState !== OPEN) throw new Error('WebSocketSource: not connected')
    this.socket.send(JSON.stringify(msg))
  }

  private detach(socket: WebSocket): void {
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null
  }

  private stopTimers(): void {
    if (this.pingTimer !== null) clearInterval(this.pingTimer)
    if (this.retryTimer !== null) clearTimeout(this.retryTimer)
    this.pingTimer = this.retryTimer = null
  }

  private setStatus(status: ConnectionStatus): void {
    if (status === this.status) return
    this.status = status
    this.onStatus(status)
  }
}
