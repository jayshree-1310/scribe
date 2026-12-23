import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiError, fakeApi, type FakeApi } from '../test/fake-api'
import {
  clearPrefetched,
  hasPrefetched,
  prefetchChapter,
  takePrefetched,
} from './chapter-prefetch'

let api: FakeApi

beforeEach(() => {
  clearPrefetched()
  api = fakeApi()
    .on('GET /stories/:story/chapters/:number', ({ params }) =>
      params.number === '9'
        ? apiError(404, 'not_found', 'No such chapter.')
        : { chapter: { id: `c${params.number}`, number: Number(params.number) } },
    )
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('chapter prefetch', () => {
  it('fetches uncounted, so an unopened chapter is not a read', async () => {
    await prefetchChapter('s1', 2)
    expect(api.calls[0]?.headers.get('X-Scribe-Offline')).toBe('1')
    expect(hasPrefetched('s1', 2)).toBe(true)
  })

  it('hands a chapter over once', async () => {
    await prefetchChapter('s1', 2)
    expect(takePrefetched('s1', 2)?.id).toBe('c2')
    expect(takePrefetched('s1', 2)).toBeNull()
    expect(hasPrefetched('s1', 2)).toBe(false)
  })

  it('does not fetch a chapter it already holds', async () => {
    await prefetchChapter('s1', 2)
    await prefetchChapter('s1', 2)
    expect(api.calls).toHaveLength(1)
  })

  it('keeps nothing from a failed fetch', async () => {
    await expect(prefetchChapter('s1', 9)).resolves.toBeUndefined()
    expect(hasPrefetched('s1', 9)).toBe(false)
  })

  it('lets an old entry go', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    await prefetchChapter('s1', 2)
    vi.setSystemTime(Date.now() + 3 * 60 * 1000)
    expect(takePrefetched('s1', 2)).toBeNull()
  })

  it('holds only a few chapters', async () => {
    for (const number of [1, 2, 3, 4, 5]) await prefetchChapter('s1', number)
    expect(hasPrefetched('s1', 1)).toBe(false)
    expect(hasPrefetched('s1', 5)).toBe(true)
  })
})
