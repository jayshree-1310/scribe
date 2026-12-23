/**
 * The chapters on either side of the one being read, fetched ahead so a page
 * turn (`transitionPage` in lib/motion.ts) can start with the next chapter in
 * hand. The browser freezes the page while a view transition waits, so a turn
 * must never wait on the network.
 *
 * These fetches carry `X-Scribe-Offline`: the reader has not opened the
 * chapter, so the server must not count a read for it. The read is recorded
 * when the chapter is taken (`ReaderPage`), through `recordReads`, which needs
 * a signed-in reader -- so the page prefetches only for them.
 *
 * An entry is taken once and then gone, and it expires quickly, so a like
 * count or an edited chapter is never older than a moment.
 */

import { fetchChapterForCopy } from '../data/offline-api'
import type { Chapter } from '../types/stories'

const TTL_MS = 2 * 60 * 1000
const MAX_ENTRIES = 4

interface Entry {
  chapter: Chapter
  at: number
}

const entries = new Map<string, Entry>()
const inFlight = new Set<string>()

function keyOf(story: string, number: number): string {
  return `${story}:${number}`
}

function fresh(entry: Entry | undefined): entry is Entry {
  return entry !== undefined && Date.now() - entry.at < TTL_MS
}

/** Fetches a chapter into the cache. Never throws: a miss just means no flip. */
export async function prefetchChapter(story: string, number: number): Promise<void> {
  const key = keyOf(story, number)
  if (inFlight.has(key) || fresh(entries.get(key))) return
  inFlight.add(key)
  try {
    const chapter = await fetchChapterForCopy(story, number)
    entries.set(key, { chapter, at: Date.now() })
    while (entries.size > MAX_ENTRIES) {
      const oldest = entries.keys().next().value
      if (oldest === undefined) break
      entries.delete(oldest)
    }
  } catch {
    // Offline, or the server is slow or down: the turn will be a plain change.
  } finally {
    inFlight.delete(key)
  }
}

/** Whether a turn to this chapter can start now. */
export function hasPrefetched(story: string, number: number): boolean {
  return fresh(entries.get(keyOf(story, number)))
}

/** The prefetched chapter, removed from the cache; null if there is none. */
export function takePrefetched(story: string, number: number): Chapter | null {
  const key = keyOf(story, number)
  const entry = entries.get(key)
  entries.delete(key)
  return fresh(entry) ? entry.chapter : null
}

export function clearPrefetched(): void {
  entries.clear()
}
