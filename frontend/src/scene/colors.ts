// How a node's partition coordinate becomes its colour and glow. Pure functions: the colours
// themselves come from tokens.css and are passed in.

export type RGB = readonly [number, number, number]

export interface Palette {
  /** Partition A, z = +1. */
  a: RGB
  /** Partition B, z = -1. */
  b: RGB
  /** An undecided node, z = 0. */
  neutral: RGB
}

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value))

/**
 * Mix the two partition colours at (1 + z) / 2, then fade toward the neutral grey by
 * 1 - |z|: an undecided node is grey, a certain one is fully its partition's colour.
 */
export function mixColor(
  z: number,
  palette: Palette,
  out: [number, number, number] = [0, 0, 0],
): [number, number, number] {
  const side = clamp(z, -1, 1)
  const towardA = (1 + side) / 2
  const fade = 1 - Math.abs(side)
  for (let c = 0; c < 3; c++) {
    const mixed = palette.b[c] + (palette.a[c] - palette.b[c]) * towardA
    out[c] = mixed + (palette.neutral[c] - mixed) * fade
  }
  return out
}

/** Emissive intensity, 0.2 for an undecided node to 1.2 for a certain one. */
export function glowFor(z: number): number {
  return 0.2 + Math.min(1, Math.abs(z))
}
