import { currentFrame, useRunStore } from '../state/store'
import { useTween } from './hooks'

export function StatsPanel() {
  const hello = useRunStore((state) => state.hello)
  const frame = useRunStore(currentFrame)
  const done = useRunStore((state) => state.done)
  const ratio = useTween(frame?.ratio ?? 0)
  const cost = useTween(frame?.cost ?? 0)
  const chance = useTween(frame?.p_opt ?? 0)
  const cMax = hello?.c_max ?? 0

  return (
    <section className="panel panel--stats" aria-label="Run statistics">
      <p className="micro" id="ratio-label">
        Approximation ratio
      </p>
      <p className={frame === null ? 'headline headline--empty' : 'headline'}>
        <output aria-labelledby="ratio-label">{ratio.toFixed(3)}</output>
      </p>
      <dl className="stats">
        <div>
          <dt className="micro">Expected cut</dt>
          <dd>
            {cost.toFixed(2)} <span className="of">of {cMax}</span>
          </dd>
        </div>
        <div>
          <dt className="micro">Step</dt>
          <dd>
            {frame?.step ?? 0} <span className="of">of {hello?.optimizer.steps ?? 0}</span>
          </dd>
        </div>
        <div>
          <dt className="micro">Best-cut chance</dt>
          <dd>{(chance * 100).toFixed(1)}%</dd>
        </div>
        {done !== null && (
          <div>
            <dt className="micro">Best cut sampled</dt>
            <dd>
              {done.best.cut} <span className="of">of {cMax}</span>
            </dd>
          </div>
        )}
      </dl>
    </section>
  )
}
