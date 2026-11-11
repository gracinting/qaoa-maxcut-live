import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ConnectDialog } from './ConnectDialog'

function open(overrides: Partial<Parameters<typeof ConnectDialog>[0]> = {}) {
  const onConnect = vi.fn()
  const onCancel = vi.fn()
  render(
    <ConnectDialog
      open
      pageProtocol="https:"
      pageOrigin="https://someone.github.io"
      onConnect={onConnect}
      onCancel={onCancel}
      {...overrides}
    />,
  )
  const field = screen.getByLabelText<HTMLInputElement>('Socket address')
  return { onConnect, onCancel, field }
}

describe('ConnectDialog', () => {
  it('offers the local backend by default', () => {
    const { field } = open()
    expect(field.value).toBe('ws://localhost:8000/ws')
  })

  it('says when ws:// is allowed and when wss:// is needed', () => {
    open()
    expect(screen.getByText(/only to localhost/)).toBeInTheDocument()
    expect(screen.getByText(/wss:\/\//)).toBeInTheDocument()
  })

  it('tells a page served from elsewhere which origin the backend must allow', () => {
    open()
    expect(screen.getByText(/QAOA_CORS_ORIGINS=https:\/\/someone\.github\.io/)).toBeInTheDocument()
  })

  it('leaves that out on a local page, where the backend already allows it', () => {
    open({ pageProtocol: 'http:', pageOrigin: 'http://localhost:5173' })
    expect(screen.queryByText(/QAOA_CORS_ORIGINS/)).not.toBeInTheDocument()
  })

  it('connects to the address entered', () => {
    const { onConnect, field } = open()
    fireEvent.change(field, { target: { value: ' wss://qaoa.example.org/ws ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(onConnect).toHaveBeenCalledWith('wss://qaoa.example.org/ws')
  })

  it('refuses an address the browser would block, and says why', () => {
    const { onConnect, field } = open()
    fireEvent.change(field, { target: { value: 'ws://192.168.1.20:8000/ws' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(onConnect).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent(/Use wss:\/\//)
    expect(field).toHaveAttribute('aria-invalid', 'true')
  })

  it('cancels', () => {
    const { onCancel, onConnect } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalled()
    expect(onConnect).not.toHaveBeenCalled()
  })

  it('renders nothing while closed', () => {
    const { container } = render(
      <ConnectDialog
        open={false}
        pageProtocol="http:"
        pageOrigin="http://localhost:5173"
        onConnect={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
