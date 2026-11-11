// public/runs/index.json: the recorded runs the page offers, and which one plays on load.

export interface ShowcaseRun {
  id: string
  /** File name inside `runs/`. */
  file: string
  title: string
  caption: string
}

export interface RunIndex {
  default: string
  runs: ShowcaseRun[]
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

function isShowcaseRun(value: unknown): value is ShowcaseRun {
  if (typeof value !== 'object' || value === null) return false
  const run = value as Record<string, unknown>
  return isText(run.id) && isText(run.file) && isText(run.title) && typeof run.caption === 'string'
}

export function runsBase(): string {
  return `${import.meta.env.BASE_URL}runs/`
}

export function runUrl(run: ShowcaseRun): string {
  return runsBase() + run.file
}

export async function loadRunIndex(fetchFn: typeof fetch = fetch): Promise<RunIndex> {
  const response = await fetchFn(`${runsBase()}index.json`)
  if (!response.ok) throw new Error(`The list of recordings answered ${String(response.status)}.`)
  const doc = (await response.json()) as { default?: unknown; runs?: unknown } | null
  const runs = Array.isArray(doc?.runs) ? doc.runs.filter(isShowcaseRun) : []
  if (runs.length === 0) throw new Error('The list of recordings is empty.')
  const preferred = runs.find((run) => run.id === doc?.default)
  return { default: (preferred ?? runs[0]).id, runs }
}
