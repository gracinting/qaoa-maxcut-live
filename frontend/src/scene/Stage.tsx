import { OrbitControls } from '@react-three/drei/core/OrbitControls.js'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Bloom, EffectComposer, Noise, ToneMapping, Vignette } from '@react-three/postprocessing'
import { BlendFunction, ToneMappingMode, type BloomEffect } from 'postprocessing'
import { useEffect, useMemo, useRef } from 'react'
import type { PerspectiveCamera } from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { useRunStore } from '../state/store'
import { Graph3D } from './Graph3D'
import { cameraDistance } from './GraphView'
import { readSceneTokens } from './materials'
import { usePrefersReducedMotion } from './usePrefersReducedMotion'

const FOV = 45
const ORBIT_RAD_PER_S = 0.05
const ORBIT_RESUME_MS = 6000
const BLOOM_INTENSITY = 0.5
const BLOOM_PULSE = 0.9 // added to the bloom for a moment when a run ends
const NOISE_OPACITY = 0.004

/** Keeps both lobes in frame at any aspect ratio, and drifts round the graph when idle. */
function CameraRig({ still, focusY }: { still: boolean; focusY: number }) {
  const controls = useRef<OrbitControlsImpl>(null)
  const orbiting = useRef(true)
  const camera = useThree((three) => three.camera) as PerspectiveCamera
  const size = useThree((three) => three.size)

  useEffect(() => {
    camera.position.setLength(cameraDistance(size.width / size.height, FOV))
    // Draw the scene's centre `focusY` pixels below the middle of the canvas, where the
    // free part of the stage is on a narrow screen. The orbit still turns about the graph.
    if (focusY === 0) camera.clearViewOffset()
    else camera.setViewOffset(size.width, size.height, 0, -focusY, size.width, size.height)
  }, [camera, size, focusY])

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

function Effects({ still, grain }: { still: boolean; grain: boolean }) {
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
    if (effect !== null) effect.intensity = BLOOM_INTENSITY + BLOOM_PULSE * pulse.current
  })

  return (
    <EffectComposer>
      <Bloom
        ref={bloom}
        mipmapBlur
        luminanceThreshold={0.75}
        luminanceSmoothing={0.15}
        intensity={BLOOM_INTENSITY}
        radius={0.6}
      />
      {/* A certain node is brighter than the display can show, which is what makes it bloom.
          Clipping each channel would turn amber yellow; this keeps the hue. */}
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      <Vignette darkness={0.35} offset={0.3} />
      {/* blended in linear light: this is about 2.5% in display terms on the dark page */}
      {grain ? <Noise opacity={NOISE_OPACITY} blendFunction={BlendFunction.SCREEN} /> : <></>}
    </EffectComposer>
  )
}

/** The stage is the page: one canvas behind everything, with the graph in it. */
interface StageProps {
  /** How far below the middle of the viewport the graph should be centred, in pixels. */
  focusY?: number
  /** Film grain over the scene; off when the page is being recorded. */
  grain?: boolean
}

export function Stage({ focusY = 0, grain = true }: StageProps) {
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
      <CameraRig still={still} focusY={focusY} />
      {hello !== null && <Graph3D key={runSeq} hello={hello} tokens={tokens} />}
      <Effects still={still} grain={grain} />
    </Canvas>
  )
}
