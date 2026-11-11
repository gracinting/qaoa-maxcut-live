import { useRunStore } from '../state/store'
import { describeGraph } from './format'

export function TitlePanel() {
  const hello = useRunStore((state) => state.hello)
  const loaded = useRunStore((state) => state.connection === 'open')
  return (
    <section className="panel panel--title" aria-labelledby="page-title">
      <h1 id="page-title" className="title">
        QAOA Max-Cut Live
      </h1>
      <p className="lede">
        A simulated quantum optimizer sorts the nodes of a network onto two channels, so that as
        many links as possible join nodes on different channels.
      </p>
      <ul className="legend" aria-label="Colour key">
        <li>
          <span className="swatch swatch--a" />
          Channel A
        </li>
        <li>
          <span className="swatch swatch--b" />
          Channel B
        </li>
        <li>
          <span className="swatch swatch--neutral" />
          Undecided
        </li>
      </ul>
      <p className="run-line">
        {hello !== null ? describeGraph(hello) : loaded ? 'Ready. Press play.' : 'Loading a run.'}
      </p>
    </section>
  )
}
