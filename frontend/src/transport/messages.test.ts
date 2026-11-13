import { describe, expect, it } from 'vitest'
import run from './__fixtures__/run.json'
import { bestOf, helloFromMeta, isServerMessage } from './messages'
import type { Landscape, RunFile, TopEntry } from './protocol.gen'

const meta = (run as unknown as RunFile).meta

describe('helloFromMeta', () => {
  it('is the meta with the envelope, without the two fields only a file has', () => {
    const hello = helloFromMeta(meta)
    expect(hello).toMatchObject({ v: 1, type: 'hello', run_id: meta.run_id, c_max: meta.c_max })
    expect(hello).not.toHaveProperty('created')
    expect(hello).not.toHaveProperty('wall_ms')
    expect(hello).not.toHaveProperty('landscape')
  })

  it("carries a recording's landscape to the page", () => {
    const landscape: Landscape = { gamma: [0, 3.14159], beta: [0, 1.5708], cost: [[1, 2]] }
    expect(helloFromMeta({ ...meta, landscape }).landscape).toBe(landscape)
  })
})

describe('bestOf', () => {
  it('takes the largest cut, and of equal cuts the more probable', () => {
    const top: TopEntry[] = [
      ['0000', 0.4, 0],
      ['0101', 0.2, 4],
      ['1010', 0.3, 4],
      ['0011', 0.1, 2],
    ]
    expect(bestOf(top, 4)).toEqual({ bits: '1010', cut: 4, ratio: 1 })
  })

  it('keeps the first of entries that tie on both', () => {
    const top: TopEntry[] = [
      ['0101', 0.25, 4],
      ['1010', 0.25, 4],
    ]
    expect(bestOf(top, 8).bits).toBe('0101')
  })
})

describe('isServerMessage', () => {
  it('accepts v1 messages of a known type only', () => {
    expect(isServerMessage({ v: 1, type: 'pong' })).toBe(true)
    expect(isServerMessage({ v: 2, type: 'pong' })).toBe(false)
    expect(isServerMessage({ v: 1, type: 'start' })).toBe(false)
    expect(isServerMessage('hello')).toBe(false)
    expect(isServerMessage(null)).toBe(false)
  })
})
