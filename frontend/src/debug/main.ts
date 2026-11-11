// The transport debug page (debug.html): drives a RunSource by hand and logs what it delivers.
// Plain DOM on purpose, so it depends on nothing Phase 4 builds.
import '../styles/tokens.css'
import './debug.css'
import fixtureUrl from '../transport/__fixtures__/run.json?url'
import {
  LIMITS,
  ReplaySource,
  WebSocketSource,
  type GraphKind,
  type RunMessage,
  type RunSource,
  type StartRequest,
} from '../transport'

const MAX_LOG_LINES = 400

function el<T extends HTMLElement>(id: string, kind: new () => T): T {
  const node = document.getElementById(id)
  if (!(node instanceof kind)) throw new Error(`debug page: #${id} is missing`)
  return node
}

const ui = {
  source: el('source', HTMLSelectElement),
  replayUrl: el('replay-url', HTMLInputElement),
  connect: el('connect', HTMLButtonElement),
  kind: el('kind', HTMLSelectElement),
  n: el('n', HTMLInputElement),
  p: el('p', HTMLInputElement),
  steps: el('steps', HTMLInputElement),
  init: el('init', HTMLSelectElement),
  seed: el('seed', HTMLInputElement),
  start: el('start', HTMLButtonElement),
  pause: el('pause', HTMLButtonElement),
  resume: el('resume', HTMLButtonElement),
  stop: el('stop', HTMLButtonElement),
  speed: el('speed', HTMLInputElement),
  speedValue: el('speed-value', HTMLOutputElement),
  seek: el('seek', HTMLInputElement),
  seekValue: el('seek-value', HTMLOutputElement),
  connection: el('connection', HTMLElement),
  run: el('run', HTMLElement),
  frames: el('frames', HTMLElement),
  rate: el('rate', HTMLElement),
  ratio: el('ratio', HTMLElement),
  log: el('log', HTMLPreElement),
}

let source: RunSource | null = null
let frameCount = 0
let frameTimes: number[] = []
const lines: string[] = []
const openedAt = performance.now()

function log(text: string): void {
  const stamp = ((performance.now() - openedAt) / 1000).toFixed(3).padStart(8)
  lines.push(`${stamp}  ${text}`)
  if (lines.length > MAX_LOG_LINES) lines.splice(0, lines.length - MAX_LOG_LINES)
  ui.log.textContent = lines.join('\n')
  ui.log.scrollTop = ui.log.scrollHeight
}

function describe(msg: RunMessage): string {
  switch (msg.type) {
    case 'hello':
      return (
        `hello  ${msg.run_id}  n=${msg.graph.n} edges=${msg.graph.edges.length} p=${msg.p} ` +
        `c_max=${msg.c_max} optimal=${msg.optimal.join(',')}` +
        (msg.n_optimal > msg.optimal.length ? ` (+${msg.n_optimal - msg.optimal.length})` : '')
      )
    case 'frame':
      return (
        `frame  step=${String(msg.step).padStart(4)}  cost=${msg.cost.toFixed(5)}  ` +
        `ratio=${msg.ratio.toFixed(5)}  p_opt=${msg.p_opt.toFixed(5)}  ` +
        `|grad|=${msg.grad_norm.toFixed(5)}  top=${msg.top[0][0]}`
      )
    case 'done':
      return (
        `done   step=${msg.step}  best=${msg.best.bits} cut=${msg.best.cut} ` +
        `ratio=${msg.best.ratio.toFixed(5)}  wall_ms=${msg.wall_ms}`
      )
    case 'error':
      return `error  ${msg.code}: ${msg.message}`
  }
}

function onMessage(msg: RunMessage): void {
  log(describe(msg))
  if (msg.type === 'hello') {
    frameCount = 0
    frameTimes = []
    ui.run.textContent = `${msg.run_id} running`
    ui.seek.max = String(msg.optimizer.steps)
  } else if (msg.type === 'frame') {
    const now = performance.now()
    frameCount += 1
    frameTimes = [...frameTimes.filter((t) => now - t < 1000), now]
    ui.frames.textContent = String(frameCount)
    ui.rate.textContent = `${frameTimes.length.toFixed(1)} /s`
    ui.ratio.textContent = msg.ratio.toFixed(5)
    ui.seek.value = String(msg.step)
    ui.seekValue.value = String(msg.step)
  } else if (msg.type === 'done') {
    ui.run.textContent = `done at step ${msg.step}`
  }
}

function number(input: HTMLInputElement): number {
  return Number(input.value)
}

function request(): StartRequest {
  return {
    graph: { kind: ui.kind.value as GraphKind, n: number(ui.n), seed: number(ui.seed) },
    p: number(ui.p),
    optimizer: {
      name: 'adam',
      lr: 0.05,
      steps: number(ui.steps),
      init: ui.init.value === 'tqa' ? 'tqa' : 'random',
      seed: number(ui.seed),
    },
    steps_per_s: number(ui.speed),
  }
}

/** Run a control; a source that is missing or disconnected is logged, not thrown. */
function act(name: string, action: (active: RunSource) => void): void {
  if (source === null) {
    log(`local  ${name}: connect first`)
    return
  }
  try {
    action(source)
    log(`sent   ${name}`)
  } catch (error) {
    log(`local  ${name} failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function connect(): Promise<void> {
  source?.close()
  const live = ui.source.value === 'live'
  const next: RunSource = live
    ? new WebSocketSource(
        `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`,
        {
          onStatus: (status) => {
            ui.connection.textContent = status
            log(`local  connection ${status}`)
          },
        },
      )
    : new ReplaySource(ui.replayUrl.value)
  source = next
  next.subscribe(onMessage)
  ui.seek.disabled = !next.capabilities.seek
  ui.run.textContent = 'none'
  try {
    await next.connect()
    if (!live) {
      ui.connection.textContent = 'file loaded'
      log(`local  loaded ${ui.replayUrl.value}`)
    }
  } catch (error) {
    ui.connection.textContent = 'failed'
    log(`local  connect failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

ui.replayUrl.value = fixtureUrl
ui.speed.min = String(LIMITS.steps_per_s.min)
ui.speed.max = String(LIMITS.steps_per_s.max)
ui.n.min = String(LIMITS.n.min)
ui.n.max = String(LIMITS.n.max)
ui.p.min = String(LIMITS.p.min)
ui.p.max = String(LIMITS.p.max)
ui.steps.min = String(LIMITS.steps.min)
ui.steps.max = String(LIMITS.steps.max)

ui.connect.addEventListener('click', () => void connect())
ui.start.addEventListener('click', () => {
  act('start', (s) => {
    s.start(request())
  })
})
ui.pause.addEventListener('click', () => {
  act('pause', (s) => {
    s.pause()
  })
})
ui.resume.addEventListener('click', () => {
  act('resume', (s) => {
    s.resume()
  })
})
ui.stop.addEventListener('click', () => {
  act('stop', (s) => {
    s.stop()
  })
})
ui.speed.addEventListener('input', () => {
  ui.speedValue.value = ui.speed.value
})
ui.speed.addEventListener('change', () => {
  act(`set_speed ${ui.speed.value}`, (s) => {
    s.setSpeed(number(ui.speed))
  })
})
ui.seek.addEventListener('input', () => {
  ui.seekValue.value = ui.seek.value
  act(`seek ${ui.seek.value}`, (s) => s.seek?.(number(ui.seek)))
})
ui.kind.addEventListener('change', () => {
  if (ui.kind.value === 'wan') ui.n.value = '12' // the wan topology is fixed at 12 nodes
})

log('local  ready. Pick a source, press Connect, then Start.')
