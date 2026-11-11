import { linePath, paramExtent } from './chart'

const SIZE = 116
const PAD = 12

interface ParamTrailsProps {
  /** One trail per layer: (gamma, beta) at every step. */
  trails: readonly (readonly (readonly [number, number])[])[]
  cursor: number
}

/** Where the optimizer has taken each layer's two angles: gamma across, beta up. */
export function ParamTrails({ trails, cursor }: ParamTrailsProps) {
  const [gammaLo, gammaHi] = paramExtent(trails.flatMap((trail) => trail.map(([gamma]) => gamma)))
  const [betaLo, betaHi] = paramExtent(trails.flatMap((trail) => trail.map(([, beta]) => beta)))
  const inner = SIZE - 2 * PAD
  const place = ([gamma, beta]: readonly [number, number]): [number, number] => [
    PAD + ((gamma - gammaLo) / (gammaHi - gammaLo)) * inner,
    SIZE - PAD - ((beta - betaLo) / (betaHi - betaLo)) * inner,
  ]

  return (
    <svg
      className="chart chart--square"
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      role="img"
      aria-label="The path of each layer's angles so far"
    >
      <rect className="chart__frame" x={0.5} y={0.5} width={SIZE - 1} height={SIZE - 1} />
      <text className="chart__label" x={SIZE - 6} y={SIZE - 5} textAnchor="end">
        γ
      </text>
      <text className="chart__label" x={6} y={12}>
        β
      </text>
      {trails.map((trail, layer) => {
        const points = trail.map(place)
        const head = points[cursor]
        return (
          <g key={layer}>
            <path className="chart__line chart__line--ahead" d={linePath(points)} />
            <path
              className="chart__line chart__line--trail"
              d={linePath(points.slice(0, cursor + 1))}
            />
            {head !== undefined && (
              <>
                <circle className="chart__dot" cx={head[0]} cy={head[1]} r={2.5} />
                <text className="chart__label chart__label--head" x={head[0] + 5} y={head[1] - 4}>
                  {layer + 1}
                </text>
              </>
            )}
          </g>
        )
      })}
    </svg>
  )
}
