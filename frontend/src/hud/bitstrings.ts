import { sidesFromBits } from '../scene/GraphView'
import type { TopEntry } from '../transport'

export interface CutRow {
  /** The cut as a bitstring, written the way round the scene shows it. */
  bits: string
  /** +1 (channel A) or -1 (channel B) per node, agreeing with the frame's `z`. */
  sides: number[]
  /** The probability of this cut: the bitstring's plus its complement's. */
  probability: number
  cut: number
  /** True when no cut is larger. */
  best: boolean
}

const complement = (bits: string) => Array.from(bits, (bit) => (bit === '0' ? '1' : '0')).join('')

/**
 * The distinct cuts among a frame's most probable bitstrings. A bitstring and its
 * complement are the same cut and equally likely, so the list of eight is really a list
 * of about four: each pair is merged and its probabilities added.
 */
export function distinctCuts(
  top: readonly TopEntry[],
  z: readonly number[],
  cMax: number,
): CutRow[] {
  const merged = new Map<string, { probability: number; cut: number }>()
  for (const [bits, probability, cut] of top) {
    const key = bits.startsWith('1') ? complement(bits) : bits
    const seen = merged.get(key)
    if (seen === undefined) merged.set(key, { probability, cut })
    else seen.probability += probability
  }
  return [...merged.entries()]
    .sort(([, a], [, b]) => b.probability - a.probability)
    .map(([key, { probability, cut }]) => {
      const sides = sidesFromBits(key, z)
      return {
        bits: sides.map((side) => (side > 0 ? '0' : '1')).join(''),
        sides,
        probability,
        cut,
        best: cut >= cMax - 1e-9,
      }
    })
}
