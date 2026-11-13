import { useState, type FormEvent } from 'react'
import type { RunController } from '../state/controller'
import type { RunIndex } from '../state/runIndex'
import { useRunStore, type RunChoice, type SourceKind } from '../state/store'
import { LIMITS, type GraphKind } from '../transport'

const KINDS: { value: GraphKind; label: string }[] = [
  { value: 'wan', label: 'Regional network' },
  { value: 'regular3', label: '3-regular' },
  { value: 'small_world', label: 'Small world' },
  { value: 'erdos', label: 'Random' },
  { value: 'ring', label: 'Ring' },
]
const WAN_NODES = 12

const clamp = (value: number, range: { min: number; max: number }) =>
  Math.min(range.max, Math.max(range.min, Math.round(value) || range.min))

/** What the backend will accept for this kind: wan is 12 nodes, 3-regular needs an even count. */
function validChoice(choice: RunChoice): RunChoice {
  let n = clamp(choice.n, LIMITS.n)
  if (choice.kind === 'wan') n = WAN_NODES
  if (choice.kind === 'regular3' && n % 2 === 1) n += n < LIMITS.n.max ? 1 : -1
  return {
    ...choice,
    n,
    p: clamp(choice.p, LIMITS.p),
    seed: Math.max(0, Math.round(choice.seed) || 0),
  }
}

const icon = (path: string) => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <path d={path} fill="currentColor" />
  </svg>
)
const PLAY = icon('M4 2.5v11l9-5.5z')
const PAUSE = icon('M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z')
const BACK = icon('M11.5 3v10L5 8zM3 3h1.5v10H3z')
const FORWARD = icon('M4.5 3v10L11 8zM11.5 3H13v10h-1.5z')

interface ControlsPanelProps {
  controller: RunController
  index: RunIndex | null
  runId: string | null
  onPickRun: (id: string) => void
  onPickSource: (kind: SourceKind) => void
  onReplayRecording: () => void
  drawerOpen: boolean
  onToggleDrawer: () => void
}

export function ControlsPanel({
  controller,
  index,
  runId,
  onPickRun,
  onPickSource,
  onReplayRecording,
  drawerOpen,
  onToggleDrawer,
}: ControlsPanelProps) {
  const playing = useRunStore((state) => state.playing)
  const speed = useRunStore((state) => state.speed)
  const sourceKind = useRunStore((state) => state.sourceKind)
  const connection = useRunStore((state) => state.connection)
  const problem = useRunStore((state) => state.problem)
  const error = useRunStore((state) => state.error)
  const choice = useRunStore((state) => state.choice)
  const running = useRunStore((state) => state.hello !== null && state.done === null)
  const recorded = useRunStore((state) => state.done?.recorded != null)
  const [draft, setDraft] = useState<RunChoice>(choice)
  const live = sourceKind === 'live'
  const caption = index?.runs.find((run) => run.id === runId)?.caption

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const choice = validChoice(draft)
    setDraft(choice)
    controller.newRun(choice)
  }
  const edit = (change: Partial<RunChoice>) => {
    setDraft((current) => {
      const next = { ...current, ...change }
      return next.kind === 'wan' ? { ...next, n: WAN_NODES } : next
    })
  }

  let status = caption ?? ''
  if (live) {
    if (connection === 'connecting') status = 'Connecting to the backend.'
    else if (connection !== 'open') status = ''
    else if (running) status = 'Streaming from the backend.'
    else status = 'Connected. Press play to start a run.'
  }
  const trouble = problem ?? error?.message

  return (
    <section className="panel panel--controls" aria-label="Playback">
      <div className="transport">
        <button
          type="button"
          className="icon-button"
          aria-label="Previous step"
          onClick={() => controller.step(-1)}
          disabled={live}
        >
          {BACK}
        </button>
        <button
          type="button"
          className="icon-button icon-button--main"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => controller.toggle()}
        >
          {playing ? PAUSE : PLAY}
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Next step"
          onClick={() => controller.step(1)}
        >
          {FORWARD}
        </button>
        <label className="speed">
          <span className="micro">
            Speed <span className="speed__value">{speed}</span> steps per second
          </span>
          <input
            type="range"
            min={LIMITS.steps_per_s.min}
            max={LIMITS.steps_per_s.max}
            step={1}
            value={speed}
            aria-valuetext={`${String(speed)} steps per second`}
            onChange={(event) => controller.setSpeed(Number(event.target.value))}
          />
        </label>
      </div>

      <div className="source-row">
        <div className="segmented" role="group" aria-label="Source">
          <button type="button" aria-pressed={!live} onClick={() => onPickSource('replay')}>
            Recording
          </button>
          <button type="button" aria-pressed={live} onClick={() => onPickSource('live')}>
            Live backend
          </button>
        </div>
        <button
          type="button"
          className="text-button details-toggle"
          aria-expanded={drawerOpen}
          aria-controls="details-drawer"
          onClick={onToggleDrawer}
        >
          Details
        </button>
      </div>

      {!live && index !== null && index.runs.length > 1 && (
        <label className="field run-picker">
          <span className="micro">Run</span>
          <select value={runId ?? ''} onChange={(event) => onPickRun(event.target.value)}>
            {runId === null && <option value="">A run the server recorded</option>}
            {index.runs.map((run) => (
              <option key={run.id} value={run.id}>
                {run.title}
              </option>
            ))}
          </select>
        </label>
      )}

      {live && (
        <form className="graph-form" onSubmit={submit}>
          <label className="field field--half">
            <span className="micro">Graph</span>
            <select
              value={draft.kind}
              onChange={(event) => edit({ kind: event.target.value as GraphKind })}
            >
              {KINDS.map((kind) => (
                <option key={kind.value} value={kind.value}>
                  {kind.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field field--half">
            <span className="micro">Optimizer</span>
            <select
              value={draft.optimizer}
              onChange={(event) =>
                edit({ optimizer: event.target.value === 'spsa' ? 'spsa' : 'adam' })
              }
            >
              <option value="adam">Adam, exact gradients</option>
              <option value="spsa">SPSA, sampled costs</option>
            </select>
          </label>
          <span className="row-break" />
          <label className="field">
            <span className="micro">Nodes</span>
            <input
              type="number"
              min={LIMITS.n.min}
              max={LIMITS.n.max}
              value={draft.n}
              disabled={draft.kind === 'wan'}
              onChange={(event) => edit({ n: Number(event.target.value) })}
            />
          </label>
          <label className="field">
            <span className="micro">Layers</span>
            <input
              type="number"
              min={LIMITS.p.min}
              max={LIMITS.p.max}
              value={draft.p}
              onChange={(event) => edit({ p: Number(event.target.value) })}
            />
          </label>
          <label className="field">
            <span className="micro">Seed</span>
            <input
              type="number"
              min={0}
              value={draft.seed}
              onChange={(event) => edit({ seed: Number(event.target.value) })}
            />
          </label>
          <span className="row-break" />
          <label className="check">
            <input
              type="checkbox"
              checked={draft.record}
              onChange={(event) => edit({ record: event.target.checked })}
            />
            Record on the server
          </label>
          <button type="submit" className="text-button">
            Run graph
          </button>
        </form>
      )}

      {live && recorded && (
        <p className="status status--action">
          The server kept this run.
          <button type="button" className="text-button" onClick={onReplayRecording}>
            Replay the recording
          </button>
        </p>
      )}

      <p className={trouble ? 'status status--trouble' : 'status'} role="status">
        {trouble ?? status}
      </p>
      <p className="hint">Space plays or pauses. Arrow keys step. Keys 1 to 9 set the speed.</p>
    </section>
  )
}
