/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  // GitHub Pages serves the site under the repository name; the Pages workflow passes it.
  base: process.env.BASE_PATH ?? '/',
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      // Only the socket is proxied, so browser code can use a relative `/ws`.
      // /runs is deliberately not proxied: Vite serves public/runs/ (the replay
      // files) at that path, and the backend's GET /runs is reached via CORS.
      // 127.0.0.1, not localhost: Node resolves localhost to ::1 first, and
      // uvicorn listens on IPv4 only.
      '/ws': { target: 'http://127.0.0.1:8000', ws: true },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // @react-three/fiber 8 has no `exports` map, only `main` (CJS) and `module`
    // (ESM). Tests resolve bare imports the Node way and would get the CJS build,
    // which pulls in three's CJS build too: two copies of three in one process,
    // and `instanceof` checks fail. Point tests at the ESM entry the browser
    // uses, and inline the package so Vite, not Node, loads that file.
    alias: [
      {
        find: /^@react-three\/fiber$/,
        replacement: '@react-three/fiber/dist/react-three-fiber.esm.js',
      },
      // maath, which @react-three/postprocessing imports, has the same shape and problem
      { find: /^maath$/, replacement: 'maath/dist/maath.esm.js' },
    ],
    server: { deps: { inline: [/@react-three\//] } },
  },
})
