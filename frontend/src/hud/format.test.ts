import { describe, expect, it } from 'vitest'
import live from '../transport/__fixtures__/live.json'
import type { HelloMessage } from '../transport'
import { describeGraph, randomGuessRatio } from './format'

const hello = (live as unknown as HelloMessage[])[0]

describe('describeGraph', () => {
  it('names the graph in plain words', () => {
    expect(describeGraph(hello)).toBe('Ring: 8 nodes, 8 links, 1 layer')
    const wan: HelloMessage = { ...hello, p: 3, graph: { ...hello.graph, kind: 'wan', n: 12 } }
    expect(describeGraph(wan)).toBe('Regional network: 12 nodes, 8 links, 3 layers')
    const custom: HelloMessage = { ...hello, graph: { ...hello.graph, kind: 'custom' } }
    expect(describeGraph(custom)).toMatch(/^Custom graph:/)
  })
})

describe('randomGuessRatio', () => {
  it('is half the total edge weight over the best cut', () => {
    expect(randomGuessRatio(hello)).toBeCloseTo(4 / 8) // 8 unit edges, c_max 8
    const weighted: HelloMessage = {
      ...hello,
      c_max: 10,
      graph: {
        ...hello.graph,
        edges: [
          [0, 1, 3],
          [1, 2, 5],
        ],
      },
    }
    expect(randomGuessRatio(weighted)).toBeCloseTo(0.4)
  })
})
