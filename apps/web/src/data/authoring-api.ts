/**
 * The author's own stories and chapters: everything that writes.
 *
 * `stories-api.ts` is the reader's half — discovery, one story, chapters as
 * summaries. This module talks to `/api/author`, which needs a session and
 * addresses stories and chapters by id rather than by slug, because those are
 * the ids the editor already holds.
 *
 * Every call here can 403 (`ApiError.status === 403`) when the story is not
 * the caller's, which is the API refusing rather than the request failing —
 * show its message, do not retry.
 */

import { request } from '../lib/api-client'
import type { Story, StoryPage } from '../types/stories'

/**
 * A chapter as its author sees it: the body included, published or not.
 *
 * Wider than `ChapterSummary` in `types/stories.ts` — the reader's chapter
 * list deliberately omits the prose so it costs one query — and narrower than
 * the reader's `Chapter`, which carries prev/next links only a reader needs.
 */
export interface AuthoredChapter {
  id: string
  storyId: string
  number: number
  title: string
  content: string
  wordCount: number
  publishedAt: string | null
  /** When a draft is set to go live by itself; null when it is not. */
  scheduledAt: string | null
  createdAt: string
  updatedAt: string
  /**
   * The chapter's attachments, so the editor can show what is attached
   * without a request per chapter.
   */
  multimedia: AuthoredMedia[]
}

export interface AuthoredMedia {
  id: string
  chapterId: string
  type: 'IMAGE' | 'AUDIO' | 'VIDEO' | 'LINK'
  url: string
  displayOrder: number
}

export interface StoryDraft {
  title: string
  description?: string
  coverUrl?: string
  /** Replaces the story's whole genre set; omit to leave it alone. */
  genreIds?: string[]
  kidsAppropriate?: boolean
  isCompleted?: boolean
  /** Whether readers may make quote cards from the story. */
  quoteCards?: boolean
}

/* Stories ---------------------------------------------------------------- */

/** The caller's own stories, drafts included. */
export function listMyStories(page = 1, limit = 48): Promise<StoryPage> {
  return request<StoryPage>('/author/stories', {
    query: { page: String(page), limit: String(limit) },
  })
}

export async function createStory(draft: StoryDraft): Promise<Story> {
  const { story } = await request<{ story: Story }>('/author/stories', {
    method: 'POST',
    body: draft,
  })
  return story
}

export async function updateStory(
  storyId: string,
  draft: Partial<StoryDraft>,
): Promise<Story> {
  const { story } = await request<{ story: Story }>(
    `/author/stories/${storyId}`,
    { method: 'PATCH', body: draft },
  )
  return story
}

export function deleteStory(storyId: string): Promise<void> {
  return request<void>(`/author/stories/${storyId}`, {
    method: 'DELETE',
  })
}

/**
 * Lists the story publicly. The API refuses if nothing in it is published yet,
 * so publish the chapters first — see `publishChapter`.
 */
export async function publishStory(storyId: string): Promise<Story> {
  const { story } = await request<{ story: Story }>(
    `/author/stories/${storyId}/publish`,
    { method: 'POST' },
  )
  return story
}

export async function unpublishStory(storyId: string): Promise<Story> {
  const { story } = await request<{ story: Story }>(
    `/author/stories/${storyId}/unpublish`,
    { method: 'POST' },
  )
  return story
}

/* Chapters --------------------------------------------------------------- */

/** Every chapter of one of the caller's stories, bodies included. */
export async function listMyChapters(
  storyId: string,
): Promise<AuthoredChapter[]> {
  const { chapters } = await request<{ chapters: AuthoredChapter[] }>(
    `/author/stories/${storyId}/chapters`,
  )
  return chapters
}

/** Appends an unpublished chapter after the last one. */
export async function createChapter(
  storyId: string,
  chapter: { title: string; content?: string },
): Promise<AuthoredChapter> {
  const { chapter: created } = await request<{ chapter: AuthoredChapter }>(
    `/author/stories/${storyId}/chapters`,
    { method: 'POST', body: chapter },
  )
  return created
}

export async function updateChapter(
  chapterId: string,
  patch: { title?: string; content?: string },
): Promise<AuthoredChapter> {
  const { chapter } = await request<{ chapter: AuthoredChapter }>(
    `/author/chapters/${chapterId}`,
    { method: 'PATCH', body: patch },
  )
  return chapter
}

/** Returns what is left, renumbered — the delete closes the gap it leaves. */
export async function deleteChapter(
  chapterId: string,
): Promise<AuthoredChapter[]> {
  const { chapters } = await request<{ chapters: AuthoredChapter[] }>(
    `/author/chapters/${chapterId}`,
    { method: 'DELETE' },
  )
  return chapters
}

/** `chapterIds` must list every chapter of the story exactly once. */
export async function reorderChapters(
  storyId: string,
  chapterIds: string[],
): Promise<AuthoredChapter[]> {
  const { chapters } = await request<{ chapters: AuthoredChapter[] }>(
    `/author/stories/${storyId}/chapters/reorder`,
    { method: 'POST', body: { chapterIds } },
  )
  return chapters
}

export async function publishChapter(
  chapterId: string,
): Promise<AuthoredChapter> {
  const { chapter } = await request<{ chapter: AuthoredChapter }>(
    `/author/chapters/${chapterId}/publish`,
    { method: 'POST' },
  )
  return chapter
}

/** Sets a draft chapter to go live by itself at `at` (ISO with offset). */
export async function scheduleChapter(
  chapterId: string,
  at: string,
): Promise<AuthoredChapter> {
  const { chapter } = await request<{ chapter: AuthoredChapter }>(
    `/author/chapters/${chapterId}/schedule`,
    { method: 'PUT', body: { at } },
  )
  return chapter
}

/** Takes the schedule off; the chapter stays a draft. */
export async function unscheduleChapter(
  chapterId: string,
): Promise<AuthoredChapter> {
  const { chapter } = await request<{ chapter: AuthoredChapter }>(
    `/author/chapters/${chapterId}/schedule`,
    { method: 'DELETE' },
  )
  return chapter
}

export async function unpublishChapter(
  chapterId: string,
): Promise<AuthoredChapter> {
  const { chapter } = await request<{ chapter: AuthoredChapter }>(
    `/author/chapters/${chapterId}/unpublish`,
    { method: 'POST' },
  )
  return chapter
}

/* Version history -------------------------------------------------------- */

/** An earlier version of a chapter, as the history list shows it. */
export interface ChapterRevisionSummary {
  id: string
  title: string
  wordCount: number
  /** When a later save replaced it. */
  replacedAt: string
}

export interface ChapterRevision extends ChapterRevisionSummary {
  content: string
}

/** Newest first. The API keeps a bounded number, so there are no pages. */
export async function listChapterRevisions(
  chapterId: string,
): Promise<ChapterRevisionSummary[]> {
  const { revisions } = await request<{ revisions: ChapterRevisionSummary[] }>(
    `/author/chapters/${chapterId}/revisions`,
  )
  return revisions
}

export async function getChapterRevision(
  chapterId: string,
  revisionId: string,
): Promise<ChapterRevision> {
  const { revision } = await request<{ revision: ChapterRevision }>(
    `/author/chapters/${chapterId}/revisions/${revisionId}`,
  )
  return revision
}

/** Puts a version back. What it replaces is kept as a version too. */
export async function restoreChapterRevision(
  chapterId: string,
  revisionId: string,
): Promise<AuthoredChapter> {
  const { chapter } = await request<{ chapter: AuthoredChapter }>(
    `/author/chapters/${chapterId}/revisions/${revisionId}/restore`,
    { method: 'POST' },
  )
  return chapter
}

/* Multimedia ------------------------------------------------------------- */

export async function addMultimedia(
  chapterId: string,
  media: { type: AuthoredMedia['type']; url: string; displayOrder?: number },
): Promise<AuthoredMedia> {
  const { multimedia } = await request<{ multimedia: AuthoredMedia }>(
    `/author/chapters/${chapterId}/multimedia`,
    { method: 'POST', body: media },
  )
  return multimedia
}

export function removeMultimedia(mediaId: string): Promise<void> {
  return request<void>(`/author/multimedia/${mediaId}`, {
    method: 'DELETE',
  })
}
