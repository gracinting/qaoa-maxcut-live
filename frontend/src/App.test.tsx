import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import App from './App'

describe('App shell', () => {
  it('shows the project title', () => {
    render(<App />)
    expect(screen.getByRole('heading', { level: 1, name: 'QAOA Max-Cut Live' })).toBeInTheDocument()
  })

  it('mounts an empty stage canvas', () => {
    const { container } = render(<App />)
    expect(container.querySelector('.stage canvas')).toBeInTheDocument()
  })
})
