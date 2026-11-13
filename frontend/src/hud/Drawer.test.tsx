import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunController } from '../state/controller'
import { runStore } from '../state/store'
import live from '../transport/__fixtures__/live.json'
import type { HelloMessage, Landscape, RunMessage } from '../transport'
import { Drawer } from './Drawer'

const messages = live as unknown as RunMessage[]
const hello = messages[0] as HelloMessage
const seek = vi.fn()
const controller = { seek } as unknown as RunController

function load(...received: RunMessage[]) {
  received.forEach((msg) => {
    runStore.getState().receive(msg)
  })
}

function open() {
  return render(<Drawer controller={controller} runId="fixture" theme="dark" />)
}

beforeEach(() => {
  runStore.setState(runStore.getInitialState(), true)
  seek.mockClear()
  // jsdom has no canvas; keep it quiet instead of logging "not implemented"
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})

describe('Drawer', () => {
  it('says what it is waiting for before a run has a frame', () => {
    open()
    expect(screen.getByText(/Play a run to see/)).toBeInTheDocument()
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
  })

  it('lists the distinct cuts of the frame on screen, most likely first', () => {
    load(...messages.slice(0, 12))
    open()
    const rows = within(screen.getByRole('list', { name: 'Most likely cuts' })).getAllByRole(
      'listitem',
    )
    expect(rows.length).toBeGreaterThanOrEqual(1)
    expect(rows.length).toBeLessThanOrEqual(8)
    const percents = rows.map((row) => parseFloat(within(row).getByText(/%$/).textContent))
    expect([...percents].sort((a, b) => b - a)).toEqual(percents)
    // every row draws one square per node
    expect(rows[0].querySelectorAll('.bit')).toHaveLength(hello.graph.n)
  })

  it('scrubs a replay to the step chosen', () => {
    load(...messages.slice(0, 12))
    open()
    const slider = screen.getByRole('slider', { name: /Step/ })
    expect(slider).toHaveAttribute('max', String(hello.optimizer.steps))
    expect(slider).toHaveValue('10')
    fireEvent.change(slider, { target: { value: '4' } })
    expect(seek).toHaveBeenCalledWith(4)
  })

  it('cannot scrub a live run', () => {
    runStore.getState().setSource('live')
    load(...messages.slice(0, 6))
    open()
    expect(screen.getByRole('slider', { name: /Step/ })).toBeDisabled()
    expect(screen.getByText(/A live run cannot be rewound/)).toBeInTheDocument()
  })

  it('draws the cost surface only for a recording that has one', () => {
    load(...messages.slice(0, 6))
    const { unmount } = open()
    expect(screen.queryByRole('figure', { name: /Cost over both angles/ })).not.toBeInTheDocument()
    unmount()

    const landscape: Landscape = {
      gamma: [0, 3.14159],
      beta: [0, 1.5708],
      cost: [
        [1, 2, 3],
        [2, 4, 3],
      ],
    }
    runStore.setState(runStore.getInitialState(), true)
    load({ ...hello, landscape }, ...messages.slice(1, 6))
    open()
    const figure = screen.getByRole('figure', { name: /Cost over both angles/ })
    expect(figure.querySelector('canvas')).toBeInTheDocument()
    expect(figure.querySelector('.heat__path')).toBeInTheDocument()
    // the surface is why this run exists: it comes before the cuts, which may need a scroll
    const cuts = screen.getByRole('list', { name: 'Most likely cuts' })
    expect(figure.compareDocumentPosition(cuts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('copies a link to the step on screen', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    load(...messages.slice(0, 7))
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Copy a link to this step' }))
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/\?run=fixture&step=5$/))
    expect(await screen.findByRole('button', { name: 'Link copied' })).toBeInTheDocument()
  })
})
