/**
 * Listen mode: reading a chapter aloud with the browser's own speech
 * (`speechSynthesis`), one block of the chapter at a time.
 *
 * Nothing here is sent anywhere and nothing costs anything; the voices are
 * whatever the reader's browser and operating system ship.
 *
 * Two browser behaviours shape this module, and both are worth not
 * rediscovering:
 *
 * - **Long utterances get cut off.** Chrome stops speaking a single utterance
 *   after roughly fifteen seconds with some voices, silently and without an
 *   `end` event. So a paragraph is spoken as a run of sentence-sized chunks
 *   (`speechChunks`), each its own utterance.
 * - **`pause()` and `resume()` are unreliable.** On Chrome for Linux and
 *   Android, and with network voices, `pause()` is ignored or `resume()` never
 *   resumes. So pausing *cancels* and remembers the chunk; resuming speaks that
 *   chunk again from its start. At worst a reader hears one sentence twice.
 */

/** Speeds offered in the player, as multiples of the voice's normal rate. */
export const LISTEN_RATES = [0.75, 1, 1.25, 1.5, 1.75, 2] as const

/**
 * The longest chunk spoken as one utterance. Comfortably inside the point at
 * which Chrome cuts a network voice off, even at 0.75×.
 */
export const MAX_CHUNK_LENGTH = 180

/** What the reader can be read: the chapter title and the prose blocks. */
const BLOCK_SELECTOR = [
  '.reader__title',
  '.reader__prose p',
  '.reader__prose h2',
  '.reader__prose h3',
  '.reader__prose blockquote',
  '.reader__prose li',
].join(', ')

/**
 * The elements to read, in reading order. An attachment's caption is part of
 * the media, not the prose, so anything inside a `figure` is left out, as is
 * a block with no words in it.
 */
export function narrationBlocks(root: ParentNode | null): HTMLElement[] {
  if (!root) return []
  return Array.from(root.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)).filter(
    (element) =>
      element.closest('figure') === null &&
      (element.textContent ?? '').trim().length > 0,
  )
}

/**
 * The first block whose text is on screen, so pressing play starts where the
 * reader is looking rather than at the top of a chapter they are halfway
 * through. `top` is how much of the window the reader's top bar covers.
 */
export function firstVisibleBlock(
  blocks: readonly HTMLElement[],
  top = 0,
  bottom = typeof window === 'undefined' ? 0 : window.innerHeight,
): number {
  const index = blocks.findIndex((block) => {
    const rect = block.getBoundingClientRect()
    return rect.bottom > top && rect.top < bottom
  })
  return Math.max(0, index)
}

/**
 * Splits a block's text into chunks short enough to speak as one utterance:
 * whole sentences where possible, several short ones together, and a sentence
 * longer than `max` broken at a comma or semicolon, else at a space.
 */
export function speechChunks(text: string, max = MAX_CHUNK_LENGTH): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized.length === 0) return []

  // A sentence ends at . ! ? or … and any closing quotes or brackets after it.
  const sentences =
    normalized.match(/[^.!?…]+(?:[.!?…]+["'”’)\]]*|$)\s*/g) ?? [normalized]

  const pieces: string[] = []
  for (const raw of sentences) {
    let sentence = raw.trim()
    while (sentence.length > max) {
      const window = sentence.slice(0, max)
      const pause = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '))
      const space = window.lastIndexOf(' ')
      const cut = pause > max / 3 ? pause + 1 : space > 0 ? space : max
      pieces.push(sentence.slice(0, cut).trim())
      sentence = sentence.slice(cut).trim()
    }
    if (sentence.length > 0) pieces.push(sentence)
  }

  const chunks: string[] = []
  for (const piece of pieces) {
    const last = chunks.length - 1
    if (last >= 0 && chunks[last].length + 1 + piece.length <= max) {
      chunks[last] = `${chunks[last]} ${piece}`
    } else {
      chunks.push(piece)
    }
  }
  return chunks
}

/**
 * A block's text as the narrator speaks it -- whitespace collapsed, trimmed --
 * with where each of its characters sits in the original, so a position in
 * what was spoken can be found in what is on the page.
 */
export function normalizeWithMap(text: string): { text: string; map: number[] } {
  let out = ''
  const map: number[] = []
  let space = false
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!
    if (/\s/.test(char)) {
      space = out.length > 0
      continue
    }
    if (space) {
      out += ' '
      // A collapsed gap points at the first character after it; it is never a word's start.
      map.push(at)
      space = false
    }
    out += char
    map.push(at)
  }
  return { text: out, map }
}

/** A word being spoken, as offsets into its block's text on the page. */
export interface SpokenWord {
  block: number
  start: number
  end: number
}

export type NarrationStatus = 'idle' | 'playing' | 'paused' | 'finished' | 'error'

/**
 * Why narration stopped with an error, so the player can say something
 * useful:
 *
 * - `silent`: speech never started (`START_TIMEOUT_MS`). The browser accepted
 *   the text and then did nothing -- what Chrome on Linux does when
 *   speech-dispatcher is missing or broken, and what any browser does with
 *   no voice installed. No event reports it; only the missing `start` does.
 * - `blocked`: the browser refused to speak without a tap or click first.
 * - `failed`: the browser reported any other speech error.
 *
 * Sound that is muted, or sent to no device, cannot be told apart from
 * speech that worked: the browser reports success either way.
 */
export type NarrationProblem = 'silent' | 'blocked' | 'failed'

export interface NarrationState {
  status: NarrationStatus
  /** The block being read, or last read. */
  index: number
  /** How many blocks there are to read. */
  total: number
  /** Set when `status` is `error`. */
  problem?: NarrationProblem
}

/**
 * How long an utterance may take to start before the narrator decides speech
 * is not going to happen. Network voices take a second or two to begin;
 * twice that is well past a slow start and short enough that the reader is
 * not left watching a player that says "Reading" over silence.
 */
export const START_TIMEOUT_MS = 6000

/** The parts of `speechSynthesis` the narrator uses, so tests can fake them. */
export interface SpeechEngine {
  speak: (utterance: SpeechSynthesisUtterance) => void
  cancel: () => void
}

export interface NarratorOptions {
  engine: SpeechEngine
  makeUtterance: (text: string) => SpeechSynthesisUtterance
  /** The language to ask for when no voice is chosen. */
  lang?: string
  onChange: (state: NarrationState) => void
  /**
   * The word being spoken, or null when none is known (between chunks,
   * paused, stopped, or a voice that sends no usable word boundaries).
   * Voices vary: many send no `boundary` events, and some send wrong ones, so
   * a word is reported only when the event checks out (`trustedWord`).
   */
  onWord?: (word: SpokenWord | null) => void
}

export const IDLE_NARRATION: NarrationState = { status: 'idle', index: 0, total: 0 }

/**
 * Reads a list of blocks aloud, chunk by chunk, and reports where it is.
 *
 * A plain class rather than a hook so its sequencing can be tested without a
 * browser. Every utterance carries the generation it was spoken in; anything
 * that interrupts speech starts a new generation, so the `end` or `error` an
 * interrupted utterance fires late is recognised and ignored.
 */
export class Narrator {
  private blocks: string[][] = []
  /** Per block: the spoken text, the page offset of each of its characters, and where each chunk starts in it. */
  private layout: Array<{ text: string; map: number[]; starts: number[] }> = []
  private index = 0
  private chunk = 0
  private status: NarrationStatus = 'idle'
  private problem: NarrationProblem | undefined
  private watchdog: ReturnType<typeof setTimeout> | undefined
  private generation = 0
  private rate = 1
  private voice: SpeechSynthesisVoice | null = null
  /**
   * The utterance being spoken. Held so it is not garbage-collected mid-way:
   * Chrome drops the `end` event of an utterance nothing references.
   */
  private current: SpeechSynthesisUtterance | null = null
  private readonly options: NarratorOptions
  private wordListener: ((word: SpokenWord | null) => void) | undefined

  constructor(options: NarratorOptions) {
    this.options = options
    this.wordListener = options.onWord
  }

  /** Replaces what is to be read, and stops reading whatever was. */
  load(texts: readonly string[]): void {
    this.interrupt()
    this.blocks = texts.map((text) => speechChunks(text))
    this.layout = texts.map((text, index) => {
      const { text: spoken, map } = normalizeWithMap(text)
      let from = 0
      const starts = (this.blocks[index] ?? []).map((chunk) => {
        const at = spoken.indexOf(chunk, from)
        if (at >= 0) from = at + chunk.length
        return at
      })
      return { text: spoken, map, starts }
    })
    this.index = 0
    this.chunk = 0
    this.status = 'idle'
    this.emit()
  }

  /** Starts reading at a block (default: from the start of the current one). */
  play(from = this.index): void {
    if (this.blocks.length === 0) return
    this.interrupt()
    this.index = clamp(from, 0, this.blocks.length - 1)
    this.chunk = 0
    this.status = 'playing'
    this.problem = undefined
    this.emit()
    this.speakCurrent()
  }

  pause(): void {
    if (this.status !== 'playing') return
    this.interrupt()
    this.status = 'paused'
    this.emit()
  }

  /** Carries on from the start of the chunk that was interrupted. */
  resume(): void {
    if (this.status !== 'paused') return
    this.status = 'playing'
    this.emit()
    this.speakCurrent()
  }

  stop(): void {
    this.interrupt()
    if (this.status === 'idle' && this.index === 0) return
    this.status = 'idle'
    this.index = 0
    this.chunk = 0
    this.emit()
  }

  /**
   * Moves a block forwards or back. Playing carries on playing from there;
   * paused stays paused there.
   */
  skip(delta: number): void {
    if (this.blocks.length === 0) return
    const target = clamp(this.index + delta, 0, this.blocks.length - 1)
    if (this.status === 'playing') {
      this.play(target)
      return
    }
    this.interrupt()
    this.index = target
    this.chunk = 0
    if (this.status !== 'paused') this.status = 'paused'
    this.emit()
  }

  /** Takes effect at once: the current chunk is spoken again at the new rate. */
  setRate(rate: number): void {
    if (rate === this.rate) return
    this.rate = rate
    this.restartChunk()
  }

  setVoice(voice: SpeechSynthesisVoice | null): void {
    if (voice === this.voice) return
    this.voice = voice
    this.restartChunk()
  }

  /** Where to report the word being spoken; replaces `options.onWord`. */
  setWordListener(listener: ((word: SpokenWord | null) => void) | undefined): void {
    this.wordListener = listener
  }

  getState(): NarrationState {
    const state: NarrationState = {
      status: this.status,
      index: this.index,
      total: this.blocks.length,
    }
    if (this.status === 'error' && this.problem) state.problem = this.problem
    return state
  }

  private restartChunk(): void {
    if (this.status !== 'playing') return
    this.interrupt()
    this.speakCurrent()
  }

  private speakCurrent(): void {
    const text = this.blocks[this.index]?.[this.chunk]
    if (text === undefined) {
      this.advance()
      return
    }

    const generation = ++this.generation
    const utterance = this.options.makeUtterance(text)
    utterance.rate = this.rate
    if (this.voice) {
      utterance.voice = this.voice
      utterance.lang = this.voice.lang
    } else if (this.options.lang) {
      utterance.lang = this.options.lang
    }

    utterance.onstart = () => {
      if (generation !== this.generation) return
      this.clearWatchdog()
    }
    utterance.onend = () => {
      if (generation !== this.generation) return
      this.clearWatchdog()
      this.current = null
      this.advance()
    }
    let lastBoundary = -1
    const chunkIndex = this.chunk
    const blockIndex = this.index
    utterance.onboundary = (event) => {
      if (generation !== this.generation || !this.wordListener) return
      const { charIndex, charLength, name } = event as SpeechSynthesisEvent
      // Sentence boundaries, and events from voices that count wrongly, say nothing about words.
      if (name !== undefined && name !== 'word') return
      if (typeof charIndex !== 'number' || charIndex <= lastBoundary) return
      lastBoundary = charIndex
      const word = this.trustedWord(blockIndex, chunkIndex, charIndex, charLength)
      // An event that cannot be right leaves the last good mark alone rather than flickering.
      if (word) this.wordListener(word)
    }
    utterance.onerror = (event) => {
      if (generation !== this.generation) return
      const error = (event as SpeechSynthesisErrorEvent).error
      this.current = null
      if (error === 'interrupted' || error === 'canceled') {
        // What `cancel()` reports. Only reached if something else cancelled
        // speech -- another tab, the operating system -- so stop cleanly.
        this.clearWatchdog()
        this.status = 'paused'
        this.emit()
        return
      }
      this.fail(error === 'not-allowed' ? 'blocked' : 'failed')
    }

    // Armed before `speak`, which may fire `start` synchronously.
    this.clearWatchdog()
    this.watchdog = setTimeout(() => {
      if (generation === this.generation) this.fail('silent')
    }, START_TIMEOUT_MS)

    this.current = utterance
    this.options.engine.speak(utterance)
  }

  /**
   * The word an event points at, or null when it cannot be right: outside the
   * chunk, or not at the start of a word (a voice counting in other units).
   */
  private trustedWord(
    block: number,
    chunk: number,
    charIndex: number,
    charLength: number | undefined,
  ): SpokenWord | null {
    const layout = this.layout[block]
    const text = this.blocks[block]?.[chunk]
    const chunkStart = layout?.starts[chunk]
    if (!layout || text === undefined || chunkStart === undefined || chunkStart < 0) return null
    if (charIndex < 0 || charIndex >= text.length) return null
    if (charIndex > 0 && /[\p{L}\p{N}]/u.test(text[charIndex - 1]!)) return null
    if (/\s/.test(text[charIndex]!)) return null

    const length =
      charLength && charLength > 0
        ? charLength
        : (/^[^\s]+/.exec(text.slice(charIndex))?.[0].length ?? 1)
    const first = layout.map[chunkStart + charIndex]
    const last = layout.map[chunkStart + Math.min(text.length, charIndex + length) - 1]
    if (first === undefined || last === undefined) return null
    // Trailing punctuation is not part of the word being marked.
    const spoken = text.slice(charIndex, charIndex + length)
    const trimmed = spoken.replace(/[^\p{L}\p{N}]+$/u, '')
    const end = trimmed.length > 0 ? layout.map[chunkStart + charIndex + trimmed.length - 1]! : last
    return { block, start: first, end: end + 1 }
  }

  /** Gives up: silences the engine and reports why. */
  private fail(problem: NarrationProblem): void {
    this.interrupt()
    this.status = 'error'
    this.problem = problem
    this.emit()
  }

  private clearWatchdog(): void {
    clearTimeout(this.watchdog)
    this.watchdog = undefined
  }

  /** On to the next chunk, the next block, or the end. */
  private advance(): void {
    if (this.status !== 'playing') return

    if (this.chunk + 1 < (this.blocks[this.index]?.length ?? 0)) {
      this.chunk += 1
      this.speakCurrent()
      return
    }

    if (this.index + 1 < this.blocks.length) {
      this.index += 1
      this.chunk = 0
      this.emit()
      this.speakCurrent()
      return
    }

    this.status = 'finished'
    this.wordListener?.(null)
    this.emit()
  }

  /** Silences whatever is being spoken, without reporting a change. */
  private interrupt(): void {
    this.generation += 1
    this.wordListener?.(null)
    this.clearWatchdog()
    if (this.current !== null) {
      this.current = null
      this.options.engine.cancel()
    }
  }

  private emit(): void {
    this.options.onChange(this.getState())
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
