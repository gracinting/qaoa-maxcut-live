import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { checkSocketUrl, DEFAULT_SOCKET_URL, isLocalPage } from '../state/params'

interface ConnectDialogProps {
  open: boolean
  /** `location.protocol` and `location.origin` of the page, passed in so they can be tested. */
  pageProtocol: string
  pageOrigin: string
  onConnect: (socketUrl: string) => void
  onCancel: () => void
}

/** Asks where the live backend is. A recording needs none of this; a live run does. */
export function ConnectDialog(props: ConnectDialogProps) {
  return props.open ? <OpenDialog {...props} /> : null
}

function OpenDialog({ pageProtocol, pageOrigin, onConnect, onCancel }: ConnectDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [address, setAddress] = useState(DEFAULT_SOCKET_URL)
  const [refusal, setRefusal] = useState<string | null>(null)
  const titleId = useId()
  const refusalId = useId()

  useEffect(() => {
    const element = dialog.current
    if (element === null || element.open) return
    // a modal dialog traps focus and closes on Escape; the fallback is for test DOMs
    if (typeof element.showModal === 'function') element.showModal()
    else element.setAttribute('open', '')
  }, [])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const socketUrl = address.trim()
    const problem = checkSocketUrl(socketUrl, pageProtocol)
    if (problem === null) onConnect(socketUrl)
    else setRefusal(problem)
  }

  const pageIsLocal = isLocalPage(pageOrigin)

  return (
    <dialog
      ref={dialog}
      className="dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onCancel()
      }}
    >
      <form onSubmit={submit} noValidate>
        <h2 id={titleId} className="dialog__title">
          Connect to a live backend
        </h2>
        <p>
          Start the backend on your machine with <code>make dev</code>, then connect. The page
          streams a run while it is being computed.
        </p>
        <label className="field">
          <span className="micro">Socket address</span>
          <input
            type="text"
            inputMode="url"
            spellCheck={false}
            autoComplete="off"
            value={address}
            aria-invalid={refusal !== null}
            aria-describedby={refusal === null ? undefined : refusalId}
            onChange={(event) => {
              setAddress(event.target.value)
              setRefusal(null)
            }}
          />
        </label>
        {refusal !== null && (
          <p id={refusalId} role="alert" className="dialog__refusal">
            {refusal}
          </p>
        )}
        <p className="dialog__note">
          A page served over HTTPS may open an insecure <code>ws://</code> socket only to localhost.
          Any other host needs <code>wss://</code>.
        </p>
        {!pageIsLocal && (
          <p className="dialog__note">
            The backend accepts sockets only from pages it has been told about. Start it with{' '}
            <code>QAOA_CORS_ORIGINS={pageOrigin}</code>.
          </p>
        )}
        <div className="dialog__actions">
          <button type="button" className="text-button" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="text-button text-button--primary">
            Connect
          </button>
        </div>
      </form>
    </dialog>
  )
}
