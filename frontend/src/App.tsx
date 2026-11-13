import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChartPanel } from './hud/ChartPanel'
import { ConnectDialog } from './hud/ConnectDialog'
import { ControlsPanel } from './hud/ControlsPanel'
import { Drawer } from './hud/Drawer'
import './hud/hud.css'
import { useStageFocus } from './hud/hooks'
import { StatsPanel } from './hud/StatsPanel'
import { TitlePanel } from './hud/TitlePanel'
import { Stage } from './scene/Stage'
import { RunController } from './state/controller'
import { useKeyboard } from './state/keyboard'
import { parseParams } from './state/params'
import { loadRunIndex, runUrl, type RunIndex } from './state/runIndex'
import { runStore, type SourceKind } from './state/store'

export default function App() {
  const controller = useMemo(() => new RunController(runStore), [])
  useEffect(() => {
    // for poking at a run from the console, and for scripts that wait on a frame
    if (import.meta.env.DEV) Object.assign(window, { qaoa: { store: runStore, controller } })
  }, [controller])
  const params = useMemo(() => parseParams(window.location.search), [])
  const [index, setIndex] = useState<RunIndex | null>(null)
  const [runId, setRunId] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  useKeyboard(controller)
  const focus = useStageFocus()

  const playRecording = useCallback(
    (list: RunIndex, id: string, autoplay = true, step: number | null = null) => {
      const run = list.runs.find((candidate) => candidate.id === id) ?? list.runs[0]
      setRunId(run.id)
      // a linked step is shown and held; otherwise the run plays from the start
      void controller.openReplay(runUrl(run), { autoplay: autoplay && step === null }).then(() => {
        if (step !== null) controller.seek(step)
      })
    },
    [controller],
  )

  // Replay is the default source: load the list of recordings and play one. The URL may
  // name the run and a step to open on, set the speed, or ask it to wait:
  // ?run=<id>&step=97&speed=30&autoplay=0
  useEffect(() => {
    let current = true
    if (params.speed !== null) runStore.getState().setSpeed(params.speed)
    loadRunIndex()
      .then((list) => {
        if (!current) return
        setIndex(list)
        playRecording(list, params.run ?? list.default, params.autoplay, params.step)
      })
      .catch((error: unknown) => {
        if (!current) return
        const reason = error instanceof Error ? error.message : String(error)
        runStore.getState().setProblem(`No recordings to play. ${reason}`)
      })
    return () => {
      current = false
      controller.close()
    }
  }, [controller, playRecording, params])

  const pickSource = (kind: SourceKind) => {
    if (kind === runStore.getState().sourceKind) return
    if (kind === 'live')
      setConnecting(true) // ask where the backend is first
    else if (index !== null) playRecording(index, runId ?? index.default)
  }
  const minimal = params.chrome === 'min'

  return (
    <main className={minimal ? 'app app--min' : 'app'}>
      <Stage focus={focus} grain={params.grain} />
      <div className="hud">
        <TitlePanel />
        <StatsPanel />
        <ChartPanel />
        {!minimal && (
          <ControlsPanel
            controller={controller}
            index={index}
            runId={runId}
            onPickRun={(id) => index !== null && playRecording(index, id)}
            onPickSource={pickSource}
            drawerOpen={drawerOpen}
            onToggleDrawer={() => {
              setDrawerOpen((open) => !open)
            }}
            onReplayRecording={() => {
              setRunId(null) // not one of the listed recordings
              void controller.replayRecording()
            }}
          />
        )}
        {!minimal && drawerOpen && (
          <Drawer controller={controller} runId={runId} theme={params.theme} />
        )}
      </div>
      <ConnectDialog
        open={connecting}
        pageProtocol={window.location.protocol}
        pageOrigin={window.location.origin}
        onCancel={() => {
          setConnecting(false)
        }}
        onConnect={(socketUrl) => {
          setConnecting(false)
          void controller.openLive(socketUrl, params.wire)
        }}
      />
    </main>
  )
}
