/**
 * Lock-screen and media-key controls for listen mode.
 *
 * Browser speech (`speechSynthesis`) is not a media session: the operating
 * system shows no player for it, and the keyboard's play and pause keys never
 * reach it. A page gets a media session by *playing media*, so while listening
 * a silent looping track plays alongside the voice, and the Media Session API
 * is told what the "track" is and what the buttons do.
 *
 * What this does not do: it does not make speech survive the screen locking.
 * Whether a phone keeps speaking with the screen off is the browser's call;
 * this only gives the reader controls where the platform offers them.
 *
 * Everything here is a no-op where `navigator.mediaSession` or audio playback
 * is missing, and a refused `play()` (no user gesture yet) is swallowed:
 * listening works exactly as before, minus the controls.
 */

export interface MediaSessionDetails {
  title: string
  artist: string
  album: string
  /** Absolute or root-relative image addresses, if the story has a cover. */
  artwork?: string[]
}

export interface MediaSessionHandlers {
  play: () => void
  pause: () => void
  previous: () => void
  next: () => void
  stop: () => void
}

export type MediaSessionPlayback = 'playing' | 'paused'

/** A second of 8-bit mono silence as a WAV file; looped, it is the "track". */
export function silentWav(): Blob {
  const rate = 8000
  const samples = rate
  const buffer = new ArrayBuffer(44 + samples)
  const view = new DataView(buffer)
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(at + i, value.charCodeAt(i))
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, rate, true)
  view.setUint32(28, rate, true)
  view.setUint16(32, 1, true)
  view.setUint16(34, 8, true)
  text(36, 'data')
  view.setUint32(40, samples, true)
  // 8-bit PCM silence is 128, not 0.
  new Uint8Array(buffer, 44).fill(128)
  return new Blob([buffer], { type: 'audio/wav' })
}

const ACTIONS: Array<[MediaSessionAction, keyof MediaSessionHandlers]> = [
  ['play', 'play'],
  ['pause', 'pause'],
  ['previoustrack', 'previous'],
  ['nexttrack', 'next'],
  ['stop', 'stop'],
]

export interface ListenSession {
  setPlayback: (state: MediaSessionPlayback) => void
  setDetails: (details: MediaSessionDetails) => void
  /** Gives the controls back: stops the silent track and removes the handlers. */
  end: () => void
}

/**
 * Takes the media session for listen mode. Call from the listener's own tap
 * or key press where possible: browsers only let a page start media after one.
 * Returns null where the browser has no media session.
 */
export function startListenSession(
  details: MediaSessionDetails,
  handlers: MediaSessionHandlers,
): ListenSession | null {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return null
  const session = navigator.mediaSession

  let url: string | null = null
  let audio: HTMLAudioElement | null = null
  try {
    url = URL.createObjectURL(silentWav())
    audio = new Audio(url)
    audio.loop = true
    void audio.play().catch(() => undefined)
  } catch {
    // No audio: the handlers still work for browsers that show controls anyway.
  }

  const setDetails = (next: MediaSessionDetails) => {
    try {
      session.metadata = new MediaMetadata({
        title: next.title,
        artist: next.artist,
        album: next.album,
        artwork: (next.artwork ?? []).map((src) => ({ src })),
      })
    } catch {
      // Unsupported metadata: the controls still work.
    }
  }
  setDetails(details)

  for (const [action, name] of ACTIONS) {
    try {
      session.setActionHandler(action, () => handlers[name]())
    } catch {
      // This browser does not offer that button.
    }
  }

  return {
    setDetails,
    setPlayback(state) {
      session.playbackState = state
    },
    end() {
      for (const [action] of ACTIONS) {
        try {
          session.setActionHandler(action, null)
        } catch {
          // Nothing to remove.
        }
      }
      session.metadata = null
      session.playbackState = 'none'
      audio?.pause()
      if (url) URL.revokeObjectURL(url)
      audio = null
      url = null
    },
  }
}
