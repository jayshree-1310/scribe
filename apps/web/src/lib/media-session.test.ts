import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { silentWav, startListenSession } from './media-session'

type Handler = (() => void) | null

function fakeSession() {
  const handlers = new Map<string, Handler>()
  const session = {
    metadata: null as unknown,
    playbackState: 'none',
    setActionHandler: vi.fn((action: string, handler: Handler) => {
      handlers.set(action, handler)
    }),
  }
  vi.stubGlobal(
    'MediaMetadata',
    class {
      init: unknown
      constructor(init: unknown) {
        this.init = init
      }
    },
  )
  Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true })
  return { session, handlers }
}

const details = { title: 'Chapter 1: Dawn', artist: 'Ann', album: 'The Lamplighter' }
const handlers = () => ({
  play: vi.fn(),
  pause: vi.fn(),
  previous: vi.fn(),
  next: vi.fn(),
  stop: vi.fn(),
})

let played: number
beforeEach(() => {
  played = 0
  vi.stubGlobal(
    'Audio',
    class {
      loop = false
      play() {
        played += 1
        return Promise.resolve()
      }
      pause() {}
    },
  )
  URL.createObjectURL = vi.fn(() => 'blob:silent')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'mediaSession')
})

describe('silentWav', () => {
  it('is a one second WAV of silence', async () => {
    const bytes = new Uint8Array(await silentWav().arrayBuffer())
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('RIFF')
    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe('WAVE')
    expect(bytes.length).toBe(44 + 8000)
    expect(new Set(bytes.slice(44))).toEqual(new Set([128]))
  })
})

describe('startListenSession', () => {
  it('does nothing where there is no media session', () => {
    expect(startListenSession(details, handlers())).toBeNull()
  })

  it('plays the silent track, names it and routes the buttons', () => {
    const { session, handlers: registered } = fakeSession()
    const given = handlers()

    const listen = startListenSession(details, given)

    expect(played).toBe(1)
    expect((session.metadata as { init: { title: string } }).init.title).toBe('Chapter 1: Dawn')
    registered.get('pause')?.()
    registered.get('nexttrack')?.()
    registered.get('previoustrack')?.()
    registered.get('play')?.()
    registered.get('stop')?.()
    expect(given.pause).toHaveBeenCalledOnce()
    expect(given.next).toHaveBeenCalledOnce()
    expect(given.previous).toHaveBeenCalledOnce()
    expect(given.play).toHaveBeenCalledOnce()
    expect(given.stop).toHaveBeenCalledOnce()

    listen?.setPlayback('playing')
    expect(session.playbackState).toBe('playing')
  })

  it('gives everything back when it ends', () => {
    const { session, handlers: registered } = fakeSession()
    const listen = startListenSession(details, handlers())

    listen?.end()

    expect(registered.get('play')).toBeNull()
    expect(session.metadata).toBeNull()
    expect(session.playbackState).toBe('none')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:silent')
  })

  it('carries on when the browser refuses to play the track', () => {
    fakeSession()
    vi.stubGlobal(
      'Audio',
      class {
        loop = false
        play() {
          return Promise.reject(new Error('NotAllowedError'))
        }
        pause() {}
      },
    )
    expect(startListenSession(details, handlers())).not.toBeNull()
  })
})
