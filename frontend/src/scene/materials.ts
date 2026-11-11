// The two materials that need a shader patch, and the design tokens the scene draws with.
import {
  AdditiveBlending,
  Color,
  DoubleSide,
  LineBasicMaterial,
  MeshBasicMaterial,
  MeshStandardMaterial,
} from 'three'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import type { Palette, RGB } from './colors'

export interface SceneTokens {
  palette: Palette
  background: Color
  text: Color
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
  return {
    palette: {
      a: rgb(token('--part-a')),
      b: rgb(token('--part-b')),
      neutral: rgb(token('--neutral')),
    },
    background: token('--bg'),
    text: token('--text'),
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
 * multiplies it by a per-segment `instanceWidth`. Blending is additive: against the dark
 * stage, a colour scaled by its opacity is that opacity, which gives per-edge opacity
 * without per-vertex alpha.
 */
export function createEdgeMaterial(): LineMaterial {
  const material = new LineMaterial({
    vertexColors: true,
    linewidth: 1,
    transparent: true,
    blending: AdditiveBlending,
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
