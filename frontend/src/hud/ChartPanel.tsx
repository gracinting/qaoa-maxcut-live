import { paramSeries, ratioSeries, useRunStore } from '../state/store'
import { CostChart } from './CostChart'
import { randomGuessRatio } from './format'
import { NARROW, useMediaQuery } from './hooks'
import { ParamTrails } from './ParamTrails'

export function ChartPanel() {
  const hello = useRunStore((state) => state.hello)
  const series = useRunStore(ratioSeries)
  const trails = useRunStore(paramSeries)
  const cursor = useRunStore((state) => state.cursor)
  const compact = useMediaQuery(NARROW)
  if (hello === null) return null

  return (
    <section className="panel panel--chart" aria-label="Progress of the run">
      <figure className="figure">
        <figcaption className="micro">Ratio by step</figcaption>
        <CostChart
          series={series}
          cursor={cursor}
          steps={hello.optimizer.steps}
          baseline={randomGuessRatio(hello)}
          compact={compact}
        />
      </figure>
      {!compact && (
        <figure className="figure">
          <figcaption className="micro">Angles by layer</figcaption>
          <ParamTrails trails={trails} cursor={cursor} />
        </figure>
      )}
    </section>
  )
}
