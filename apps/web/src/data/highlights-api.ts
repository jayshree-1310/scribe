/**
 * Highlights and margin notes.
 *
 * A highlight is made from offsets into the stored chapter, never from the
 * selected text: the API cuts the quote out of the chapter itself, the same
 * way "Explain this passage" works. `lib/chapter-selection.ts` produces the
 * offsets. Everything here needs a reader.
 */

import { ApiError, request } from '../lib/api-client'
import { isOnline } from '../lib/network-status'
import { flushPending, offlineContext } from '../lib/offline'
import {
  createInCopy,
  currentHighlightId,
  deleteInCopy,
  hasPendingHighlights,
  isLocalHighlightId,
  keepChange,
  keepHighlights,
  savedHighlights,
  updateNoteInCopy,
} from '../lib/offline-highlights'
import type { SavedHighlight } from '../types/highlights'

/**
 * Each call goes to the server, or -- with no connection -- to the saved copy
 * of the story (`lib/offline-highlights.ts`), which queues the change for when
 * the connection is back. Only a story saved for offline reading has a copy;
 * for any other, offline is an error as it always was.
 */

/** Whether the request could not reach the server at all. */
function unreachable(cause: unknown): boolean {
  return cause instanceof ApiError && cause.isOffline
}

/** The reader's highlights in one story, in reading order. */
export async function listHighlights(storyId: string): Promise<SavedHighlight[]> {
  const ctx = offlineContext()

  if (ctx && isOnline()) {
    // Changes made offline go first, so the list is not missing them.
    await flushPending()
    if (await hasPendingHighlights(ctx, storyId).catch(() => false)) {
      const copy = await savedHighlights(ctx, storyId).catch(() => null)
      if (copy) return copy
    }
  }

  const fromCopy = async (): Promise<SavedHighlight[] | null> =>
    ctx ? savedHighlights(ctx, storyId).catch(() => null) : null

  if (!isOnline()) {
    const copy = await fromCopy()
    if (copy) return copy
  }

  try {
    const { highlights } = await request<{ highlights: SavedHighlight[] }>(
      '/reading/highlights',
      { query: { storyId } },
    )
    if (ctx) void keepHighlights(ctx, storyId, highlights).catch(() => undefined)
    return highlights
  } catch (cause) {
    if (!unreachable(cause)) throw cause
    const copy = await fromCopy()
    if (copy) return copy
    throw cause
  }
}

export async function createHighlight(input: {
  chapterId: string
  start: number
  end: number
  note?: string | null
}): Promise<SavedHighlight> {
  const ctx = offlineContext()
  if (ctx && !isOnline()) return createInCopy(ctx, input)

  try {
    const { highlight } = await request<{ highlight: SavedHighlight }>(
      '/reading/highlights',
      { method: 'POST', body: input },
    )
    if (ctx) {
      void keepChange(ctx, highlight.storyId, (items) => [
        ...items.filter((item) => item.id !== highlight.id),
        highlight,
      ]).catch(() => undefined)
    }
    return highlight
  } catch (cause) {
    if (ctx && unreachable(cause)) return createInCopy(ctx, input)
    throw cause
  }
}

/** Sets the note, or clears it with null or blank text. */
export async function updateHighlightNote(
  id: string,
  note: string | null,
): Promise<SavedHighlight> {
  const ctx = offlineContext()
  const real = currentHighlightId(id)
  // Made offline and not sent yet: it exists on this device only.
  if (ctx && (!isOnline() || isLocalHighlightId(real))) return updateNoteInCopy(ctx, real, note)

  try {
    const { highlight } = await request<{ highlight: SavedHighlight }>(
      `/reading/highlights/${encodeURIComponent(real)}`,
      { method: 'PATCH', body: { note } },
    )
    if (ctx) {
      void keepChange(ctx, highlight.storyId, (items) =>
        items.map((item) => (item.id === highlight.id ? highlight : item)),
      ).catch(() => undefined)
    }
    return highlight
  } catch (cause) {
    if (ctx && unreachable(cause)) return updateNoteInCopy(ctx, real, note)
    throw cause
  }
}

export async function deleteHighlight(id: string): Promise<void> {
  const ctx = offlineContext()
  const real = currentHighlightId(id)
  if (ctx && (!isOnline() || isLocalHighlightId(real))) return deleteInCopy(ctx, real)

  try {
    await request<void>(`/reading/highlights/${encodeURIComponent(real)}`, {
      method: 'DELETE',
    })
    if (ctx) {
      // The story is not known here, so drop it wherever it is saved.
      const rows = await ctx.storage.highlights(ctx.owner).catch(() => [])
      for (const row of rows) {
        if (row.items.some((item) => item.id === real)) {
          void keepChange(ctx, row.storyId, (items) =>
            items.filter((item) => item.id !== real),
          ).catch(() => undefined)
        }
      }
    }
  } catch (cause) {
    if (ctx && unreachable(cause)) return deleteInCopy(ctx, real)
    throw cause
  }
}
