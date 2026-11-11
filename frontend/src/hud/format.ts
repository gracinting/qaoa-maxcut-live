import type { HelloMessage } from '../transport'

const KIND_LABEL: Record<string, string> = {
  wan: 'Regional network',
  regular3: '3-regular graph',
  erdos: 'Random graph',
  small_world: 'Small-world graph',
  ring: 'Ring',
  custom: 'Custom graph',
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

export function describeGraph(hello: HelloMessage): string {
  const { kind, n, edges } = hello.graph
  const label = KIND_LABEL[kind] ?? 'Graph'
  return `${label}: ${count(n, 'node')}, ${count(edges.length, 'link')}, ${count(hello.p, 'layer')}`
}

/**
 * The ratio a coin flip per node achieves on average: every edge is cut half the time. A
 * run starts close to this line, so it is the honest baseline for the curve.
 */
export function randomGuessRatio(hello: HelloMessage): number {
  const total = hello.graph.edges.reduce((sum, [, , weight]) => sum + weight, 0)
  return total / 2 / hello.c_max
}

/** A cut value: whole numbers stay whole, expectations get two decimals. */
export function cut(value: number, decimals = 0): string {
  return value.toFixed(decimals)
}
