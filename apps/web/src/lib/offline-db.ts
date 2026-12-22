/**
 * Where stories saved for offline reading are kept: IndexedDB, in this
 * browser only.
 *
 * Five object stores, every row tagged with the account that saved it, so
 * two people sharing a browser never see each other's copies and signing out
 * can delete one account's rows without touching the other's:
 *
 * - `stories`: one row per saved story -- its details, the list of saved
 *   chapters, when it was saved and last checked, and the reader's place.
 * - `chapters`: one row per saved chapter, with its text.
 * - `highlights`: one row per saved story holding the reader's highlights and
 *   margin notes in it, so they can be read and made with no connection.
 * - `media`: one row per picture, audio or video file in a saved story's
 *   chapters, as the file's bytes, so they play and show with no connection.
 * - `pending`: what happened offline and still has to reach the server --
 *   chapter reads, the reader's latest position in a story, and highlight
 *   changes.
 *
 * `OfflineStorage` is the whole interface `lib/offline.ts` uses, so its tests
 * can run against `test/memory-offline-storage.ts` instead (jsdom has no
 * IndexedDB).
 */

import type { SavedHighlight } from '../types/highlights'
import type { Chapter, ChapterSummary, StoryDetail } from '../types/stories'

/** Where the reader was in a saved story, kept on this device. */
export interface SavedPosition {
  chapterId: string
  chapterNumber: number
  /** Character offset into the chapter, as `ReadingProgress.offset`. */
  offset: number
  at: string
}

export interface SavedStory {
  /** `${owner}:${storyId}`. */
  key: string
  /** The account that saved it. */
  owner: string
  storyId: string
  slug: string
  story: StoryDetail
  /**
   * The saved chapters, in reading order: exactly the bodies in `chapters`,
   * with the number and title the chapter list last gave them.
   */
  chapters: ChapterSummary[]
  /** Bytes of each saved chapter, by id, so a partial refresh can re-total. */
  sizes: Record<string, number>
  /** The whole copy's size: its text, plus `mediaBytes`. */
  bytes: number
  /** Of `bytes`, the pictures, audio and video. Absent on a copy saved before they were. */
  mediaBytes?: number
  /** Files in the chapters that were not kept: too large, or could not be fetched. */
  mediaSkipped?: number
  savedAt: string
  /** When the copy was last confirmed against the server. */
  checkedAt: string
  position: SavedPosition | null
}

export interface SavedChapter {
  /** `${owner}:${storyId}:${chapterId}`. */
  key: string
  /** The `SavedStory.key` it belongs to. */
  storyKey: string
  chapter: Chapter
}

/** One chapter file kept on the device. */
export interface SavedMedia {
  /** `${owner}:${storyId}:${url}`. */
  key: string
  /** The `SavedStory.key` it belongs to. */
  storyKey: string
  owner: string
  /** The address the chapter names it by, which is what a chapter looks it up with. */
  url: string
  blob: Blob
}

/** A saved story's highlights, as of the last time they were fetched or changed here. */
export interface SavedHighlights {
  /** `${owner}:${storyId}`, the same as the story's own key. */
  key: string
  owner: string
  storyId: string
  items: SavedHighlight[]
}

/**
 * A highlight change made offline. One row per highlight, so a note written
 * after a create folds into it and a delete replaces a note.
 */
export type HighlightWork =
  | {
      op: 'create'
      start: number
      end: number
      /** The text under the offsets in the copy, to check the chapter was not edited since. */
      quote: string
      note: string | null
    }
  | { op: 'note'; note: string | null }
  | { op: 'delete' }

export interface PendingWork {
  /**
   * `${owner}:read:${chapterId}`, `${owner}:progress:${storyId}` or
   * `${owner}:highlight:${highlightId}`: one read per chapter, one position
   * per story and one change per highlight, so the latest replaces the last.
   */
  key: string
  owner: string
  kind: 'read' | 'progress' | 'highlight'
  /** For `highlight`: what to do. */
  highlight?: HighlightWork
  storyId: string
  chapterId: string
  /** The position's character offset; 0 for a read. */
  offset: number
  at: string
}

/** What one account has saved on this device, without saying what. */
export interface OwnerSummary {
  owner: string
  stories: number
  bytes: number
}

export interface OfflineStorage {
  /** Every account that has saved stories here, with how many and how big. */
  owners(): Promise<OwnerSummary[]>
  stories(owner: string): Promise<SavedStory[]>
  story(owner: string, storyId: string): Promise<SavedStory | null>
  chapter(owner: string, storyId: string, chapterId: string): Promise<SavedChapter | null>
  /** Writes the story row, and saves and deletes chapter rows, all at once. */
  write(story: SavedStory, put: Chapter[], remove: string[]): Promise<void>
  /** Every saved story's highlights for one account. */
  highlights(owner: string): Promise<SavedHighlights[]>
  putHighlights(row: SavedHighlights): Promise<void>
  /** The files kept for one saved story. */
  media(owner: string, storyId: string): Promise<SavedMedia[]>
  /** Keeps and deletes files (by url) for one story, all at once. */
  writeMedia(owner: string, storyId: string, put: SavedMedia[], remove: string[]): Promise<void>
  /** Deletes a story and its chapters. */
  removeStory(owner: string, storyId: string): Promise<void>
  /** Deletes everything one account saved, its pending work included. */
  removeOwner(owner: string): Promise<void>
  pending(owner: string): Promise<PendingWork[]>
  putPending(work: PendingWork): Promise<void>
  /** Deletes each row only if it is still the one given (same `at`). */
  removePending(done: PendingWork[]): Promise<void>
}

export function storyKey(owner: string, storyId: string): string {
  return `${owner}:${storyId}`
}

export function mediaKey(owner: string, storyId: string, url: string): string {
  return `${owner}:${storyId}:${url}`
}

/** Groups saved stories by account. Titles stay out of it on purpose: they are that account's reading. */
export function summarise(rows: readonly Pick<SavedStory, 'owner' | 'bytes'>[]): OwnerSummary[] {
  const byOwner = new Map<string, OwnerSummary>()
  for (const row of rows) {
    const entry = byOwner.get(row.owner) ?? { owner: row.owner, stories: 0, bytes: 0 }
    entry.stories += 1
    entry.bytes += row.bytes
    byOwner.set(row.owner, entry)
  }
  return [...byOwner.values()]
}

export function chapterKey(owner: string, storyId: string, chapterId: string): string {
  return `${owner}:${storyId}:${chapterId}`
}

/* IndexedDB ------------------------------------------------------------- */

const DB_NAME = 'scribe-offline'
const DB_VERSION = 3

let opening: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  if (opening) return opening

  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      // Version 2 added `highlights` and 3 `media`; an upgrade keeps the stores it has.
      if (!db.objectStoreNames.contains('stories')) {
        db.createObjectStore('stories', { keyPath: 'key' }).createIndex('owner', 'owner')
      }
      if (!db.objectStoreNames.contains('chapters')) {
        db.createObjectStore('chapters', { keyPath: 'key' }).createIndex('storyKey', 'storyKey')
      }
      if (!db.objectStoreNames.contains('pending')) {
        db.createObjectStore('pending', { keyPath: 'key' }).createIndex('owner', 'owner')
      }
      if (!db.objectStoreNames.contains('media')) {
        const media = db.createObjectStore('media', { keyPath: 'key' })
        media.createIndex('storyKey', 'storyKey')
        media.createIndex('owner', 'owner')
      }
      if (!db.objectStoreNames.contains('highlights')) {
        db.createObjectStore('highlights', { keyPath: 'key' }).createIndex('owner', 'owner')
      }
    }
    request.onsuccess = () => {
      const db = request.result
      // A newer version opened in another tab asks this one to let go.
      db.onversionchange = () => {
        db.close()
        opening = null
      }
      resolve(db)
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Offline storage is busy in another tab.'))
  }).catch((error: unknown) => {
    // Private windows and blocked site data: let the next call try again.
    opening = null
    throw error
  })

  return opening
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('Offline storage write was abandoned.'))
  })
}

/** Deletes every row an index maps `value` to, inside the caller's transaction. */
function deleteBy(store: IDBObjectStore, index: string, value: IDBValidKey): void {
  const keys = store.index(index).getAllKeys(value)
  keys.onsuccess = () => {
    for (const key of keys.result) store.delete(key)
  }
}

export const indexedDbStorage: OfflineStorage = {
  async owners() {
    const db = await open()
    const rows = await result<SavedStory[]>(
      db.transaction('stories').objectStore('stories').getAll(),
    )
    return summarise(rows)
  },

  async stories(owner) {
    const db = await open()
    return result<SavedStory[]>(
      db.transaction('stories').objectStore('stories').index('owner').getAll(owner),
    )
  },

  async story(owner, storyId) {
    const db = await open()
    const row = await result<SavedStory | undefined>(
      db.transaction('stories').objectStore('stories').get(storyKey(owner, storyId)),
    )
    return row ?? null
  },

  async chapter(owner, storyId, chapterId) {
    const db = await open()
    const row = await result<SavedChapter | undefined>(
      db
        .transaction('chapters')
        .objectStore('chapters')
        .get(chapterKey(owner, storyId, chapterId)),
    )
    return row ?? null
  },

  async write(story, put, remove) {
    const db = await open()
    const tx = db.transaction(['stories', 'chapters'], 'readwrite')
    tx.objectStore('stories').put(story)
    const chapters = tx.objectStore('chapters')
    for (const chapter of put) {
      const row: SavedChapter = {
        key: chapterKey(story.owner, story.storyId, chapter.id),
        storyKey: story.key,
        chapter,
      }
      chapters.put(row)
    }
    for (const id of remove) chapters.delete(chapterKey(story.owner, story.storyId, id))
    return done(tx)
  },

  async highlights(owner) {
    const db = await open()
    return result<SavedHighlights[]>(
      db.transaction('highlights').objectStore('highlights').index('owner').getAll(owner),
    )
  },

  async putHighlights(row) {
    const db = await open()
    const tx = db.transaction('highlights', 'readwrite')
    tx.objectStore('highlights').put(row)
    return done(tx)
  },

  async media(owner, storyId) {
    const db = await open()
    return result<SavedMedia[]>(
      db
        .transaction('media')
        .objectStore('media')
        .index('storyKey')
        .getAll(storyKey(owner, storyId)),
    )
  },

  async writeMedia(owner, storyId, put, remove) {
    const db = await open()
    const tx = db.transaction('media', 'readwrite')
    const store = tx.objectStore('media')
    for (const row of put) store.put(row)
    for (const url of remove) store.delete(mediaKey(owner, storyId, url))
    return done(tx)
  },

  async removeStory(owner, storyId) {
    const db = await open()
    const tx = db.transaction(['stories', 'chapters', 'highlights', 'media'], 'readwrite')
    const key = storyKey(owner, storyId)
    deleteBy(tx.objectStore('media'), 'storyKey', key)
    tx.objectStore('stories').delete(key)
    tx.objectStore('highlights').delete(key)
    deleteBy(tx.objectStore('chapters'), 'storyKey', key)
    return done(tx)
  },

  async removeOwner(owner) {
    const db = await open()
    const tx = db.transaction(['stories', 'chapters', 'pending', 'highlights', 'media'], 'readwrite')
    deleteBy(tx.objectStore('highlights'), 'owner', owner)
    deleteBy(tx.objectStore('media'), 'owner', owner)
    const stories = tx.objectStore('stories')
    const chapters = tx.objectStore('chapters')
    const keys = stories.index('owner').getAllKeys(owner)
    keys.onsuccess = () => {
      for (const key of keys.result) {
        stories.delete(key)
        deleteBy(chapters, 'storyKey', key)
      }
    }
    deleteBy(tx.objectStore('pending'), 'owner', owner)
    return done(tx)
  },

  async pending(owner) {
    const db = await open()
    return result<PendingWork[]>(
      db.transaction('pending').objectStore('pending').index('owner').getAll(owner),
    )
  },

  async putPending(work) {
    const db = await open()
    const tx = db.transaction('pending', 'readwrite')
    tx.objectStore('pending').put(work)
    return done(tx)
  },

  async removePending(finished) {
    const db = await open()
    const tx = db.transaction('pending', 'readwrite')
    const store = tx.objectStore('pending')
    for (const work of finished) {
      const current = store.get(work.key)
      current.onsuccess = () => {
        const row = current.result as PendingWork | undefined
        // Replaced while it was being sent: the newer one still has to go.
        if (row && row.at === work.at) store.delete(work.key)
      }
    }
    return done(tx)
  },
}

/** Whether this browser can keep stories at all. */
export function offlineStorageSupported(): boolean {
  return typeof indexedDB !== 'undefined'
}
