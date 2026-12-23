import { afterEach, describe, expect, it, vi } from 'vitest'
import { canTurnPage, transitionPage } from './motion'

type Transition = { finished: Promise<void> }

function stubTransitions() {
  let resolveFinished: () => void = () => undefined
  const calls: { attribute: string | null }[] = []
  let callback: (() => Promise<void>) | null = null
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: vi.fn((cb: () => Promise<void>): Transition => {
      calls.push({ attribute: document.documentElement.getAttribute('data-page-turn') })
      callback = cb
      return { finished: new Promise<void>((resolve) => (resolveFinished = resolve)) }
    }),
  })
  return {
    calls,
    run: () => callback?.(),
    finish: async () => {
      resolveFinished()
      await Promise.resolve()
      await Promise.resolve()
    },
  }
}

afterEach(() => {
  Reflect.deleteProperty(document, 'startViewTransition')
  document.documentElement.removeAttribute('data-page-turn')
  vi.useRealTimers()
})

describe('transitionPage', () => {
  it('does nothing where View Transitions are missing', () => {
    const update = vi.fn()
    expect(canTurnPage()).toBe(false)
    expect(transitionPage('forward', update)).toBe(false)
    expect(update).not.toHaveBeenCalled()
  })

  it('marks the direction while it turns, then clears it', async () => {
    const stub = stubTransitions()
    expect(transitionPage('back', () => undefined)).toBe(true)
    expect(stub.calls[0]?.attribute).toBe('back')
    expect(document.documentElement.getAttribute('data-page-turn')).toBe('back')
    await stub.finish()
    await vi.waitFor(() =>
      expect(document.documentElement.hasAttribute('data-page-turn')).toBe(false),
    )
  })

  it('waits for the new page to be drawn', async () => {
    const stub = stubTransitions()
    let drawn: () => void = () => undefined
    transitionPage('forward', () => new Promise<void>((resolve) => (drawn = resolve)))
    let done = false
    void stub.run()?.then(() => (done = true))
    await Promise.resolve()
    expect(done).toBe(false)
    drawn()
    await vi.waitFor(() => expect(done).toBe(true))
  })

  it('does not wait forever for a page that never comes', async () => {
    vi.useFakeTimers()
    const stub = stubTransitions()
    transitionPage('forward', () => new Promise<void>(() => undefined))
    let done = false
    void stub.run()?.then(() => (done = true))
    await vi.advanceTimersByTimeAsync(2000)
    expect(done).toBe(true)
  })
})
