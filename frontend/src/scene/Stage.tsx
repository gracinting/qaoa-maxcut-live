import { Canvas } from '@react-three/fiber'

/**
 * The full-viewport WebGL stage. The stage is the page, so there is no card or
 * frame around it. It is empty until Phase 4 adds the graph, forces and post.
 * The canvas is transparent, so the page background comes from tokens.css.
 */
export function Stage() {
  return (
    <Canvas
      className="stage"
      dpr={[1, 2]}
      gl={{ alpha: true, antialias: true }}
      camera={{ position: [0, 0, 160], fov: 45 }}
    />
  )
}
