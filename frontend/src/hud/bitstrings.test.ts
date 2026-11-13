import { describe, expect, it } from 'vitest'
import type { TopEntry } from '../transport'
import { distinctCuts } from './bitstrings'

const top: TopEntry[] = [
  ['0101', 0.2, 4],
  ['1010', 0.2, 4],
  ['0011', 0.12, 2],
  ['1100', 0.12, 2],
  ['0110', 0.05, 2],
  ['0000', 0.01, 0],
]

describe('distinctCuts', () => {
  it('merges a bitstring with its complement, which is the same cut, and adds them up', () => {
    const rows = distinctCuts(top, [1, -1, 1, -1], 4)
    expect(rows.map((row) => row.probability)).toEqual([0.4, 0.24, 0.05, 0.01])
    expect(rows.map((row) => row.cut)).toEqual([4, 2, 2, 0])
  })

  it('orders by probability and marks the cuts that are as large as any', () => {
    const rows = distinctCuts([...top].reverse(), [1, -1, 1, -1], 4)
    expect(rows[0]).toMatchObject({ probability: 0.4, best: true })
    expect(rows.slice(1).every((row) => !row.best)).toBe(true)
  })

  it('writes each cut the way the scene shows it: sides that agree with z', () => {
    expect(distinctCuts(top, [1, -1, 1, -1], 4)[0].sides).toEqual([1, -1, 1, -1])
    expect(distinctCuts(top, [-1, 1, -1, 1], 4)[0].sides).toEqual([-1, 1, -1, 1])
    expect(distinctCuts(top, [-1, 1, -1, 1], 4)[0].bits).toBe('1010')
  })

  it('keeps a lone bitstring whose complement did not make the list', () => {
    const rows = distinctCuts([['0110', 0.05, 2]], [0, 0, 0, 0], 4)
    expect(rows).toHaveLength(1)
    expect(rows[0].probability).toBe(0.05)
  })

  it('is empty for no bitstrings', () => {
    expect(distinctCuts([], [], 4)).toEqual([])
  })
})
