/**
 * Offline reading, against an in-memory store (jsdom has no IndexedDB) and the
 * fake API, so the real `api-client` and `stories-api` run on top: saving,
 * reading the copy when the network fails, keeping it current, and sending
 * what happened offline once the reader is back.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { apiError, fakeApi, type FakeApi } from '../test/fake-api'
import { savedMediaBlobs } from './offline-media'
import { createMemoryStorage } from '../test/memory-offline-storage'
import * as stories from '../data/stories-api'
import * as highlightsApi from '../data/highlights-api'
import type { SavedHighlight } from '../types/highlights'
import {
  MAX_SAVED_STORIES,
  flushPending,
  forgetSavedStories,
  getOfflineSnapshot,
  isSavedCopy,
  refreshSavedStories,
  removeOtherAccountCopies,
  removeSavedStory,
  rememberPosition,
  saveStoryOffline,
  setOfflineOwner,
  setOfflineStorage,
} from './offline'
import type { Chapter, ChapterMedia, ChapterSummary, StoryDetail } from '../types/stories'

const OWNER = 'reader-1'
const LONG_AGO = '2026-01-01T00:00:00.000Z'

const STORY: StoryDetail = {
  id: 'story-1',
  slug: 'the-lamplighter',
  title: 'The Lamplighter',
  description: null,
  coverUrl: null,
  source: 'SCRIBE',
  status: 'ongoing',
  isCompleted: false,
  kidsAppropriate: true,
  quoteCards: true,
  viewCount: 0,
  likeCount: 0,
  ratingAverage: null,
  ratingCount: 0,
  chapterCount: 3,
  wordCount: 30,
  listedAt: LONG_AGO,
  publishedAt: null,
  createdAt: LONG_AGO,
  updatedAt: LONG_AGO,
  author: { id: 'author-1', username: 'ann', displayName: 'Ann', avatarUrl: null },
  genres: [],
  nextRelease: null,
  access: 'reader',
}

function summary(number: number, overrides: Partial<ChapterSummary> = {}): ChapterSummary {
  return {
    id: `chapter-${number}`,
    storyId: STORY.id,
    number,
    title: `Chapter ${number}`,
    wordCount: 10,
    publishedAt: LONG_AGO,
    scheduledAt: null,
    updatedAt: LONG_AGO,
    ...overrides,
  }
}

/** What the server has: the story, and its chapter list as the reader sees it. */
let server: {
  story: StoryDetail
  chapters: ChapterSummary[]
  text: Record<string, string>
  media: Record<string, ChapterMedia[]>
}
let api: FakeApi
let memory: ReturnType<typeof createMemoryStorage>

function chapterBody(row: ChapterSummary): Chapter {
  return {
    ...row,
    content: server.text[row.id] ?? `The text of ${row.title}.`,
    multimedia: server.media[row.id] ?? [],
    previousNumber: null,
    nextNumber: null,
    likeCount: 4,
    likedByMe: false,
  }
}

/** Lets fire-and-forget storage writes land. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function serve() {
  api = fakeApi()
    .on('GET /stories/:slug', ({ params }) =>
      params.slug === server.story.id || params.slug === server.story.slug
        ? { story: server.story }
        : apiError(404, 'not_found', 'That story could not be found.'),
    )
    .on('GET /stories/:slug/chapters', () => ({ chapters: server.chapters }))
    .on('GET /stories/:slug/chapters/:number', ({ params }) => {
      const row = server.chapters.find((chapter) => chapter.number === Number(params.number))
      return row
        ? { chapter: chapterBody(row) }
        : apiError(404, 'not_found', 'That chapter could not be found.')
    })
    .on('GET /uploads/:file', ({ params }) =>
      params.file === 'missing.png'
        ? new Response('no', { status: 404 })
        : new Response(new Blob([params.file!.padEnd(params.file === 'big.mp4' ? 50 : 10, 'x')]), {
            status: 200,
            headers: params.file === 'big.mp4' ? { 'Content-Length': String(60 * 1024 * 1024) } : {},
          }),
    )
    .on('POST /reading/reads', ({ body }) => ({
      recorded: (body as { chapterIds: string[] }).chapterIds.length,
    }))
    .on('PUT /reading/progress', () => ({ progress: {}, readingStreak: 1 }))
    .on('GET /reading/highlights', () => ({ highlights: serverHighlights }))
    .on('POST /reading/highlights', ({ body }) => {
      const input = body as { chapterId: string; start: number; end: number; note: string | null }
      const row = server.chapters.find((chapter) => chapter.id === input.chapterId)!
      const text = server.text[row.id] ?? `The text of ${row.title}.`
      const made: SavedHighlight = {
        id: `server-${serverHighlights.length + 1}`,
        storyId: STORY.id,
        chapterId: row.id,
        chapterNumber: row.number,
        chapterTitle: row.title,
        start: input.start,
        end: input.end,
        quote: text.slice(input.start, input.end),
        note: input.note,
        found: true,
        createdAt: LONG_AGO,
        updatedAt: LONG_AGO,
      }
      serverHighlights.push(made)
      return { highlight: made }
    })
    .on('PATCH /reading/highlights/:id', ({ params, body }) => {
      const row = serverHighlights.find((item) => item.id === params.id)
      if (!row) return apiError(404, 'not_found', 'That highlight could not be found.')
      row.note = (body as { note: string | null }).note
      return { highlight: row }
    })
    .on('DELETE /reading/highlights/:id', ({ params }) => {
      serverHighlights = serverHighlights.filter((item) => item.id !== params.id)
      return new Response(null, { status: 204 })
    })
}

/** The reader's highlights as the server has them. */
let serverHighlights: SavedHighlight[] = []

/** Every request fails to reach the server from here on. */
function goUnreachable() {
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('Failed to fetch')
  })
}

beforeEach(async () => {
  server = {
    story: { ...STORY },
    // An author's scheduled chapter is in their list, but never saved.
    chapters: [summary(1), summary(2), summary(3, { publishedAt: null })],
    text: {},
    media: {},
  }
  serverHighlights = []
  serve()
  memory = createMemoryStorage()
  setOfflineStorage(memory)
  setOfflineOwner(OWNER)
  await settle()
})

describe('saving a story', () => {
  it('saves its published chapters without counting them as reads', async () => {
    const record = await saveStoryOffline(STORY.slug)

    expect(record.chapters.map((chapter) => chapter.number)).toEqual([1, 2])
    expect(memory.chapterRows.size).toBe(2)
    expect(record.bytes).toBeGreaterThan(0)

    const fetches = api.calls.filter((call) => call.path.startsWith('/stories'))
    expect(fetches.length).toBe(4)
    for (const call of fetches) expect(call.headers.get('X-Scribe-Offline')).toBe('1')

    expect(getOfflineSnapshot().stories.map((row) => row.storyId)).toEqual([STORY.id])
    expect(getOfflineSnapshot().saving).toEqual({})
  })

  it('refuses a draft', async () => {
    server.story = { ...STORY, status: 'draft', listedAt: null, access: 'beta' }

    await expect(saveStoryOffline(STORY.slug)).rejects.toThrow(/Only published stories/)
    expect(memory.chapterRows.size).toBe(0)
  })

  it(`keeps at most ${MAX_SAVED_STORIES} stories for one account`, async () => {
    for (let index = 0; index < MAX_SAVED_STORIES; index += 1) {
      server.story = { ...STORY, id: `story-${index + 10}`, slug: `story-${index + 10}` }
      await saveStoryOffline(server.story.slug)
    }
    server.story = { ...STORY, id: 'one-too-many', slug: 'one-too-many' }

    await expect(saveStoryOffline('one-too-many')).rejects.toThrow(/Remove one to save another/)
  })

  it('needs a signed-in reader', async () => {
    setOfflineOwner(null)

    await expect(saveStoryOffline(STORY.slug)).rejects.toThrow(/Sign in/)
  })
})

describe('reading the saved copy', () => {
  beforeEach(async () => {
    await saveStoryOffline(STORY.slug)
  })

  it('answers when the server cannot be reached, and queues the read', async () => {
    goUnreachable()

    const story = await stories.getStory(STORY.slug)
    const list = await stories.getChapters(STORY.id)
    const chapter = await stories.getChapter(STORY.id, 2)
    await settle()

    expect(story.title).toBe('The Lamplighter')
    expect(isSavedCopy(story)).toBe(true)
    expect(list.map((row) => row.number)).toEqual([1, 2])
    expect(chapter).toMatchObject({ number: 2, previousNumber: 1, nextNumber: null })
    expect(chapter.content).toBe('The text of Chapter 2.')
    expect(isSavedCopy(chapter)).toBe(true)

    expect(await memory.pending(OWNER)).toMatchObject([
      { kind: 'read', chapterId: 'chapter-2' },
    ])
  })

  it('does not try the network while the browser is offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const before = api.calls.length

    const chapter = await stories.getChapter(STORY.slug, 1)

    expect(chapter.title).toBe('Chapter 1')
    expect(api.calls.length).toBe(before)
  })

  it('serves the live chapter, unmarked, when the server answers', async () => {
    const chapter = await stories.getChapter(STORY.id, 1)

    expect(isSavedCopy(chapter)).toBe(false)
    expect(chapter.likeCount).toBe(4)
  })

  it("lets the server's own answer stand: a 404 is not a reason to show the copy", async () => {
    api.on('GET /stories/:slug/chapters/:number', () =>
      apiError(404, 'not_found', 'That chapter could not be found.'),
    )

    await expect(stories.getChapter(STORY.id, 1)).rejects.toMatchObject({ status: 404 })
  })

  it('says so for a chapter that was never saved', async () => {
    goUnreachable()

    await expect(stories.getChapter(STORY.id, 3)).rejects.toThrow(/isn't saved/)
  })

  it('will not open a copy unchecked for 30 days', async () => {
    const [record] = await memory.stories(OWNER)
    await memory.write({ ...record!, checkedAt: LONG_AGO }, [], [])
    goUnreachable()

    await expect(stories.getChapter(STORY.id, 1)).rejects.toThrow(/has not been checked for 30 days/)
  })

  it('belongs to the account that saved it', async () => {
    setOfflineOwner('someone-else')
    goUnreachable()

    await expect(stories.getStory(STORY.slug)).rejects.toMatchObject({ code: 'network_error' })
  })
})

describe('keeping a copy current', () => {
  beforeEach(async () => {
    await saveStoryOffline(STORY.slug)
    // Due for a check.
    const [record] = await memory.stories(OWNER)
    await memory.write({ ...record!, checkedAt: '2026-11-01T00:00:00.000Z' }, [], [])
  })

  it('fetches new and edited chapters, and deletes withdrawn ones', async () => {
    const edited = '2026-11-20T00:00:00.000Z'
    server.text['chapter-2'] = 'A rewritten second chapter.'
    server.chapters = [
      // Chapter 1 was unpublished; 2 renumbered to 1 and edited; 4 is new.
      summary(2, { number: 1, updatedAt: edited }),
      summary(4, { number: 2 }),
    ]
    const before = api.calls.length

    const outcome = await refreshSavedStories()

    expect(outcome.removed).toEqual([])
    // Chapter 2 was only edited; 4 is the one that is new.
    expect(outcome.added).toEqual([{ title: STORY.title, chapters: 1 }])
    const [record] = await memory.stories(OWNER)
    expect(record!.chapters.map((chapter) => [chapter.id, chapter.number])).toEqual([
      ['chapter-2', 1],
      ['chapter-4', 2],
    ])
    expect([...memory.chapterRows.keys()].sort()).toEqual([
      `${OWNER}:${STORY.id}:chapter-2`,
      `${OWNER}:${STORY.id}:chapter-4`,
    ])
    // Story, list, the two chapters that changed, and the reader's highlights.
    expect(api.calls.length - before).toBe(5)

    goUnreachable()
    const chapter = await stories.getChapter(STORY.id, 1)
    expect(chapter.content).toBe('A rewritten second chapter.')
  })

  it('leaves unchanged chapters alone', async () => {
    const before = api.calls.length

    await refreshSavedStories()

    // Story, list, and the reader's highlights.
    expect(api.calls.length - before).toBe(3)
  })

  it('deletes a story that can no longer be read, and says which', async () => {
    api.on('GET /stories/:slug', () => apiError(404, 'not_found', 'That story could not be found.'))

    const outcome = await refreshSavedStories()

    expect(outcome.removed).toEqual(['The Lamplighter'])
    expect(await memory.stories(OWNER)).toEqual([])
    expect(memory.chapterRows.size).toBe(0)
  })

  it('keeps the copy when the server cannot be reached', async () => {
    goUnreachable()

    const outcome = await refreshSavedStories()

    expect(outcome.removed).toEqual([])
    expect(memory.chapterRows.size).toBe(2)
  })
})

describe('what happened offline', () => {
  beforeEach(async () => {
    await saveStoryOffline(STORY.slug)
  })

  it('sends queued reads and the latest place once online', async () => {
    goUnreachable()
    await stories.getChapter(STORY.id, 1)
    await stories.getChapter(STORY.id, 2)
    await rememberPosition(STORY.id, { id: 'chapter-1', number: 1 }, 40, { unsent: true })
    await rememberPosition(STORY.id, { id: 'chapter-2', number: 2 }, 12, { unsent: true })
    await settle()

    serve()
    await flushPending()

    const [reads] = api.callsTo('POST /reading/reads')
    expect((reads!.body as { chapterIds: string[] }).chapterIds.sort()).toEqual([
      'chapter-1',
      'chapter-2',
    ])
    expect(api.callsTo('PUT /reading/progress').map((call) => call.body)).toEqual([
      { storyId: STORY.id, chapterId: 'chapter-2', offset: 12 },
    ])
    expect(await memory.pending(OWNER)).toEqual([])

    // The place is kept on the device for the Offline shelf, too.
    const [record] = await memory.stories(OWNER)
    expect(record!.position).toMatchObject({ chapterNumber: 2, offset: 12 })
  })

  it('keeps the queue when the server still cannot be reached', async () => {
    await rememberPosition(STORY.id, { id: 'chapter-1', number: 1 }, 40, { unsent: true })
    goUnreachable()

    await flushPending()

    expect(await memory.pending(OWNER)).toHaveLength(1)
  })

  it('drops work the server refuses for good', async () => {
    await rememberPosition(STORY.id, { id: 'chapter-1', number: 1 }, 40, { unsent: true })
    api.on('PUT /reading/progress', () => apiError(404, 'not_found', 'Gone.'))

    await flushPending()

    expect(await memory.pending(OWNER)).toEqual([])
  })
})

describe('signing out', () => {
  it("deletes the account's copies and its queue, and nobody else's", async () => {
    await saveStoryOffline(STORY.slug)
    await rememberPosition(STORY.id, { id: 'chapter-1', number: 1 }, 40, { unsent: true })
    setOfflineOwner('other-reader')
    await settle()
    await saveStoryOffline(STORY.slug)
    setOfflineOwner(OWNER)
    await settle()

    await forgetSavedStories()

    expect(await memory.stories(OWNER)).toEqual([])
    expect(await memory.pending(OWNER)).toEqual([])
    expect(await memory.stories('other-reader')).toHaveLength(1)
    expect(memory.chapterRows.size).toBe(2)
    expect(getOfflineSnapshot().stories).toEqual([])
  })
})

describe('highlights and notes offline', () => {
  const OFFLINE_TEXT = 'The text of Chapter 1.'

  beforeEach(async () => {
    await saveStoryOffline(STORY.slug)
  })

  it('keeps the reader\'s existing highlights with the copy', async () => {
    serverHighlights = [
      {
        id: 'server-0', storyId: STORY.id, chapterId: 'chapter-1', chapterNumber: 1,
        chapterTitle: 'Chapter 1', start: 0, end: 3, quote: 'The', note: 'hi', found: true,
        createdAt: LONG_AGO, updatedAt: LONG_AGO,
      },
    ]
    await saveStoryOffline(STORY.slug)
    goUnreachable()

    expect((await highlightsApi.listHighlights(STORY.id)).map((item) => item.id)).toEqual(['server-0'])
  })

  it('makes a highlight with no connection, and sends it once back', async () => {
    goUnreachable()
    const made = await highlightsApi.createHighlight({ chapterId: 'chapter-1', start: 4, end: 8, note: ' a thought ' })

    expect(made).toMatchObject({ quote: 'text', note: 'a thought', chapterNumber: 1, found: true })
    expect(made.id).toMatch(/^local-/)
    expect((await highlightsApi.listHighlights(STORY.id)).map((item) => item.id)).toEqual([made.id])

    serve()
    await flushPending()

    const [sent] = api.callsTo('POST /reading/highlights')
    expect(sent!.body).toEqual({ chapterId: 'chapter-1', start: 4, end: 8, note: 'a thought' })
    expect(await memory.pending(OWNER)).toEqual([])
    const [row] = await memory.highlights(OWNER)
    expect(row!.items.map((item) => item.id)).toEqual(['server-1'])
  })

  it('folds a later note into the create, and cancels a create that is deleted', async () => {
    goUnreachable()
    const first = await highlightsApi.createHighlight({ chapterId: 'chapter-1', start: 0, end: 3 })
    await highlightsApi.updateHighlightNote(first.id, 'later')
    const second = await highlightsApi.createHighlight({ chapterId: 'chapter-1', start: 4, end: 8 })
    await highlightsApi.deleteHighlight(second.id)

    const queued = await memory.pending(OWNER)
    expect(queued).toHaveLength(1)
    expect(queued[0]!.highlight).toMatchObject({ op: 'create', start: 0, end: 3, note: 'later' })
  })

  it('treats the same span twice as one highlight', async () => {
    goUnreachable()
    const first = await highlightsApi.createHighlight({ chapterId: 'chapter-1', start: 0, end: 3 })
    const again = await highlightsApi.createHighlight({ chapterId: 'chapter-1', start: 0, end: 3 })

    expect(again.id).toBe(first.id)
    expect(await memory.pending(OWNER)).toHaveLength(1)
  })

  it('refuses what the server would: blank, out of range, and unsaved chapters', async () => {
    goUnreachable()
    await expect(
      highlightsApi.createHighlight({ chapterId: 'chapter-1', start: 3, end: 4 }),
    ).rejects.toThrow(/not in this chapter/)
    await expect(
      highlightsApi.createHighlight({ chapterId: 'chapter-1', start: 0, end: OFFLINE_TEXT.length + 5 }),
    ).rejects.toThrow(/not in this chapter/)
    await expect(
      highlightsApi.createHighlight({ chapterId: 'nope', start: 0, end: 3 }),
    ).rejects.toThrow(/isn't saved/)
  })

  it('changes a note and removes a highlight the server already has', async () => {
    serverHighlights = [
      {
        id: 'server-0', storyId: STORY.id, chapterId: 'chapter-1', chapterNumber: 1,
        chapterTitle: 'Chapter 1', start: 0, end: 3, quote: 'The', note: null, found: true,
        createdAt: LONG_AGO, updatedAt: LONG_AGO,
      },
      {
        id: 'server-9', storyId: STORY.id, chapterId: 'chapter-1', chapterNumber: 1,
        chapterTitle: 'Chapter 1', start: 4, end: 8, quote: 'text', note: null, found: true,
        createdAt: LONG_AGO, updatedAt: LONG_AGO,
      },
    ]
    await saveStoryOffline(STORY.slug)
    goUnreachable()

    await highlightsApi.updateHighlightNote('server-0', 'note A')
    await highlightsApi.updateHighlightNote('server-0', 'note B')
    await highlightsApi.deleteHighlight('server-9')
    expect((await highlightsApi.listHighlights(STORY.id)).map((item) => [item.id, item.note])).toEqual([
      ['server-0', 'note B'],
    ])

    serve()
    await flushPending()

    expect(api.callsTo('PATCH /reading/highlights/:id').map((call) => call.body)).toEqual([
      { note: 'note B' },
    ])
    expect(api.callsTo('DELETE /reading/highlights/:id')).toHaveLength(1)
    expect(await memory.pending(OWNER)).toEqual([])
  })

  it('moves a highlight to where the passage went, and drops one whose passage is gone', async () => {
    goUnreachable()
    await highlightsApi.createHighlight({ chapterId: 'chapter-1', start: 4, end: 8 })
    await highlightsApi.createHighlight({ chapterId: 'chapter-1', start: 9, end: 11 })

    // The author put a sentence in front, and rewrote "of".
    server.text['chapter-1'] = 'Newly added. The text oh Chapter 1.'
    serve()
    const outcome = await flushPending()

    expect(outcome.lostHighlights).toBe(1)
    expect(api.callsTo('POST /reading/highlights').map((call) => call.body)).toEqual([
      { chapterId: 'chapter-1', start: 17, end: 21, note: null },
    ])
    expect(await memory.pending(OWNER)).toEqual([])
    const [row] = await memory.highlights(OWNER)
    expect(row!.items.map((item) => item.quote)).toEqual(['text'])
  })

  it('keeps the queue while the server cannot be reached', async () => {
    goUnreachable()
    await highlightsApi.createHighlight({ chapterId: 'chapter-1', start: 0, end: 3 })

    await flushPending()

    expect(await memory.pending(OWNER)).toHaveLength(1)
  })

  it('does not look at any copy for a story that was never saved', async () => {
    goUnreachable()
    await expect(highlightsApi.listHighlights('some-other-story')).rejects.toThrow()
  })
})

describe('pictures, audio and video', () => {
  const picture = (id: string, file: string, type: ChapterMedia['type'] = 'IMAGE'): ChapterMedia => ({
    id,
    type,
    url: `/uploads/${file}`,
    displayOrder: 0,
  })

  it('keeps each file a chapter uses once, and not links', async () => {
    server.media['chapter-1'] = [
      picture('m1', 'a.png'),
      picture('m2', 'b.mp3', 'AUDIO'),
      { id: 'm3', type: 'LINK', url: 'https://example.com/x', displayOrder: 2 },
    ]
    server.media['chapter-2'] = [picture('m4', 'a.png')]
    serve()

    const record = await saveStoryOffline(STORY.slug)

    const rows = await memory.media(OWNER, STORY.id)
    expect(rows.map((row) => row.url).sort()).toEqual(['/uploads/a.png', '/uploads/b.mp3'])
    expect(api.callsTo('GET /uploads/a.png')).toHaveLength(1)
    const kept = await memory.media(OWNER, STORY.id)
    expect(record.mediaBytes).toBe(kept.reduce((sum, row) => sum + row.blob.size, 0))
    expect(record.mediaBytes).toBeGreaterThan(0)
    expect(record.mediaSkipped).toBe(0)
    expect(record.bytes).toBeGreaterThan(record.mediaBytes!)
    const blobs = await savedMediaBlobs({ owner: OWNER, storage: memory }, STORY.id)
    expect(blobs.get('/uploads/a.png')).toBeInstanceOf(Blob)
  })

  it('saves the story anyway when a file is missing or too large', async () => {
    server.media['chapter-1'] = [
      picture('m1', 'missing.png'),
      picture('m2', 'big.mp4', 'VIDEO'),
      picture('m3', 'ok.png'),
    ]
    serve()

    const record = await saveStoryOffline(STORY.slug)

    expect(record.chapters).toHaveLength(2)
    expect(record.mediaSkipped).toBe(2)
    expect((await memory.media(OWNER, STORY.id)).map((row) => row.url)).toEqual(['/uploads/ok.png'])
  })

  it('fetches a file added later and deletes one no chapter uses any more', async () => {
    server.media['chapter-1'] = [picture('m1', 'a.png')]
    serve()
    await saveStoryOffline(STORY.slug)

    server.media['chapter-1'] = [picture('m2', 'b.png')]
    server.chapters = server.chapters.map((row) =>
      row.id === 'chapter-1' ? { ...row, updatedAt: '2026-06-01T00:00:00.000Z' } : row,
    )
    serve()
    await refreshSavedStories({ reconnected: true })
    // The check is skipped when the copy was checked a moment ago.
    const [saved] = await memory.stories(OWNER)
    await memory.write({ ...saved!, checkedAt: LONG_AGO }, [], [])
    await refreshSavedStories({ reconnected: true })

    expect((await memory.media(OWNER, STORY.id)).map((row) => row.url)).toEqual(['/uploads/b.png'])
  })

  it('is deleted with the story', async () => {
    server.media['chapter-1'] = [picture('m1', 'a.png')]
    serve()
    await saveStoryOffline(STORY.slug)

    await removeSavedStory(STORY.id)

    expect(await memory.media(OWNER, STORY.id)).toEqual([])
  })
})

describe('other accounts on a shared browser', () => {
  it('lists them by count and size only, and removes one without touching the signed-in account', async () => {
    await saveStoryOffline(STORY.slug)
    // A previous reader whose session expired rather than signing out.
    await memory.write(
      {
        key: 'old-reader:story-9',
        owner: 'old-reader',
        storyId: 'story-9',
        slug: 'nine',
        story: { ...STORY, id: 'story-9', title: 'Private Title' },
        chapters: [],
        sizes: {},
        bytes: 1234,
        savedAt: LONG_AGO,
        checkedAt: LONG_AGO,
        position: null,
      },
      [],
      [],
    )
    await memory.putPending({
      key: 'old-reader:read:c9',
      owner: 'old-reader',
      kind: 'read',
      storyId: 'story-9',
      chapterId: 'c9',
      offset: 0,
      at: LONG_AGO,
    })
    setOfflineOwner(null)
    setOfflineOwner(OWNER)
    await settle()

    const { others, stories: mine } = getOfflineSnapshot()
    expect(others).toEqual([{ owner: 'old-reader', stories: 1, bytes: 1234 }])
    expect(JSON.stringify(others)).not.toContain('Private Title')
    expect(mine).toHaveLength(1)

    await removeOtherAccountCopies(OWNER)
    expect(getOfflineSnapshot().stories).toHaveLength(1)

    await removeOtherAccountCopies('old-reader')

    expect(getOfflineSnapshot().others).toEqual([])
    expect(await memory.stories('old-reader')).toEqual([])
    expect(await memory.pending('old-reader')).toEqual([])
    expect(getOfflineSnapshot().stories).toHaveLength(1)
  })
})
