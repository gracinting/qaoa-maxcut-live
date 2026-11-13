import { encode } from '@msgpack/msgpack'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunMessage, StartRequest } from './RunSource'
import { WebSocketSource, type ConnectionStatus } from './WebSocketSource'

/** The part of a browser WebSocket that WebSocketSource uses, driven by the test. */
class FakeSocket {
  static instances: FakeSocket[] = []
  readonly url: string
  readyState = 0
  binaryType = 'blob'
  sent: string[] = []
  closeCode: number | undefined
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null

  constructor(url: string) {
    this.url = url
    FakeSocket.instances.push(this)
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(code?: number): void {
    this.closeCode = code
    this.drop()
  }

  // what the network does
  open(): void {
    this.readyState = 1
    this.onopen?.()
  }

  receive(message: unknown): void {
    this.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) })
  }

  receiveBinary(data: ArrayBuffer | Uint8Array): void {
    this.onmessage?.({ data })
  }

  drop(): void {
    this.readyState = 3
    this.onclose?.()
  }

  get messages(): unknown[] {
    return this.sent.map((text) => JSON.parse(text) as unknown)
  }
}

const sockets = () => FakeSocket.instances
const request: StartRequest = {
  graph: { kind: 'wan', n: 12, seed: 7 },
  p: 3,
  optimizer: { name: 'adam', lr: 0.05, steps: 200, init: 'random', seed: 7 },
  steps_per_s: 12,
}

let offered: string[][] = []

function makeSource(format?: 'json' | 'msgpack') {
  const statuses: ConnectionStatus[] = []
  const source = new WebSocketSource('ws://test/ws', {
    format,
    createSocket: (url, protocols) => {
      offered.push(protocols)
      return new FakeSocket(url) as unknown as WebSocket
    },
    onStatus: (status) => statuses.push(status),
  })
  return { source, statuses }
}

async function connected(format?: 'json' | 'msgpack') {
  const made = makeSource(format)
  const pending = made.source.connect()
  sockets()[0].open()
  await pending
  const messages: RunMessage[] = []
  made.source.subscribe((msg) => messages.push(msg))
  return { ...made, messages, socket: sockets()[0] }
}

beforeEach(() => {
  vi.useFakeTimers()
  FakeSocket.instances = []
  offered = []
})

afterEach(() => {
  vi.useRealTimers()
})

describe('WebSocketSource', () => {
  it('is live and cannot seek', () => {
    const { source } = makeSource()
    expect(source.capabilities).toEqual({ seek: false, live: true })
    expect('seek' in source).toBe(false)
  })

  it('connect resolves when the socket opens', async () => {
    const { source, statuses } = makeSource()
    let resolved = false
    const pending = source.connect().then(() => (resolved = true))
    await Promise.resolve()
    expect(resolved).toBe(false)
    expect(sockets()[0].url).toBe('ws://test/ws')
    sockets()[0].open()
    await pending
    expect(statuses).toEqual(['connecting', 'open'])
  })

  it('connect rejects when the first attempt fails, and does not retry', async () => {
    const { source, statuses } = makeSource()
    const pending = source.connect()
    sockets()[0].drop()
    await expect(pending).rejects.toThrow(/ws:\/\/test\/ws/)
    vi.advanceTimersByTime(60_000)
    expect(sockets()).toHaveLength(1)
    expect(statuses).toEqual(['connecting', 'closed'])
  })

  it('sends each control as a v1 message', async () => {
    const { source, socket } = await connected()
    source.start(request)
    source.pause()
    source.resume()
    source.setSpeed(30)
    source.stop()
    expect(socket.messages).toEqual([
      { v: 1, type: 'start', ...request },
      { v: 1, type: 'pause' },
      { v: 1, type: 'resume' },
      { v: 1, type: 'set_speed', steps_per_s: 30 },
      { v: 1, type: 'stop' },
    ])
  })

  it('delivers server messages and drops pong and anything malformed', async () => {
    const { socket, messages } = await connected()
    const error = { v: 1, type: 'error', code: 'bad_request', message: 'no run is in progress' }
    socket.receive(error)
    socket.receive({ v: 1, type: 'pong' })
    socket.receive('not json')
    socket.receive({ v: 2, type: 'error' })
    socket.receive([1, 2, 3])
    expect(messages).toEqual([error])
  })

  it('asks for JSON by default: it offers no subprotocol', async () => {
    await connected()
    expect(offered).toEqual([[]])
  })

  it('offers the msgpack subprotocol when asked, and decodes binary frames', async () => {
    const { socket, messages } = await connected('msgpack')
    expect(offered).toEqual([['qaoa.v1.msgpack', 'qaoa.v1.json']])
    expect(socket.binaryType).toBe('arraybuffer')
    const error = { v: 1, type: 'error', code: 'internal', message: 'packed' }
    const packed = encode(error)
    socket.receiveBinary(packed)
    socket.receiveBinary(packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.length))
    socket.receive(error) // a server that chose JSON after all still works
    socket.receiveBinary(new Uint8Array([0xc1])) // never valid msgpack
    socket.receiveBinary(encode({ v: 1, type: 'pong' }))
    expect(messages).toEqual([error, error, error])
  })

  it('pings every 15 seconds', async () => {
    const { socket } = await connected()
    vi.advanceTimersByTime(14_999)
    expect(socket.sent).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(socket.messages).toEqual([{ v: 1, type: 'ping' }])
    socket.receive({ v: 1, type: 'pong' })
    vi.advanceTimersByTime(15_000)
    expect(socket.messages).toHaveLength(2)
  })

  it('reconnects with a growing delay after the connection drops', async () => {
    const { statuses, socket } = await connected()
    socket.drop()
    expect(statuses.at(-1)).toBe('reconnecting')
    vi.advanceTimersByTime(499)
    expect(sockets()).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(sockets()).toHaveLength(2)
    sockets()[1].drop() // the backend is still down
    vi.advanceTimersByTime(999)
    expect(sockets()).toHaveLength(2)
    vi.advanceTimersByTime(1)
    expect(sockets()).toHaveLength(3)
    sockets()[2].open()
    expect(statuses).toEqual(['connecting', 'open', 'reconnecting', 'open'])
    sockets()[2].drop() // the delay starts over after a successful connection
    vi.advanceTimersByTime(500)
    expect(sockets()).toHaveLength(4)
  })

  it('keeps subscribers across a reconnect', async () => {
    const { socket, messages } = await connected()
    socket.drop()
    vi.advanceTimersByTime(500)
    sockets()[1].open()
    const error = { v: 1, type: 'error', code: 'internal', message: 'x' }
    sockets()[1].receive(error)
    expect(messages).toEqual([error])
  })

  it('throws when asked to send while disconnected', async () => {
    const { source, socket } = await connected()
    socket.drop()
    expect(() => source.pause()).toThrow(/not connected/)
    expect(() => makeSource().source.start(request)).toThrow(/not connected/)
  })

  it('replaces a connection that has gone silent', async () => {
    const { socket, statuses } = await connected()
    vi.advanceTimersByTime(30_000) // two pings, no answer
    expect(socket.messages).toHaveLength(2)
    expect(sockets()).toHaveLength(1)
    vi.advanceTimersByTime(15_000)
    expect(socket.readyState).toBe(3)
    expect(statuses.at(-1)).toBe('reconnecting')
    vi.advanceTimersByTime(500)
    expect(sockets()).toHaveLength(2)
  })

  it('close ends the connection for good', async () => {
    const { source, socket, messages, statuses } = await connected()
    source.close()
    expect(socket.closeCode).toBe(1000)
    expect(statuses.at(-1)).toBe('closed')
    vi.advanceTimersByTime(120_000)
    expect(sockets()).toHaveLength(1)
    expect(socket.sent).toHaveLength(0)
    socket.receive({ v: 1, type: 'error', code: 'internal', message: 'late' })
    expect(messages).toEqual([])
  })
})
