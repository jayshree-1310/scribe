/**
 * The pictures, audio and video in a saved story's chapters.
 *
 * Saving a story keeps each file a chapter shows or plays, as bytes in the
 * same device storage as the text (`lib/offline-db.ts`, `media`). The reader
 * draws them from there when it is reading the copy or has no connection
 (`useSavedMedia` in `lib/offline.ts`), by swapping the chapter's address for a `blob:` one.
 *
 * Rules, and why:
 *
 * - **Never fails a save.** A story is worth having without its pictures, so a
 *   file that cannot be fetched is counted in `skipped` and the copy goes on.
 *   The next check fetches what is missing.
 * - **Capped.** A chapter's video can be 128 MB on the server; a phone's
 *   storage is not ours to fill. A file over `MEDIA_FILE_LIMIT`, or one that
 *   would take a story past `MEDIA_STORY_LIMIT`, stays online-only.
 * - **Links are not files.** A `LINK` is an address to follow, nothing to keep.
 * - **Anonymous fetches.** No cookies go to another origin's file host.
 */

import type { OfflineContext } from './offline-highlights'
import { mediaKey, storyKey, type SavedMedia } from './offline-db'
import type { Chapter } from '../types/stories'

export const MEDIA_FILE_LIMIT = 40 * 1024 * 1024
export const MEDIA_STORY_LIMIT = 250 * 1024 * 1024

/** Files fetched at once. */
const CONCURRENCY = 3

export interface MediaOutcome {
  /** Bytes of files kept for the story. */
  bytes: number
  /** Files wanted but not kept. */
  skipped: number
}

/** The distinct addresses of the files a set of chapters shows or plays. */
export function mediaUrls(chapters: readonly Pick<Chapter, 'multimedia'>[]): string[] {
  const urls = new Set<string>()
  for (const chapter of chapters) {
    for (const item of chapter.multimedia) if (item.type !== 'LINK') urls.add(item.url)
  }
  return [...urls]
}

/** The file at `url`, or null when it is too big or cannot be fetched. */
async function download(url: string, room: number): Promise<Blob | null> {
  try {
    const response = await fetch(url, { credentials: 'omit' })
    if (!response.ok) return null
    const declared = Number(response.headers.get('Content-Length'))
    const cap = Math.min(MEDIA_FILE_LIMIT, room)
    // Say no before the download rather than after it.
    if (declared > cap) return null
    const blob = await response.blob()
    return blob.size > cap ? null : blob
  } catch {
    return null
  }
}

/**
 * Makes the story's kept files match `wanted`: fetches the ones it lacks
 * (up to the limits) and deletes the ones no chapter uses any more.
 */
export async function syncMedia(
  { owner, storage }: OfflineContext,
  storyId: string,
  wanted: readonly string[],
): Promise<MediaOutcome> {
  const have = await storage.media(owner, storyId)
  const keep = new Set(wanted)
  const kept = new Map(have.filter((row) => keep.has(row.url)).map((row) => [row.url, row]))
  const stale = have.filter((row) => !keep.has(row.url)).map((row) => row.url)

  let bytes = [...kept.values()].reduce((sum, row) => sum + row.blob.size, 0)
  const missing = wanted.filter((url) => !kept.has(url))
  const fetched: SavedMedia[] = []
  let skipped = 0

  // In small batches, with each batch's room worked out first, so the story
  // limit holds however the downloads interleave.
  for (let index = 0; index < missing.length; index += CONCURRENCY) {
    const batch = missing.slice(index, index + CONCURRENCY)
    const room = Math.max(0, MEDIA_STORY_LIMIT - bytes)
    const blobs = await Promise.all(batch.map((url) => download(url, room)))
    blobs.forEach((blob, at) => {
      if (!blob || bytes + blob.size > MEDIA_STORY_LIMIT) {
        skipped += 1
        return
      }
      bytes += blob.size
      const url = batch[at]!
      fetched.push({
        key: mediaKey(owner, storyId, url),
        storyKey: storyKey(owner, storyId),
        owner,
        url,
        blob,
      })
    })
  }

  if (fetched.length > 0 || stale.length > 0) {
    await storage.writeMedia(owner, storyId, fetched, stale)
  }
  return { bytes, skipped }
}

/** The kept files of a saved story, by the address the chapter names them with. */
export async function savedMediaBlobs(
  { owner, storage }: OfflineContext,
  storyId: string,
): Promise<Map<string, Blob>> {
  return new Map((await storage.media(owner, storyId)).map((row) => [row.url, row.blob]))
}
