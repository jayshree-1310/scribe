/**
 * Highlights and margin notes on saved stories, with no connection.
 *
 * `lib/offline.ts` keeps each saved story's chapters; this keeps the reader's
 * highlights in it beside them (`SavedHighlights`) and what they changed while
 * offline (`PendingWork` of kind `highlight`), and sends the changes when the
 * connection is back.
 *
 * - **The server's rules, here too.** A highlight is offsets into the saved
 *   chapter; the passage must be in it, no longer than the server allows, and
 *   not blank, and the same span twice is one highlight. Notes are trimmed and
 *   a blank one is no note.
 * - **One row of work per highlight.** A note written after an offline create
 *   folds into the create; a delete of an offline create cancels it; a delete
 *   replaces a note. So what is sent is never longer than what the reader
 *   has.
 * - **Checked against the chapter before it is sent.** The offsets were cut
 *   from the saved text, and the author may have edited the chapter since.
 *   Just before a create goes, the live chapter is fetched: the passage is
 *   sent at its new place if it moved, and dropped, with the reader told, if
 *   it is gone -- a highlight over words that are not the ones the reader
 *   marked would be worse than none.
 * - **Private text stays private.** Nothing here is sent anywhere but the
 *   reader's own highlight routes.
 *
 * Takes its storage and owner as arguments, like the rest of the offline
 * code takes `OfflineStorage`, so tests can use the in-memory one.
 */

import { ApiError } from './api-client'
import * as offlineApi from '../data/offline-api'
import type { HighlightWork, OfflineStorage, PendingWork, SavedStory } from './offline-db'
import { HIGHLIGHT_NOTE_LIMIT, type SavedHighlight } from '../types/highlights'

export interface OfflineContext {
  owner: string
  storage: OfflineStorage
}

/** The most the server lets one passage cover, and one chapter hold. */
const PASSAGE_LIMIT = 2000
const PER_CHAPTER = 200

const LOCAL_PREFIX = 'local-'

/** A highlight that exists only on this device so far. */
export function isLocalHighlightId(id: string): boolean {
  return id.startsWith(LOCAL_PREFIX)
}

/** Ids a local highlight got once it was sent, for the rest of this page's life. */
const sentAs = new Map<string, string>()

/** The server's id for a highlight that was local when the page got it. */
export function currentHighlightId(id: string): string {
  return sentAs.get(id) ?? id
}

function keyOf(owner: string, id: string): string {
  return `${owner}:highlight:${id}`
}

function normaliseNote(note: string | null | undefined): string | null {
  const trimmed = note?.trim() ?? ''
  if (trimmed.length > HIGHLIGHT_NOTE_LIMIT) {
    throw new ApiError(`Keep the note under ${HIGHLIGHT_NOTE_LIMIT} characters.`, { status: 400 })
  }
  return trimmed.length === 0 ? null : trimmed
}

function notSaved(): ApiError {
  return new ApiError("That chapter isn't saved for offline reading.", {
    code: 'offline_chapter_missing',
  })
}

/* Reading ------------------------------------------------------------- */

/** The saved highlights of a saved story; null when the story is not saved. */
export async function savedHighlights(
  ctx: OfflineContext,
  storyId: string,
): Promise<SavedHighlight[] | null> {
  if (!(await ctx.storage.story(ctx.owner, storyId))) return null
  const rows = await ctx.storage.highlights(ctx.owner)
  return rows.find((row) => row.storyId === storyId)?.items ?? []
}

async function putItems(
  ctx: OfflineContext,
  storyId: string,
  items: SavedHighlight[],
): Promise<void> {
  const sorted = [...items].sort(
    (a, b) => a.chapterNumber - b.chapterNumber || a.start - b.start,
  )
  await ctx.storage.putHighlights({
    key: `${ctx.owner}:${storyId}`,
    owner: ctx.owner,
    storyId,
    items: sorted,
  })
}

/** Whether a story has highlight changes still waiting for the server. */
export async function hasPendingHighlights(
  ctx: OfflineContext,
  storyId?: string,
): Promise<boolean> {
  const work = await ctx.storage.pending(ctx.owner)
  return work.some(
    (item) => item.kind === 'highlight' && (storyId === undefined || item.storyId === storyId),
  )
}

/**
 * Keeps what the server just said, for a story that is saved. Left alone
 * while changes are waiting to be sent: the server's list does not have them,
 * and replacing the copy would lose them from the reader's view.
 */
export async function keepHighlights(
  ctx: OfflineContext,
  storyId: string,
  items: SavedHighlight[],
): Promise<void> {
  if (!(await ctx.storage.story(ctx.owner, storyId))) return
  if (await hasPendingHighlights(ctx, storyId)) return
  await putItems(ctx, storyId, items)
}

/** Applies an online change to the saved list, when the story is saved. */
export async function keepChange(
  ctx: OfflineContext,
  storyId: string,
  change: (items: SavedHighlight[]) => SavedHighlight[],
): Promise<void> {
  const items = await savedHighlights(ctx, storyId)
  if (items === null) return
  await putItems(ctx, storyId, change(items))
}

/* Making changes ------------------------------------------------------ */

async function findChapter(
  ctx: OfflineContext,
  chapterId: string,
): Promise<{ story: SavedStory; number: number; title: string }> {
  const stories = await ctx.storage.stories(ctx.owner)
  for (const story of stories) {
    const summary = story.chapters.find((chapter) => chapter.id === chapterId)
    if (summary) return { story, number: summary.number, title: summary.title }
  }
  throw notSaved()
}

async function findHighlight(
  ctx: OfflineContext,
  id: string,
): Promise<{ storyId: string; items: SavedHighlight[]; item: SavedHighlight }> {
  const rows = await ctx.storage.highlights(ctx.owner)
  for (const row of rows) {
    const item = row.items.find((candidate) => candidate.id === id)
    if (item) return { storyId: row.storyId, items: row.items, item }
  }
  throw new ApiError('That highlight could not be found.', { status: 404 })
}

async function pendingFor(ctx: OfflineContext, id: string): Promise<PendingWork | null> {
  const key = keyOf(ctx.owner, id)
  return (await ctx.storage.pending(ctx.owner)).find((item) => item.key === key) ?? null
}

function work(
  ctx: OfflineContext,
  id: string,
  storyId: string,
  chapterId: string,
  highlight: HighlightWork,
): PendingWork {
  return {
    key: keyOf(ctx.owner, id),
    owner: ctx.owner,
    kind: 'highlight',
    storyId,
    chapterId,
    offset: 0,
    at: new Date().toISOString(),
    highlight,
  }
}

function localId(): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return `${LOCAL_PREFIX}${random}`
}

/** Highlights a passage of a saved chapter, as the server would. */
export async function createInCopy(
  ctx: OfflineContext,
  input: { chapterId: string; start: number; end: number; note?: string | null },
): Promise<SavedHighlight> {
  const { story, number, title } = await findChapter(ctx, input.chapterId)
  const row = await ctx.storage.chapter(ctx.owner, story.storyId, input.chapterId)
  if (!row) throw notSaved()

  const content = row.chapter.content
  if (input.start < 0 || input.end <= input.start || input.end > content.length) {
    throw new ApiError('That passage is not in this chapter.', { status: 400 })
  }
  if (input.end - input.start > PASSAGE_LIMIT) {
    throw new ApiError('That passage is too long to highlight.', { status: 400 })
  }
  const quote = content.slice(input.start, input.end)
  if (quote.trim().length === 0) {
    throw new ApiError('That passage is not in this chapter.', { status: 400 })
  }
  const note = normaliseNote(input.note)

  const items = (await savedHighlights(ctx, story.storyId)) ?? []
  const existing = items.find(
    (item) =>
      item.chapterId === input.chapterId && item.start === input.start && item.end === input.end,
  )
  if (existing) {
    return note !== null ? updateNoteInCopy(ctx, existing.id, note) : existing
  }
  if (items.filter((item) => item.chapterId === input.chapterId).length >= PER_CHAPTER) {
    throw new ApiError(
      'You have highlighted as much of this chapter as Scribe keeps. Remove one to add another.',
      { status: 409 },
    )
  }

  const at = new Date().toISOString()
  const created: SavedHighlight = {
    id: localId(),
    storyId: story.storyId,
    chapterId: input.chapterId,
    chapterNumber: number,
    chapterTitle: title,
    start: input.start,
    end: input.end,
    quote,
    note,
    found: true,
    createdAt: at,
    updatedAt: at,
  }

  await putItems(ctx, story.storyId, [...items, created])
  await ctx.storage.putPending(
    work(ctx, created.id, story.storyId, input.chapterId, {
      op: 'create',
      start: input.start,
      end: input.end,
      quote,
      note,
    }),
  )
  return created
}

/** Sets or clears a note on a saved story's highlight. */
export async function updateNoteInCopy(
  ctx: OfflineContext,
  id: string,
  note: string | null,
): Promise<SavedHighlight> {
  const { storyId, items, item } = await findHighlight(ctx, id)
  const next = normaliseNote(note)
  const updated: SavedHighlight = { ...item, note: next, updatedAt: new Date().toISOString() }

  await putItems(
    ctx,
    storyId,
    items.map((candidate) => (candidate.id === id ? updated : candidate)),
  )

  const queued = await pendingFor(ctx, id)
  if (queued?.highlight?.op === 'create') {
    await ctx.storage.putPending(
      work(ctx, id, storyId, item.chapterId, { ...queued.highlight, note: next }),
    )
  } else {
    await ctx.storage.putPending(work(ctx, id, storyId, item.chapterId, { op: 'note', note: next }))
  }
  return updated
}

export async function deleteInCopy(ctx: OfflineContext, id: string): Promise<void> {
  const { storyId, items, item } = await findHighlight(ctx, id)
  await putItems(
    ctx,
    storyId,
    items.filter((candidate) => candidate.id !== id),
  )

  const queued = await pendingFor(ctx, id)
  if (queued?.highlight?.op === 'create') {
    // Never reached the server: nothing to undo there.
    await ctx.storage.removePending([queued])
  } else {
    await ctx.storage.putPending(work(ctx, id, storyId, item.chapterId, { op: 'delete' }))
  }
}

/* Sending ------------------------------------------------------------- */

/** Where `quote` sits in `content` now: at `start`, else the nearest occurrence. */
export function reanchor(
  content: string,
  quote: string,
  start: number,
): { start: number; end: number } | null {
  if (quote.length === 0) return null
  if (content.startsWith(quote, start)) return { start, end: start + quote.length }

  let best: number | null = null
  let index = content.indexOf(quote)
  while (index !== -1) {
    if (best === null || Math.abs(index - start) < Math.abs(best - start)) best = index
    index = content.indexOf(quote, index + 1)
  }
  return best === null ? null : { start: best, end: best + quote.length }
}

type Attempt = 'sent' | 'refused' | 'stop'

async function attempt(send: () => Promise<unknown>): Promise<Attempt> {
  try {
    await send()
    return 'sent'
  } catch (cause) {
    const refused =
      cause instanceof ApiError &&
      cause.status >= 400 &&
      cause.status < 500 &&
      cause.status !== 401 &&
      cause.status !== 429
    return refused ? 'refused' : 'stop'
  }
}

/** Swaps one highlight in the saved list for another, or removes it. */
async function replaceSaved(
  ctx: OfflineContext,
  storyId: string,
  id: string,
  by: SavedHighlight | null,
): Promise<void> {
  const items = await savedHighlights(ctx, storyId)
  if (items === null) return
  const rest = items.filter((item) => item.id !== id && item.id !== by?.id)
  await putItems(ctx, storyId, by ? [...rest, by] : rest)
}

export interface HighlightFlush {
  /** True when a request could not reach the server and work remains. */
  stopped: boolean
  /** Highlights dropped because the author removed their passage meanwhile. */
  lost: number
}

/** Sends the highlight changes in `items`, oldest first, until one cannot be sent. */
export async function flushHighlights(
  ctx: OfflineContext,
  items: PendingWork[],
): Promise<HighlightFlush> {
  const outcome: HighlightFlush = { stopped: false, lost: 0 }
  const ordered = items
    .filter((item) => item.kind === 'highlight' && item.highlight)
    .sort((a, b) => a.at.localeCompare(b.at))

  for (const item of ordered) {
    const change = item.highlight
    if (!change) continue
    const id = item.key.slice(`${ctx.owner}:highlight:`.length)

    if (change.op === 'create') {
      const story = await ctx.storage.story(ctx.owner, item.storyId)
      const number = story?.chapters.find((chapter) => chapter.id === item.chapterId)?.number

      let sendAt: { start: number; end: number } | null = null
      let live: Awaited<ReturnType<typeof offlineApi.fetchChapterForCopy>> | null = null
      if (number !== undefined) {
        try {
          live = await offlineApi.fetchChapterForCopy(item.storyId, number)
        } catch (cause) {
          const refused = cause instanceof ApiError && cause.status >= 400 && cause.status < 500
          if (!refused) {
            outcome.stopped = true
            return outcome
          }
        }
      }
      if (live && live.id === item.chapterId) {
        sendAt = reanchor(live.content, change.quote, change.start)
      }

      if (!sendAt) {
        outcome.lost += 1
        await replaceSaved(ctx, item.storyId, id, null)
        await ctx.storage.removePending([item])
        continue
      }

      let created: SavedHighlight | null = null
      const result = await attempt(async () => {
        created = await offlineApi.sendHighlight({
          chapterId: item.chapterId,
          start: sendAt.start,
          end: sendAt.end,
          note: change.note,
        })
      })
      if (result === 'stop') {
        outcome.stopped = true
        return outcome
      }
      if (result === 'sent' && created) {
        const sent: SavedHighlight = created
        sentAs.set(id, sent.id)
        await replaceSaved(ctx, item.storyId, id, sent)
      } else {
        await replaceSaved(ctx, item.storyId, id, null)
      }
      await ctx.storage.removePending([item])
      continue
    }

    const result = await attempt(() =>
      change.op === 'note'
        ? offlineApi.sendHighlightNote(id, change.note)
        : offlineApi.sendHighlightDelete(id),
    )
    if (result === 'stop') {
      outcome.stopped = true
      return outcome
    }
    await ctx.storage.removePending([item])
  }

  return outcome
}
