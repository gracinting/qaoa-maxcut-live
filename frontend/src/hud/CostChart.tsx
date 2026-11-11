import { chartScale, linePath, ratioFloor, type ChartBox } from './chart'

const REGULAR: ChartBox = { width: 280, height: 116, pad: 10 }
const SPARK: ChartBox = { width: 320, height: 36, pad: 4 }

interface CostChartProps {
  series: readonly number[]
  cursor: number
  steps: number
  /** The ratio a random assignment gets on average. */
  baseline: number
  /** A sparkline: the curve and the marker, nothing else. */
  compact: boolean
}

/** The approximation ratio at every step, with a marker on the step being shown. */
export function CostChart({ series, cursor, steps, baseline, compact }: CostChartProps) {
  const box = compact ? SPARK : REGULAR
  const floor = ratioFloor(series, baseline)
  const { x, y } = chartScale(steps, floor, box)
  const points = series.map((ratio, step): [number, number] => [x(step), y(ratio)])
  const at = points[cursor]

  return (
    <svg
      className={compact ? 'chart chart--spark' : 'chart'}
      viewBox={`0 0 ${box.width} ${box.height}`}
      preserveAspectRatio={compact ? 'none' : 'xMidYMid meet'}
      role="img"
      aria-label={`Approximation ratio by step, now ${(series[cursor] ?? 0).toFixed(3)}`}
    >
      {!compact && (
        <>
          <line className="chart__rule" x1={x(0)} x2={x(steps)} y1={y(1)} y2={y(1)} />
          <line
            className="chart__rule chart__rule--dashed"
            x1={x(0)}
            x2={x(steps)}
            y1={y(baseline)}
            y2={y(baseline)}
          />
          <text className="chart__label" x={x(steps)} y={y(1) + 12} textAnchor="end">
            best possible 1.000
          </text>
          <text className="chart__label" x={x(steps)} y={y(baseline) - 5} textAnchor="end">
            random guess {baseline.toFixed(3)}
          </text>
        </>
      )}
      <path className="chart__line chart__line--ahead" d={linePath(points)} />
      <path className="chart__line" d={linePath(points.slice(0, cursor + 1))} />
      {at !== undefined && (
        <>
          <line
            className="chart__cursor"
            x1={at[0]}
            x2={at[0]}
            y1={box.pad}
            y2={box.height - box.pad}
          />
          {!compact && <circle className="chart__dot" cx={at[0]} cy={at[1]} r={3} />}
        </>
      )}
    </svg>
  )
}
