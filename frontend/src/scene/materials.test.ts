import { afterEach, describe, expect, it } from 'vitest'
import { readSceneTokens } from './materials'

const root = document.documentElement

afterEach(() => {
  root.removeAttribute('style')
})

describe('readSceneTokens', () => {
  it("reads the scene's colours and how to compose it from the design tokens", () => {
    root.style.setProperty('--part-a', '#ff0000')
    root.style.setProperty('--scene-blend', ' multiply ')
    root.style.setProperty('--scene-bloom', '0')
    root.style.setProperty('--scene-glow', '0.25')
    const tokens = readSceneTokens()
    expect(tokens.palette.a).toEqual([1, 0, 0])
    expect(tokens).toMatchObject({ blend: 'multiply', bloom: 0, glow: 0.25 })
  })

  it('defaults to the dark stage when a token is missing', () => {
    expect(readSceneTokens()).toMatchObject({ blend: 'add', bloom: 0.5, glow: 1 })
  })
})
