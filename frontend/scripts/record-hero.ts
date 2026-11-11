// Records the hero media from a running copy of the page: three stills, an MP4 and a GIF.
//
//   node scripts/record-hero.ts [page URL] [output directory]
//   make media URL=https://<user>.github.io/qaoa-maxcut-live/
//
// It needs Google Chrome and ffmpeg on this machine. Record from the deployed URL so the
// media shows what visitors see; the default is a local `npm run preview`.
//
// The page is opened with ?chrome=min&autoplay=0, stepped to frame 0 so the clip opens on
// the tangle, and then played with the space bar, exactly as a visitor would.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright-core'

const WIDTH = 1600
const HEIGHT = 900
const CLIP_SECONDS = 20
const LEAD_IN_SECONDS = 1 // of the tangle, before the run starts
const GIF_LIMIT_BYTES = 8 * 1024 * 1024
const GIF_SIZES = [
  { width: 800, fps: 12 },
  { width: 720, fps: 10 },
  { width: 640, fps: 10 },
]

const base = process.argv[2] ?? 'http://localhost:4173/'
const out = resolve(process.argv[3] ?? '../media')
const viewport = { width: WIDTH, height: HEIGHT }

function pageUrl(): string {
  const url = new URL(base)
  url.searchParams.set('chrome', 'min')
  url.searchParams.set('autoplay', '0')
  url.searchParams.set('speed', '12')
  url.searchParams.set('grain', '0') // grain cannot be compressed: see parseParams
  return url.href
}

const megabytes = (path: string) => `${(statSync(path).size / 1024 / 1024).toFixed(1)} MB`

/** Load the page, show frame 0 and let the layout settle into its starting ball. */
async function showTangle(page: Page): Promise<void> {
  await page.goto(pageUrl(), { waitUntil: 'networkidle' })
  await page.locator('.run-line', { hasText: 'Ready' }).waitFor({ timeout: 30_000 })
  await page.keyboard.press('ArrowRight')
  await page.locator('.run-line', { hasText: 'nodes' }).waitFor()
  await page.waitForTimeout(3500)
}

async function ratio(page: Page): Promise<number> {
  return Number(await page.locator('.headline output').textContent())
}

async function stills(browser: Browser): Promise<void> {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
  const page = await context.newPage()
  await showTangle(page)
  await page.screenshot({ path: join(out, 'still-1-tangle.png') })

  await page.keyboard.press('Space')
  while ((await ratio(page)) < 0.9) await page.waitForTimeout(50)
  await page.waitForTimeout(1200) // the layout trails the numbers by about a second
  await page.screenshot({ path: join(out, 'still-2-split.png') })

  await page.getByText('Best cut sampled').waitFor({ timeout: 60_000 })
  await page.waitForTimeout(5000) // the lobes settle and the plane fades in
  await page.screenshot({ path: join(out, 'still-3-cut.png') })
  await context.close()
}

/**
 * Capture the clip as numbered JPEG frames through Chrome's screencast, and return an
 * ffmpeg concat list that gives each frame the time it was actually on screen.
 */
async function video(browser: Browser, directory: string): Promise<string> {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
  const page = await context.newPage()
  await showTangle(page)

  const session = await context.newCDPSession(page)
  const frames: { name: string; at: number }[] = []
  let recording = true
  session.on('Page.screencastFrame', (frame) => {
    if (!recording) return
    const name = `frame-${String(frames.length).padStart(5, '0')}.jpg`
    writeFileSync(join(directory, name), Buffer.from(frame.data, 'base64'))
    frames.push({ name, at: frame.metadata.timestamp ?? 0 })
    // a frame can still be on its way when the page closes; nothing is lost by missing its ack
    session.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => undefined)
  })
  await session.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 })
  await page.waitForTimeout(LEAD_IN_SECONDS * 1000)
  await page.keyboard.press('Space')
  await page.waitForTimeout((CLIP_SECONDS - LEAD_IN_SECONDS) * 1000 + 300)
  recording = false
  await session.send('Page.stopScreencast')
  await context.close()
  if (frames.length < 2) throw new Error('Chrome sent no screencast frames')

  const lines = ['ffconcat version 1.0']
  frames.forEach((frame, i) => {
    const next = frames[i + 1]
    lines.push(`file '${frame.name}'`)
    lines.push(`duration ${(next === undefined ? 1 / 30 : next.at - frame.at).toFixed(4)}`)
  })
  const list = join(directory, 'frames.ffconcat')
  writeFileSync(list, lines.join('\n') + '\n')
  const seconds = frames[frames.length - 1].at - frames[0].at
  console.log(`captured  ${frames.length} frames in ${seconds.toFixed(1)} s`)
  return list
}

function ffmpeg(args: string[]): void {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' })
}

function encode(frameList: string): void {
  const clip = ['-f', 'concat', '-i', frameList, '-t', String(CLIP_SECONDS)]
  const mp4 = join(out, 'hero.mp4')
  ffmpeg([
    ...clip,
    '-an',
    ...['-vf', 'fps=30', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20'],
    ...['-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
    mp4,
  ])
  console.log(`hero.mp4  ${megabytes(mp4)}`)

  const gif = join(out, 'hero.gif')
  for (const { width, fps } of GIF_SIZES) {
    // one palette for the whole clip, built from what changes between frames
    const filter =
      `fps=${fps},scale=${width}:-1:flags=lanczos,split[a][b];` +
      `[a]palettegen=max_colors=96:stats_mode=diff[p];` +
      `[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`
    ffmpeg([...clip, '-vf', filter, gif])
    console.log(`hero.gif  ${megabytes(gif)} at ${width} px, ${fps} fps`)
    if (statSync(gif).size <= GIF_LIMIT_BYTES) return
  }
  throw new Error('hero.gif is over 8 MB at every size tried')
}

mkdirSync(out, { recursive: true })
const scratch = mkdtempSync(join(tmpdir(), 'qaoa-hero-'))
// the installed Chrome, with its GPU: the page is WebGL
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu'] })
try {
  console.log(`recording ${pageUrl()}`)
  await stills(browser)
  console.log('stills    still-1-tangle.png, still-2-split.png, still-3-cut.png')
  encode(await video(browser, scratch))
  console.log(`written to ${out}`)
} finally {
  await browser.close()
  rmSync(scratch, { recursive: true, force: true })
}
