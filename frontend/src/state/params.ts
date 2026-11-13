// What the page takes from its URL, and the rules for a live socket address.
import { clampSpeed } from './store'

export interface PageParams {
  /** The showcase run to play; null means the default in index.json. */
  run: string | null
  /** Open on this step and hold there, instead of playing from the start. */
  step: number | null
  autoplay: boolean
  speed: number | null
  /** `min` hides the controls, for embedding the page in an iframe. */
  chrome: 'full' | 'min'
  /**
   * The film grain over the scene. Grain changes every pixel on every frame, which video
   * and GIF encoders cannot compress, so recordings are made with `grain=0`.
   */
  grain: boolean
  theme: 'dark' | 'light'
  /** How a live backend should encode its messages. */
  wire: 'json' | 'msgpack'
}

/**
 * `?run=<id>&step=97&autoplay=0&speed=30&chrome=min&grain=0&theme=light&wire=msgpack`.
 * Everything is optional, and anything that
 * does not parse falls back to its default instead of breaking an embed.
 */
export function parseParams(search: string): PageParams {
  const query = new URLSearchParams(search)
  const speed = Number(query.get('speed') || NaN)
  const step = Math.floor(Number(query.get('step') || NaN))
  const autoplay = query.get('autoplay')
  return {
    run: query.get('run') || null,
    step: Number.isFinite(step) && step >= 0 ? step : null,
    autoplay: autoplay !== '0' && autoplay !== 'false',
    speed: Number.isFinite(speed) ? clampSpeed(speed) : null,
    chrome: query.get('chrome') === 'min' ? 'min' : 'full',
    grain: query.get('grain') !== '0',
    theme: query.get('theme') === 'light' ? 'light' : 'dark',
    wire: query.get('wire') === 'msgpack' ? 'msgpack' : 'json',
  }
}

/**
 * A link to one step of one run on this page. It keeps the theme and drops everything
 * else, such as speed, which is the viewer's business and not part of what is linked.
 */
export function buildLink(
  pageUrl: string,
  target: { run: string | null; step: number; theme: PageParams['theme'] },
): string {
  const url = new URL(pageUrl)
  url.search = ''
  url.hash = ''
  if (target.run !== null) url.searchParams.set('run', target.run)
  url.searchParams.set('step', String(target.step))
  if (target.theme === 'light') url.searchParams.set('theme', 'light')
  return url.href
}

export const DEFAULT_SOCKET_URL = 'ws://localhost:8000/ws'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function parseUrl(text: string): URL | null {
  try {
    return new URL(text)
  } catch {
    return null
  }
}

/**
 * Why this address cannot be used from this page, or null if it can. Browsers let an
 * HTTPS page open an insecure `ws://` socket to localhost only; any other host needs
 * `wss://`.
 */
export function checkSocketUrl(address: string, pageProtocol: string): string | null {
  const url = parseUrl(address)
  if (url === null || (url.protocol !== 'ws:' && url.protocol !== 'wss:')) {
    return 'Enter a socket address that starts with ws:// or wss://.'
  }
  if (pageProtocol === 'https:' && url.protocol === 'ws:' && !LOCAL_HOSTS.has(url.hostname)) {
    return 'This page is served over HTTPS, so it can use ws:// only with localhost. Use wss:// for this host.'
  }
  return null
}

/** True when the page itself is served from this machine, as in development. */
export function isLocalPage(pageOrigin: string): boolean {
  const hostname = parseUrl(pageOrigin)?.hostname
  return hostname === undefined || hostname === '' || LOCAL_HOSTS.has(hostname)
}
