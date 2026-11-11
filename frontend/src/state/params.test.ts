import { describe, expect, it } from 'vitest'
import { checkSocketUrl, DEFAULT_SOCKET_URL, parseParams } from './params'

describe('parseParams', () => {
  it('has defaults: the default run, playing, full chrome', () => {
    expect(parseParams('')).toEqual({
      run: null,
      autoplay: true,
      speed: null,
      chrome: 'full',
      grain: true,
    })
  })

  it('reads run, autoplay, speed and chrome', () => {
    expect(parseParams('?run=regular3-14-p3-s2&autoplay=0&speed=30&chrome=min')).toEqual({
      run: 'regular3-14-p3-s2',
      autoplay: false,
      speed: 30,
      chrome: 'min',
      grain: true,
    })
  })

  it('treats autoplay as on unless it is switched off', () => {
    expect(parseParams('?autoplay=false').autoplay).toBe(false)
    expect(parseParams('?autoplay=1').autoplay).toBe(true)
    expect(parseParams('?autoplay').autoplay).toBe(true)
  })

  it('clamps speed to 1 to 60 and ignores nonsense', () => {
    expect(parseParams('?speed=500').speed).toBe(60)
    expect(parseParams('?speed=0').speed).toBe(1)
    expect(parseParams('?speed=fast').speed).toBeNull()
    expect(parseParams('?speed=').speed).toBeNull()
  })

  it('can switch the film grain off, for recording the page as video', () => {
    expect(parseParams('?grain=0').grain).toBe(false)
    expect(parseParams('?grain=1').grain).toBe(true)
  })

  it('ignores an unknown chrome value and an empty run', () => {
    expect(parseParams('?chrome=none&run=').chrome).toBe('full')
    expect(parseParams('?chrome=none&run=').run).toBeNull()
  })
})

describe('checkSocketUrl', () => {
  it('accepts the default from any page', () => {
    expect(DEFAULT_SOCKET_URL).toBe('ws://localhost:8000/ws')
    expect(checkSocketUrl(DEFAULT_SOCKET_URL, 'https:')).toBeNull()
    expect(checkSocketUrl(DEFAULT_SOCKET_URL, 'http:')).toBeNull()
  })

  it('accepts wss to any host, and ws to any host from an http page', () => {
    expect(checkSocketUrl('wss://qaoa.example.org/ws', 'https:')).toBeNull()
    expect(checkSocketUrl('ws://192.168.1.20:8000/ws', 'http:')).toBeNull()
    expect(checkSocketUrl('ws://127.0.0.1:8000/ws', 'https:')).toBeNull()
  })

  it('explains that an https page cannot use ws beyond localhost', () => {
    expect(checkSocketUrl('ws://192.168.1.20:8000/ws', 'https:')).toMatch(/wss:\/\//)
  })

  it('rejects anything that is not a socket address', () => {
    expect(checkSocketUrl('http://localhost:8000/ws', 'http:')).toMatch(/ws:\/\/ or wss:\/\//)
    expect(checkSocketUrl('localhost:8000', 'http:')).toMatch(/ws:\/\/ or wss:\/\//)
    expect(checkSocketUrl('', 'http:')).toMatch(/ws:\/\/ or wss:\/\//)
  })
})
