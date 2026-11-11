import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { runStore } from '../state/store'
import type { HelloMessage } from '../transport'
import { GraphView } from './GraphView'
import type { SceneTokens } from './materials'

interface Graph3DProps {
  hello: HelloMessage
  tokens: SceneTokens
}

/**
 * Puts a GraphView in the scene and updates it every rendered frame. It reads the store
 * inside the render loop rather than through React, so a frame arriving 60 times a second
 * never re-renders a component.
 */
export function Graph3D({ hello, tokens }: Graph3DProps) {
  const view = useMemo(() => new GraphView(hello, tokens), [hello, tokens])
  useEffect(
    () => () => {
      view.dispose()
    },
    [view],
  )
  useFrame((_, delta) => {
    view.update(Math.min(delta, 0.1), runStore.getState()) // a hidden tab returns with a huge delta
  })
  return <primitive object={view.root} />
}
