import { useEffect, useRef, useState } from 'react'
import type { RunController } from '../state/controller'
import { buildLink } from '../state/params'
import { currentFrame, paramSeries, useRunStore } from '../state/store'
import type { Frame, HelloMessage, Landscape } from '../transport'
import { distinctCuts } from './bitstrings'
import { linePath } from './chart'
import { foldAngles, heatmapPixels, hexToRgb } from './landscape'

interface DrawerProps {
  controller: RunController
  /** The listed recording being played, for the link; null when it is not a listed one. */
  runId: string | null
  theme: 'dark' | 'light'
}

/** The details behind the picture: where in the run, which cuts, and the whole landscape. */
export function Drawer({ controller, runId, theme }: DrawerProps) {
  const hello = useRunStore((state) => state.hello)
  const frame = useRunStore(currentFrame)
  const replay = useRunStore((state) => state.sourceKind === 'replay')

  return (
    <section className="panel panel--drawer" id="details-drawer" aria-label="Details">
      {hello === null || frame === null ? (
        <p className="drawer__empty">Play a run to see its steps and its most likely cuts.</p>
      ) : (
        <>
          <Scrubber controller={controller} hello={hello} frame={frame} enabled={replay} />
          {hello.landscape != null && <Heat landscape={hello.landscape} />}
          <Cuts hello={hello} frame={frame} />
          <CopyLink runId={runId} step={frame.step} theme={theme} />
        </>
      )}
    </section>
  )
}

interface ScrubberProps {
  controller: RunController
  hello: HelloMessage
  frame: Frame
  enabled: boolean
}

function Scrubber({ controller, hello, frame, enabled }: ScrubberProps) {
  return (
    <label className="scrub">
      <span className="micro">
        Step <span className="scrub__value">{frame.step}</span> of {hello.optimizer.steps}
      </span>
      <input
        type="range"
        min={0}
        max={hello.optimizer.steps}
        step={1}
        value={frame.step}
        aria-valuetext={`Step ${String(frame.step)} of ${String(hello.optimizer.steps)}`}
        disabled={!enabled}
        onChange={(event) => {
          controller.seek(Number(event.target.value))
        }}
      />
      {!enabled && <span className="drawer__note">A live run cannot be rewound.</span>}
    </label>
  )
}

function Cuts({ hello, frame }: { hello: HelloMessage; frame: Frame }) {
  const rows = distinctCuts(frame.top, frame.z, hello.c_max)
  const largest = Math.max(...rows.map((row) => row.probability), 1e-9)
  return (
    <div className="drawer__section">
      <p className="micro" id="cuts-label">
        Most likely cuts
      </p>
      <ul className="cuts" aria-labelledby="cuts-label">
        {rows.map((row) => (
          <li key={row.bits} className={row.best ? 'cut cut--best' : 'cut'}>
            <span className="bits" role="img" aria-label={`Cut ${row.bits}`}>
              {row.sides.map((side, node) => (
                <span key={node} className={side > 0 ? 'bit bit--a' : 'bit bit--b'} />
              ))}
            </span>
            <span className="cut__bar">
              <span style={{ width: `${(row.probability / largest) * 100}%` }} />
            </span>
            <span className="cut__figure">{(row.probability * 100).toFixed(1)}%</span>
            <span className="cut__figure cut__size">
              {row.cut} <span className="of">of {hello.c_max}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="drawer__note">
        From the {frame.top.length} most probable outcomes. A cut and its mirror image are counted
        as one.
      </p>
    </div>
  )
}

/** Split a folded path wherever it jumps across the window, so no line is drawn through it. */
function segments(points: [number, number][]): [number, number][][] {
  const out: [number, number][][] = []
  points.forEach((point, i) => {
    const previous = points[i - 1]
    const jumped =
      i === 0 || Math.abs(point[0] - previous[0]) > 50 || Math.abs(point[1] - previous[1]) > 50
    if (jumped) out.push([point])
    else out[out.length - 1].push(point)
  })
  return out
}

function Heat({ landscape }: { landscape: Landscape }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const trail = useRunStore(paramSeries)[0] ?? []
  const cursor = useRunStore((state) => state.cursor)

  useEffect(() => {
    const context = canvas.current?.getContext('2d')
    if (context == null) return
    const style = getComputedStyle(document.documentElement)
    const low = hexToRgb(style.getPropertyValue('--bg'))
    const high = hexToRgb(style.getPropertyValue('--part-a'))
    const { data, width, height } = heatmapPixels(landscape.cost, low, high)
    context.putImageData(new ImageData(data, width, height), 0, 0)
  }, [landscape])

  const [gammaLo, gammaHi] = landscape.gamma
  const [betaLo, betaHi] = landscape.beta
  const place = ([gamma, beta]: readonly [number, number]): [number, number] => {
    const [g, b] = foldAngles(gamma, beta)
    return [
      ((g - gammaLo) / (gammaHi - gammaLo)) * 100,
      (1 - (b - betaLo) / (betaHi - betaLo)) * 100,
    ]
  }
  const walked = trail.slice(0, cursor + 1).map(place)
  const head = walked.at(-1)

  return (
    <figure className="drawer__section heat" aria-labelledby="heat-label">
      <figcaption className="micro" id="heat-label">
        Cost over both angles
      </figcaption>
      <div className="heat__plot">
        <canvas
          ref={canvas}
          width={landscape.cost.length}
          height={landscape.cost[0]?.length ?? 0}
        />
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {segments(walked).map((segment, i) => (
            <path key={i} className="heat__path" d={linePath(segment)} />
          ))}
          {/* a zero-length stroke with round caps: a dot that stays round in a stretched plot */}
          {head !== undefined && (
            <path className="heat__head" d={`M${String(head[0])},${String(head[1])}h0`} />
          )}
        </svg>
      </div>
      <p className="drawer__note">
        Brighter is a larger expected cut. γ runs left to right from 0 to π, β bottom to top from 0
        to π/2. The line is the optimizer's path.
      </p>
    </figure>
  )
}

function CopyLink({
  runId,
  step,
  theme,
}: {
  runId: string | null
  step: number
  theme: DrawerProps['theme']
}) {
  const [copied, setCopied] = useState(false)
  const reset = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(reset.current), [])

  const copy = () => {
    const link = buildLink(window.location.href, { run: runId, step, theme })
    void navigator.clipboard.writeText(link).then(() => {
      setCopied(true)
      clearTimeout(reset.current)
      reset.current = setTimeout(() => {
        setCopied(false)
      }, 2000)
    })
  }

  return (
    <button type="button" className="text-button drawer__copy" onClick={copy}>
      {copied ? 'Link copied' : 'Copy a link to this step'}
    </button>
  )
}
