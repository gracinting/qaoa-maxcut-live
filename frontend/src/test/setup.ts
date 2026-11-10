import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// jsdom has no ResizeObserver. The R3F <Canvas> measures its container with one,
// and only creates a WebGL renderer once that size is non-zero. A no-op observer
// keeps the size at zero, so tests render the real canvas element without WebGL.
class NoopResizeObserver implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver ??= NoopResizeObserver

afterEach(() => {
  cleanup()
})
