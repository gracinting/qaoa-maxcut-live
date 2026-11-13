import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './styles/tokens.css'
import './styles/tokens.light.css'
import './styles/base.css'
import App from './App'
import { parseParams } from './state/params'

// The scene reads its tokens once, when it mounts, so the theme is set before anything renders.
if (parseParams(window.location.search).theme === 'light') {
  document.documentElement.dataset.theme = 'light'
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
