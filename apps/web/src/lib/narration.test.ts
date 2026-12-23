import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_CHUNK_LENGTH,
  START_TIMEOUT_MS,
  Narrator,
  narrationBlocks,
  speechChunks,
  normalizeWithMap,
  type NarrationState,
  type SpokenWord,
} from './narration'

/** An utterance as the narrator uses one: text, settings, and two handlers. */
class FakeUtterance {
  text: string
  rate = 1
  lang = ''
  voice: SpeechSynthesisVoice | null = null
  onstart: (() => void) | null = null
  onend: (() => void) | null = null
  onerror: ((event: { error: string }) => void) | null = null
  onboundary: ((event: { charIndex: number; charLength?: number; name?: string }) => void) | null =
    null
  constructor(text: string) {
    this.text = text
  }
}

/**
 * A speech engine that speaks nothing and remembers everything. `finish()`
 * ends the utterance being spoken, as the browser would; `cancel()` fires the
 * error a real cancel does, so the narrator's guard against it is exercised.
 * With `starts: false` it accepts utterances and never begins one, which is
 * how a browser with no working voice behaves.
 */
function fakeEngine({ starts = true } = {}) {
  const spoken: FakeUtterance[] = []
  let speaking: FakeUtterance | null = null
  let cancels = 0
  return {
    spoken,
    get cancels() {
      return cancels
    },
    speak(utterance: SpeechSynthesisUtterance) {
      const fake = utterance as unknown as FakeUtterance
      spoken.push(fake)
      speaking = fake
      if (starts) fake.onstart?.()
    },
    cancel() {
      cancels += 1
      const was = speaking
      speaking = null
      was?.onerror?.({ error: 'interrupted' })
    },
    finish() {
      const was = speaking
      speaking = null
      was?.onend?.()
    },
  }
}

function setup(texts: string[], engineOptions?: { starts?: boolean }) {
  const engine = fakeEngine(engineOptions)
  const states: NarrationState[] = []
  const words: Array<SpokenWord | null> = []
  const narrator = new Narrator({
    engine,
    makeUtterance: (text) => new FakeUtterance(text) as unknown as SpeechSynthesisUtterance,
    lang: 'en',
    onChange: (state) => states.push(state),
    onWord: (word) => words.push(word),
  })
  narrator.load(texts)
  return { engine, narrator, states, words, last: () => states[states.length - 1] }
}

describe('speechChunks', () => {
  it('keeps short sentences together, up to the limit', () => {
    expect(speechChunks('One. Two!  Three?')).toEqual(['One. Two! Three?'])
  })

  it('starts a new chunk at a sentence boundary when one would overflow', () => {
    const sentence = `${'word '.repeat(20).trim()}.`
    const chunks = speechChunks(`${sentence} ${sentence} ${sentence}`, 120)
    expect(chunks).toEqual([sentence, sentence, sentence])
  })

  it('breaks an over-long sentence at a comma, else at a space', () => {
    const long = `${'a '.repeat(60)}then, ${'b '.repeat(80)}end.`
    const chunks = speechChunks(long)
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(MAX_CHUNK_LENGTH)
    expect(chunks.join(' ').replace(/\s+/g, ' ')).toBe(long.replace(/\s+/g, ' ').trim())
  })

  it('keeps closing quotes with their sentence', () => {
    expect(speechChunks('“Go.” She went.', 6)).toEqual(['“Go.”', 'She', 'went.'])
  })

  it('has nothing to say about whitespace', () => {
    expect(speechChunks('  \n ')).toEqual([])
  })
})

describe('narrationBlocks', () => {
  it('reads the title and prose blocks in order, and not media captions', () => {
    document.body.innerHTML = `
      <article>
        <p class="reader__eyebrow">Chapter 1</p>
        <h1 class="reader__title">The Title</h1>
        <div class="reader__prose">
          <p>First.</p>
          <figure><p>A caption</p></figure>
          <h2>Part two</h2>
          <ul><li>Item</li></ul>
          <p>   </p>
          <blockquote>Said.</blockquote>
        </div>
      </article>`
    const texts = narrationBlocks(document.body).map((block) => block.textContent)
    expect(texts).toEqual(['The Title', 'First.', 'Part two', 'Item', 'Said.'])
  })
})

describe('Narrator', () => {
  it('reads every chunk of every block, then finishes', () => {
    const long = `${'word '.repeat(30).trim()}. ${'more '.repeat(30).trim()}.`
    const { engine, narrator, last } = setup(['Title', long])
    narrator.play(0)
    expect(last()).toEqual({ status: 'playing', index: 0, total: 2 })

    engine.finish()
    expect(last().index).toBe(1)
    expect(engine.spoken.map((u) => u.text)).toEqual(['Title', speechChunks(long)[0]])

    engine.finish()
    expect(engine.spoken).toHaveLength(3)
    engine.finish()
    expect(last()).toEqual({ status: 'finished', index: 1, total: 2 })
  })

  it('pauses by cancelling, and resumes the interrupted chunk', () => {
    const { engine, narrator, last } = setup(['One.', 'Two.'])
    narrator.play(1)
    narrator.pause()
    expect(last().status).toBe('paused')
    // The late error from the cancel is not mistaken for anything.
    expect(engine.cancels).toBe(1)

    narrator.resume()
    expect(last()).toEqual({ status: 'playing', index: 1, total: 2 })
    expect(engine.spoken.map((u) => u.text)).toEqual(['Two.', 'Two.'])
  })

  it('ignores the end of an utterance it has moved on from', () => {
    const { engine, narrator, last } = setup(['One.', 'Two.', 'Three.'])
    narrator.play(0)
    const first = engine.spoken[0]
    narrator.skip(1)
    // A browser that reports the old utterance ending after all.
    first.onend?.()
    expect(last()).toEqual({ status: 'playing', index: 1, total: 3 })
    expect(engine.spoken.map((u) => u.text)).toEqual(['One.', 'Two.'])
  })

  it('skips while paused without speaking', () => {
    const { engine, narrator, last } = setup(['One.', 'Two.', 'Three.'])
    narrator.play(0)
    narrator.pause()
    narrator.skip(5)
    expect(last()).toEqual({ status: 'paused', index: 2, total: 3 })
    expect(engine.spoken).toHaveLength(1)
  })

  it('applies a new rate to the chunk being read at once', () => {
    const { engine, narrator } = setup(['One.'])
    narrator.play(0)
    narrator.setRate(1.5)
    expect(engine.spoken.map((u) => [u.text, u.rate])).toEqual([
      ['One.', 1],
      ['One.', 1.5],
    ])
  })

  it('stops on a speech error the reader did not cause', () => {
    const { engine, narrator, last } = setup(['One.'])
    narrator.play(0)
    engine.spoken[0].onerror?.({ error: 'synthesis-failed' })
    expect(last()).toEqual({ status: 'error', index: 0, total: 1, problem: 'failed' })
  })

  it('says when the browser wants a tap before speaking', () => {
    const { engine, narrator, last } = setup(['One.'])
    narrator.play(0)
    engine.spoken[0].onerror?.({ error: 'not-allowed' })
    expect(last().problem).toBe('blocked')
  })

  describe('when speech never starts', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('gives up and says nothing is being read', () => {
      vi.useFakeTimers()
      const { engine, narrator, last } = setup(['One.', 'Two.'], { starts: false })
      narrator.play(0)
      vi.advanceTimersByTime(START_TIMEOUT_MS - 1)
      expect(last().status).toBe('playing')

      vi.advanceTimersByTime(1)
      expect(last()).toEqual({ status: 'error', index: 0, total: 2, problem: 'silent' })
      // The stuck utterance is cancelled, so it cannot start late over the message.
      expect(engine.cancels).toBe(1)
    })

    it('does not give up on speech that started, however long it runs', () => {
      vi.useFakeTimers()
      const { narrator, last } = setup(['One.'])
      narrator.play(0)
      vi.advanceTimersByTime(START_TIMEOUT_MS * 5)
      expect(last().status).toBe('playing')
    })

    it('does not give up while paused', () => {
      vi.useFakeTimers()
      const { narrator, last } = setup(['One.'], { starts: false })
      narrator.play(0)
      narrator.pause()
      vi.advanceTimersByTime(START_TIMEOUT_MS * 2)
      expect(last().status).toBe('paused')
    })

    it('clears the problem on the next play', () => {
      vi.useFakeTimers()
      const { narrator, last } = setup(['One.'], { starts: false })
      narrator.play(0)
      vi.advanceTimersByTime(START_TIMEOUT_MS)
      narrator.play(0)
      expect(last()).toEqual({ status: 'playing', index: 0, total: 1 })
    })
  })

  it('stops and rewinds', () => {
    const { narrator, last } = setup(['One.', 'Two.'])
    narrator.play(1)
    narrator.stop()
    expect(last()).toEqual({ status: 'idle', index: 0, total: 2 })
  })
})

describe('normalizeWithMap', () => {
  it('collapses whitespace and points each character at its place in the original', () => {
    const { text, map } = normalizeWithMap('  Hello \n  world ')
    expect(text).toBe('Hello world')
    expect(map[0]).toBe(2)
    // The "w" of "world".
    expect(map[text.indexOf('w')]).toBe(11)
  })
})

describe('word by word', () => {
  const speak = (texts: string[]) => {
    const rig = setup(texts)
    rig.narrator.play(0)
    const utterance = rig.engine.spoken[rig.engine.spoken.length - 1]!
    const boundary = (charIndex: number, extra: { charLength?: number; name?: string } = {}) =>
      utterance.onboundary?.({ charIndex, ...extra })
    return { ...rig, boundary }
  }
  const last = (words: Array<SpokenWord | null>) => words[words.length - 1]

  it('reports the word in the block as it is on the page', () => {
    const { boundary, words } = speak(['  The   quick brown fox.'])
    boundary(0, { name: 'word' })
    expect(last(words)).toEqual({ block: 0, start: 2, end: 5 })
    boundary(4, { name: 'word', charLength: 5 })
    expect(last(words)).toEqual({ block: 0, start: 8, end: 13 })
    // The full stop is not part of the word.
    boundary(16, { name: 'word' })
    expect(last(words)).toEqual({ block: 0, start: 20, end: 23 })
  })

  it('works out where a word ends when the voice does not say', () => {
    const { boundary, words } = speak(['Hello, world'])
    boundary(0)
    expect(last(words)).toEqual({ block: 0, start: 0, end: 5 })
  })

  it('ignores sentence boundaries, events out of order, and ones inside a word', () => {
    const { boundary, words } = speak(['One two three'])
    boundary(0, { name: 'sentence' })
    expect(words.filter((word) => word !== null)).toEqual([])
    boundary(4, { name: 'word' })
    const count = words.length
    boundary(4, { name: 'word' })
    boundary(2, { name: 'word' })
    boundary(6, { name: 'word' }) // inside "two"
    boundary(99, { name: 'word' })
    expect(words).toHaveLength(count)
  })

  it('finds a word in a later chunk of the block', () => {
    const text = Array.from({ length: 20 }, (_, n) => `Alpha beta gamma number${n}.`).join(' ')
    const { engine, narrator, words } = setup([text])
    narrator.play(0)
    const first = engine.spoken[0]!
    // Finish chunks until the second one is being spoken.
    engine.finish()
    const second = engine.spoken[1]!
    second.onboundary?.({ charIndex: 6, name: 'word' })
    const at = text.indexOf(second.text) + 6
    expect(words[words.length - 1]).toEqual({ block: 0, start: at, end: at + 4 })
    expect(first.text).not.toBe(second.text)
  })

  it('clears the word when speech is paused or stopped', () => {
    const { boundary, narrator, words } = speak(['One two'])
    boundary(0, { name: 'word' })
    narrator.pause()
    expect(words[words.length - 1]).toBeNull()
  })
})
