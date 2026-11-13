import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { runStore } from './state/store'
import run from './transport/__fixtures__/run.json'

const index = {
  default: 'fixture',
  runs: [{ id: 'fixture', file: 'fixture.json', title: 'Ring of eight', caption: 'A test run.' }],
}

/** Answer requests whose URL ends with one of the keys; everything else is a 404. */
function serve(routes: Record<string, unknown>) {
  const respond = (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const route = Object.keys(routes).find((ending) => url.endsWith(ending))
    const body = route === undefined ? null : routes[route]
    return Promise.resolve({
      ok: route !== undefined,
      status: route === undefined ? 404 : 200,
      json: () => Promise.resolve(body),
    } as Response)
  }
  vi.stubGlobal('fetch', vi.fn(respond))
}

beforeEach(() => {
  runStore.setState(runStore.getInitialState(), true)
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('App', () => {
  it('shows the title and mounts the stage', () => {
    serve({})
    const { container } = render(<App />)
    expect(screen.getByRole('heading', { level: 1, name: 'QAOA Max-Cut Live' })).toBeInTheDocument()
    expect(container.querySelector('.stage canvas')).toBeInTheDocument()
  })

  it('plays the default recording on load', async () => {
    serve({ 'runs/index.json': index, 'runs/fixture.json': run })
    render(<App />)
    expect(await screen.findByText('Ring: 8 nodes, 8 links, 1 layer')).toBeInTheDocument()
    expect(screen.getByText('A test run.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    expect(runStore.getState()).toMatchObject({ sourceKind: 'replay', playing: true })
    // the label must name the slider itself, not the number shown beside it
    expect(screen.getByRole('slider', { name: /Speed/ })).toHaveValue('12')
  })

  it('pauses and plays with the space bar, and steps with the arrow keys', async () => {
    serve({ 'runs/index.json': index, 'runs/fixture.json': run })
    render(<App />)
    await screen.findByRole('button', { name: 'Pause' })
    fireEvent.keyDown(window, { key: ' ' })
    expect(await screen.findByRole('button', { name: 'Play' })).toBeInTheDocument()
    const before = runStore.getState().cursor
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(runStore.getState().cursor).toBe(before + 1)
    fireEvent.keyDown(window, { key: '9' })
    expect(runStore.getState().speed).toBe(60)
  })

  it('takes the run, the speed and autoplay from the URL', async () => {
    const two = {
      ...index,
      runs: [...index.runs, { ...index.runs[0], id: 'other', title: 'Other' }],
    }
    serve({ 'runs/index.json': two, 'runs/fixture.json': run })
    window.history.replaceState(null, '', '/?run=other&speed=30&autoplay=0')
    render(<App />)
    expect(await screen.findByRole('combobox', { name: 'Run' })).toHaveValue('other')
    expect(runStore.getState()).toMatchObject({ speed: 30, playing: false, hello: null })
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })

  it('hides the controls with chrome=min and still plays', async () => {
    serve({ 'runs/index.json': index, 'runs/fixture.json': run })
    window.history.replaceState(null, '', '/?chrome=min')
    render(<App />)
    expect(await screen.findByText('Ring: 8 nodes, 8 links, 1 layer')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument()
    expect(screen.getByText('Approximation ratio')).toBeInTheDocument()
    expect(runStore.getState().playing).toBe(true)
  })

  it('asks for the backend address before going live', async () => {
    serve({ 'runs/index.json': index, 'runs/fixture.json': run })
    render(<App />)
    await screen.findByRole('button', { name: 'Pause' })
    fireEvent.click(screen.getByRole('button', { name: 'Live backend' }))
    expect(screen.getByLabelText('Socket address')).toHaveValue('ws://localhost:8000/ws')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByLabelText('Socket address')).not.toBeInTheDocument()
    expect(runStore.getState().sourceKind).toBe('replay')
  })

  it('opens on a linked step and holds there', async () => {
    serve({ 'runs/index.json': index, 'runs/fixture.json': run })
    window.history.replaceState(null, '', '/?run=fixture&step=9')
    render(<App />)
    expect(await screen.findByText('Ring: 8 nodes, 8 links, 1 layer')).toBeInTheDocument()
    expect(runStore.getState()).toMatchObject({ cursor: 9, playing: false })
    expect(runStore.getState().frames).toHaveLength(10)
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })

  it('opens and closes the details drawer from the controls', async () => {
    serve({ 'runs/index.json': index, 'runs/fixture.json': run })
    render(<App />)
    await screen.findByRole('button', { name: 'Pause' })
    const toggle = screen.getByRole('button', { name: 'Details' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('region', { name: 'Details' })).not.toBeInTheDocument()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('region', { name: 'Details' })).toBeInTheDocument()
    expect(screen.getByRole('slider', { name: /Step/ })).toBeInTheDocument()
    fireEvent.click(toggle)
    expect(screen.queryByRole('region', { name: 'Details' })).not.toBeInTheDocument()
  })

  it('says so when there are no recordings to play', async () => {
    serve({})
    render(<App />)
    expect(await screen.findByText(/No recordings to play/)).toBeInTheDocument()
  })
})
