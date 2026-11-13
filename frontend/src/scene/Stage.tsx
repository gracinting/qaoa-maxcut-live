import { OrbitControls } from '@react-three/drei/core/OrbitControls.js'
import { Canvas, useFrame } from '@react-three/fiber'
import { Bloom, EffectComposer, Noise, ToneMapping, Vignette } from '@react-three/postprocessing'
import { BlendFunction, ToneMappingMode, type BloomEffect } from 'postprocessing'
import { useEffect, useMemo, useRef } from 'react'
import type { PerspectiveCamera } from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { useRunStore } from '../state/store'
import { Graph3D } from './Graph3D'
import { cameraDistance } from './GraphView'
import { readSceneTokens, type SceneTokens } from './materials'
import { usePrefersReducedMotion } from './usePrefersReducedMotion'

const FOV = 45
const ORBIT_RAD_PER_S = 0.05
const ORBIT_RESUME_MS = 6000
const FOCUS_EASE_PER_S = 9 // how fast the framing follows a panel that opens or closes
const BLOOM_PULSE = 0.9 // added to the bloom for a moment when a run ends
const NOISE_OPACITY = 0.004

/** The part of the stage that no panel covers. */
export interface StageFocus {
  /** Its centre, in pixels from the centre of the viewport. */
  x: number
  y: number
  /** How much of the viewport's width the panels take from the graph, in pixels. */
  cover: number
}

interface Framing extends StageFocus {
  width: number
  height: number
}

/**
 * Draw the scene's centre `focus` pixels from the middle of the canvas, and stand far
 * enough back that both lobes fit in the width this leaves. The orbit still turns about
 * the graph: only the picture is shifted, not the camera's target.
 */
function frameCamera(camera: PerspectiveCamera, framing: Framing) {
  const { x, y, cover, width, height } = framing
  const freeWidth = Math.max(1, width - cover)
  camera.position.setLength(cameraDistance(freeWidth / height, FOV))
  if (x === 0 && y === 0) camera.clearViewOffset()
  else camera.setViewOffset(width, height, -x, -y, width, height)
}

/** Keeps both lobes in frame at any aspect ratio, and drifts round the graph when idle. */
function CameraRig({ still, focus }: { still: boolean; focus: StageFocus }) {
  const controls = useRef<OrbitControlsImpl>(null)
  const orbiting = useRef(true)
  const framed = useRef<Framing | null>(null) // the framing in use; null before the first frame

  useFrame((three, delta) => {
    const { width, height } = three.size
    const was = framed.current
    const resized = was === null || was.width !== width || was.height !== height
    // once framed, leave the camera alone, so a zoom the visitor chose is kept
    if (!resized && was.x === focus.x && was.y === focus.y && was.cover === focus.cover) return
    // A new canvas size is framed at once; a panel opening is followed over a few frames.
    const k = resized || still ? 1 : 1 - Math.exp(-FOCUS_EASE_PER_S * Math.min(delta, 0.1))
    const from = was ?? focus
    const toward = (key: keyof StageFocus) => from[key] + (focus[key] - from[key]) * k
    const next = { x: toward('x'), y: toward('y'), cover: toward('cover') }
    const arrived = (['x', 'y', 'cover'] as const).every(
      (key) => Math.abs(focus[key] - next[key]) < 0.5,
    )
    framed.current = { ...(arrived ? focus : next), width, height }
    frameCamera(three.camera as PerspectiveCamera, framed.current)
  })

  useEffect(() => {
    const orbit = controls.current
    if (orbit === null) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const onStart = () => {
      orbiting.current = false
      clearTimeout(timer)
    }
    const onEnd = () => {
      timer = setTimeout(() => (orbiting.current = true), ORBIT_RESUME_MS)
    }
    orbit.addEventListener('start', onStart)
    orbit.addEventListener('end', onEnd)
    return () => {
      clearTimeout(timer)
      orbit.removeEventListener('start', onStart)
      orbit.removeEventListener('end', onEnd)
    }
  }, [])

  useFrame((_, delta) => {
    const orbit = controls.current
    if (orbit === null || still || !orbiting.current) return
    orbit.setAzimuthalAngle(orbit.getAzimuthalAngle() + ORBIT_RAD_PER_S * Math.min(delta, 0.1))
  })

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      enablePan={false}
      minDistance={70}
      maxDistance={700}
    />
  )
}

interface EffectsProps {
  still: boolean
  grain: boolean
  tokens: SceneTokens
}

function Effects({ still, grain, tokens }: EffectsProps) {
  // the wrapper types its ref as the effect's class, but hands back an instance
  const bloom = useRef<typeof BloomEffect>(null)
  const pulse = useRef(0)
  const finished = useRunStore((state) => state.done !== null)

  useEffect(() => {
    if (finished && !still) pulse.current = 1
  }, [finished, still])

  useFrame((_, delta) => {
    pulse.current *= Math.exp(-2.2 * Math.min(delta, 0.1))
    const effect = bloom.current as unknown as BloomEffect | null
    if (effect !== null) effect.intensity = tokens.bloom + BLOOM_PULSE * pulse.current
  })

  // A light stage is already bright everywhere, so bloom would wash it out and grain,
  // which is added light, would not show: the light theme's tokens turn both off.
  const lit = tokens.blend === 'add'
  return (
    <EffectComposer>
      {tokens.bloom > 0 ? (
        <Bloom
          ref={bloom}
          mipmapBlur
          luminanceThreshold={0.75}
          luminanceSmoothing={0.15}
          intensity={tokens.bloom}
          radius={0.6}
        />
      ) : (
        <></>
      )}
      {/* A certain node is brighter than the display can show, which is what makes it bloom.
          Clipping each channel would turn amber yellow; this keeps the hue. */}
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      <Vignette darkness={lit ? 0.35 : 0.12} offset={0.3} />
      {/* blended in linear light: this is about 2.5% in display terms on the dark page */}
      {grain && lit ? (
        <Noise opacity={NOISE_OPACITY} blendFunction={BlendFunction.SCREEN} />
      ) : (
        <></>
      )}
    </EffectComposer>
  )
}

/** The stage is the page: one canvas behind everything, with the graph in it. */
interface StageProps {
  /** Where to centre the graph, when panels cover part of the viewport. */
  focus?: StageFocus
  /** Film grain over the scene; off when the page is being recorded. */
  grain?: boolean
}

const CENTRED: StageFocus = { x: 0, y: 0, cover: 0 }

export function Stage({ focus = CENTRED, grain = true }: StageProps) {
  const hello = useRunStore((state) => state.hello)
  const runSeq = useRunStore((state) => state.runSeq)
  const still = usePrefersReducedMotion()
  const tokens = useMemo(() => readSceneTokens(), [])

  return (
    <Canvas
      className="stage"
      flat
      dpr={[1, 2]}
      gl={{ antialias: false, powerPreference: 'high-performance' }}
      camera={{ position: [0, 30, 185], fov: FOV, near: 1, far: 2000 }}
    >
      <color attach="background" args={[tokens.background]} />
      <ambientLight intensity={0.6} />
      <directionalLight position={[80, 120, 160]} intensity={1.1} />
      <CameraRig still={still} focus={focus} />
      {hello !== null && <Graph3D key={runSeq} hello={hello} tokens={tokens} />}
      <Effects still={still} grain={grain} tokens={tokens} />
    </Canvas>
  )
}
