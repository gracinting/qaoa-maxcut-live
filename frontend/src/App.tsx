import { Stage } from './scene/Stage'

export default function App() {
  return (
    <main className="app">
      <Stage />
      <header className="title-panel">
        <h1 className="title">QAOA Max-Cut Live</h1>
        <p className="micro">Two-channel network partitioning</p>
      </header>
    </main>
  )
}
