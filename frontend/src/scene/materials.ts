// The two materials that need a shader patch, and the design tokens the scene draws with.
import {
  AdditiveBlending,
  Color,
  DoubleSide,
  LineBasicMaterial,
  MeshBasicMaterial,
  MeshStandardMaterial,
  MultiplyBlending,
} from 'three'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import type { Palette, RGB } from './colors'

export interface SceneTokens {
  palette: Palette
  background: Color
  text: Color
  /**
   * How edges are composed onto the stage. A dark stage is lit: `add`. A light stage
   * cannot be made brighter, so the light theme takes light away: `multiply`.
   */
  blend: 'add' | 'multiply'
  /** Bloom intensity; 0 turns the effect off. */
  bloom: number
  /** Scales how strongly a certain node emits. */
  glow: number
}

/**
 * Colours are defined once, in tokens.css. three.js cannot read CSS, so the scene reads the
 * custom properties here and converts them to its linear working space.
 */
export function readSceneTokens(): SceneTokens {
  const style = getComputedStyle(document.documentElement)
  const token = (name: string) => {
    const value = style.getPropertyValue(name).trim()
    return value === '' ? new Color() : new Color(value)
  }
  const rgb = (color: Color): RGB => [color.r, color.g, color.b]
  const number = (name: string, fallback: number) => {
    const value = style.getPropertyValue(name).trim()
    return value === '' || Number.isNaN(Number(value)) ? fallback : Number(value)
  }
  return {
    palette: {
      a: rgb(token('--part-a')),
      b: rgb(token('--part-b')),
      neutral: rgb(token('--neutral')),
    },
    background: token('--bg'),
    text: token('--text'),
    blend: style.getPropertyValue('--scene-blend').trim() === 'multiply' ? 'multiply' : 'add',
    bloom: number('--scene-bloom', 0.5),
    glow: number('--scene-glow', 1),
  }
}

/**
 * Nodes are one InstancedMesh. Standard materials have a single emissive intensity, so this
 * patch reads a per-instance `instanceGlow` and makes each node emit its own instance
 * colour at that strength: a certain node glows under bloom, an undecided one does not.
 */
export function createNodeMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 0.6, metalness: 0, emissive: 0xffffff })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float instanceGlow;\nvarying float vGlow;',
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = instanceGlow;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vColor.rgb * vGlow;',
      )
  }
  return material
}

/**
 * Edges are one LineSegments2. Its material has one width for every segment, so this patch
 * multiplies it by a per-segment `instanceWidth`. There is no per-vertex alpha either, so
 * an edge's opacity is folded into its colour: on a dark stage the colour is scaled toward
 * black and added, on a light one it is scaled toward white and multiplied.
 */
export function createEdgeMaterial(blend: SceneTokens['blend']): LineMaterial {
  const material = new LineMaterial({
    vertexColors: true,
    linewidth: 1,
    transparent: true,
    blending: blend === 'add' ? AdditiveBlending : MultiplyBlending,
    premultipliedAlpha: blend === 'multiply', // three requires it for multiply
    depthWrite: false,
  })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        'attribute vec3 instanceEnd;',
        'attribute vec3 instanceEnd;\nattribute float instanceWidth;',
      )
      .replace('offset *= linewidth;', 'offset *= linewidth * instanceWidth;')
  }
  return material
}

/** The faint plane between the lobes that marks the final cut, and its outline. */
export function createCutMaterials(text: Color) {
  return {
    fill: new MeshBasicMaterial({
      color: text,
      transparent: true,
      opacity: 0,
      side: DoubleSide,
      depthWrite: false,
    }),
    outline: new LineBasicMaterial({ color: text, transparent: true, opacity: 0 }),
  }
}
