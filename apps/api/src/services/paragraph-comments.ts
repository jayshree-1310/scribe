/**
 * Public comments on one paragraph of a chapter.
 *
 * A paragraph thread is an ordinary `engagement.Comment` -- replies, likes,
 * reports, moderation, notifications and rate limits all come with it -- that
 * also carries `paragraphStart` and `paragraphText`: where its paragraph's
 * line began in the chapter and what the line said. This module owns the two
 * things that makes new: what counts as a paragraph, and finding one again
 * after the author has edited the chapter.
 *
 * **A paragraph is one rendered line of prose.** The web renderer
 * (`apps/web/src/lib/chapter-markdown.tsx`) draws each non-blank line of a
 * prose run as its own block -- a paragraph, a list item or a block quote --
 * and headings are lines too, so a heading takes comments like any other;
 * only attachment tokens do not. The
 * rules in `commentableParagraphs` mirror the renderer's line for line, and
 * `apps/web/src/lib/chapter-paragraphs.ts` is the client's copy; the two must
 * agree on where every paragraph starts, since that offset is what the reader
 * posts and what the counts are keyed by.
 *
 * **Anchored on the text**, as highlights are (`services/highlights.ts`),
 * because authors edit chapters after readers have commented. Every read
 * re-finds each thread's line: at its stored offset if it is still there, else
 * the identical line nearest it, else -- unlike a highlight -- the most
 * similar line, if one is similar enough. A highlight is a few exact words and
 * a near match would paint a note over a sentence that now means something
 * else; a paragraph is long enough that a typo fix should not orphan its
 * conversation, and a rewrite still falls well under the bar. A thread whose
 * paragraph is gone is kept, and shown again if the paragraph comes back.
 */

import { blockedIds } from "./blocks.js";
import { db } from "../prisma/db.js";
import { HttpError } from "../lib/http-error.js";
import { findVisibleChapterText } from "./stories.js";

const CHAPTER_NOT_FOUND = "That chapter could not be found.";

/* Paragraphs ------------------------------------------------------------- */

export interface Paragraph {
  /** Where the line begins in `chapter.content`. */
  start: number;
  end: number;
  /** The line as written, trailing whitespace removed. */
  text: string;
}

/** A run that is nothing but an attachment token renders as the attachment. */
const MEDIA_TOKEN = /^\[media:[\w-]+\]$/;

/**
 * Every line of the chapter a reader can comment on, in reading order.
 *
 * Runs are split on blank lines and trimmed, exactly as the web's
 * `paragraphsOf` does; a run that is only a media token is an attachment;
 * within a run each non-blank line is a block, headings included. A heading's
 * text keeps its `# ` marker, as every line keeps its own.
 */
export function commentableParagraphs(content: string): Paragraph[] {
  const runs: Array<{ start: number; end: number }> = [];
  let runStart = 0;
  for (const separator of content.matchAll(/\n{2,}/g)) {
    runs.push({ start: runStart, end: separator.index });
    runStart = separator.index + separator[0].length;
  }
  runs.push({ start: runStart, end: content.length });

  const paragraphs: Paragraph[] = [];
  for (const run of runs) {
    const raw = content.slice(run.start, run.end);
    const trimmed = raw.trim();
    if (trimmed.length === 0 || MEDIA_TOKEN.test(trimmed)) continue;

    let offset = run.start + (raw.length - raw.trimStart().length);
    for (const rawLine of trimmed.split("\n")) {
      const line = rawLine.trimEnd();
      if (line.trim().length > 0) {
        paragraphs.push({ start: offset, end: offset + line.length, text: line });
      }
      offset += rawLine.length + 1;
    }
  }
  return paragraphs;
}

/* Anchoring -------------------------------------------------------------- */

/** Below this many words a line is too short to match on anything but itself. */
const FUZZY_MIN_WORDS = 5;

/** How alike two lines' words must be for one to stand in for the other. */
const FUZZY_THRESHOLD = 0.6;

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0);
}

/**
 * Longest line, in words, that is matched by likeness. A longer one is found
 * only if it has not changed: no paragraph a person wrote is this long.
 */
const FUZZY_MAX_WORDS = 2_000;

/**
 * How much fuzzy matching one request may do, counted in paragraphs looked at
 * plus distinct words compared. Anchoring runs on the event loop, and both the
 * chapter and the stored lines are whatever a member wrote, so without a
 * ceiling one anonymous read can stop the whole process. Past it, a thread
 * whose line was edited reads as unanchored; unchanged lines are still found.
 */
const FUZZY_BUDGET = 5_000_000;

export interface FuzzyBudget {
  left: number;
}

export function fuzzyBudget(): FuzzyBudget {
  return { left: FUZZY_BUDGET };
}

interface WordBag {
  total: number;
  counts: Map<string, number>;
}

function wordBag(text: string): WordBag {
  const words = wordsOf(text);
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  return { total: words.length, counts };
}

/** The Dice coefficient of two lines' words, counted with repeats. */
function similarity(a: WordBag, b: WordBag): number {
  let shared = 0;
  for (const [word, count] of b.counts) {
    shared += Math.min(count, a.counts.get(word) ?? 0);
  }
  return (2 * shared) / (a.total + b.total);
}

/**
 * Finds stored lines in one chapter's paragraphs. Given a thread's line and
 * where it began, the start of the current paragraph that is it, or null when
 * none is any more.
 *
 * Built once per chapter, so that what depends only on the chapter -- the
 * lookups and each paragraph's words -- is not redone for every thread.
 */
export function paragraphAnchorer(
  paragraphs: readonly Paragraph[],
  budget: FuzzyBudget = fuzzyBudget(),
): (text: string, start: number) => number | null {
  const byStart = new Map<number, Paragraph>();
  const byText = new Map<string, Paragraph[]>();
  for (const paragraph of paragraphs) {
    byStart.set(paragraph.start, paragraph);
    const same = byText.get(paragraph.text);
    if (same) same.push(paragraph);
    else byText.set(paragraph.text, [paragraph]);
  }
  const bags = new Map<string, WordBag>();

  return (text, start) => {
    if (byStart.get(start)?.text === text) return start;

    const nearest = (candidates: readonly Paragraph[]): Paragraph | undefined =>
      candidates.reduce<Paragraph | undefined>(
        (best, paragraph) =>
          best === undefined ||
          Math.abs(paragraph.start - start) < Math.abs(best.start - start)
            ? paragraph
            : best,
        undefined,
      );

    const exact = nearest(byText.get(text) ?? []);
    if (exact) return exact.start;

    if (budget.left <= 0) return null;
    const stored = wordBag(text);
    budget.left -= stored.total;
    if (stored.total < FUZZY_MIN_WORDS || stored.total > FUZZY_MAX_WORDS) return null;

    let bestScore = FUZZY_THRESHOLD;
    let best: Paragraph[] = [];
    for (const paragraph of paragraphs) {
      // A search cut short could settle on the wrong line, so it gives none.
      if (budget.left <= 0) return null;
      budget.left -= 1;

      let candidate = bags.get(paragraph.text);
      if (!candidate) {
        candidate = wordBag(paragraph.text);
        budget.left -= candidate.total;
        bags.set(paragraph.text, candidate);
      }
      if (candidate.total < FUZZY_MIN_WORDS) continue;
      // Even if every word of the shorter line were shared, lines this
      // different in length could not reach the threshold.
      const most =
        (2 * Math.min(stored.total, candidate.total)) / (stored.total + candidate.total);
      if (most < bestScore) continue;

      budget.left -= candidate.counts.size;
      const score = similarity(stored, candidate);
      if (score > bestScore) {
        bestScore = score;
        best = [paragraph];
      } else if (score === bestScore && best.length > 0) {
        best.push(paragraph);
      }
    }
    return nearest(best)?.start ?? null;
  };
}

/** One line found once; see `paragraphAnchorer` for many in the same chapter. */
export function anchorParagraph(
  paragraphs: readonly Paragraph[],
  text: string,
  start: number,
): number | null {
  return paragraphAnchorer(paragraphs)(text, start);
}

/* Reads ------------------------------------------------------------------ */

interface ThreadRow {
  id: string;
  paragraphStart: number | null;
  paragraphText: string | null;
}

/**
 * The chapter's visible paragraph threads, each with where its paragraph is
 * now (null when it is gone). One anchoring pass per distinct stored line,
 * since a busy paragraph has many threads and they all stored the same one.
 */
async function anchoredThreads(
  chapterId: string,
  content: string,
  blocked: string[],
): Promise<Map<string, number | null>> {
  const rows: (ThreadRow & { userId: string })[] = await db.orm.engagement.Comment.select(
    "id",
    "userId",
    "paragraphStart",
    "paragraphText",
  )
    .where((row) => row.chapterId.eq(chapterId))
    .where((row) => row.parentId.isNull())
    .where((row) => row.paragraphStart.isNotNull())
    // Hidden by a moderator is gone, as everywhere else comments are read.
    .where((row) => row.hiddenAt.isNull())
    .all();

  const anchor = paragraphAnchorer(commentableParagraphs(content));
  const memo = new Map<string, number | null>();
  const anchored = new Map<string, number | null>();

  for (const row of rows) {
    if (blocked.includes(row.userId)) continue;
    if (row.paragraphStart === null || row.paragraphText === null) continue;
    const key = `${row.paragraphStart}\u0000${row.paragraphText}`;
    if (!memo.has(key)) {
      memo.set(key, anchor(row.paragraphText, row.paragraphStart));
    }
    anchored.set(row.id, memo.get(key) ?? null);
  }
  return anchored;
}

/** The chapter's text, if the caller may read it, or a 404. */
async function readableContent(
  chapterId: string,
  viewerId: string | null,
): Promise<string> {
  const chapter = await findVisibleChapterText(chapterId, viewerId);
  if (!chapter) throw HttpError.notFound(CHAPTER_NOT_FOUND);
  return chapter.content;
}

/**
 * The paragraph threads on the paragraph that now starts at `start`, for the
 * comment list to page through. Empty when there are none.
 */
export async function threadIdsOnParagraph(
  chapterId: string,
  viewerId: string | null,
  start: number,
): Promise<string[]> {
  const content = await readableContent(chapterId, viewerId);
  const anchored = await anchoredThreads(chapterId, content, await blockedIds(viewerId));
  return [...anchored].flatMap(([id, at]) => (at === start ? [id] : []));
}

/** The paragraph a new thread is being posted on, or null when none starts there. */
export async function paragraphForPost(
  chapterId: string,
  viewerId: string,
  start: number,
): Promise<Paragraph | null> {
  const content = await readableContent(chapterId, viewerId);
  return commentableParagraphs(content).find((paragraph) => paragraph.start === start) ?? null;
}

export interface ParagraphCount {
  /** The paragraph's start in the chapter as it is now. */
  start: number;
  /** Visible comments on it: threads and their visible replies. */
  count: number;
}

export interface ParagraphCommentSummary {
  /** Only paragraphs with at least one comment, in reading order. */
  paragraphs: ParagraphCount[];
  /**
   * Where the comment named by `focus` sits now -- a thread, or a reply's
   * thread -- so a link to it can open its paragraph. Null when none was
   * asked for, or it is not a paragraph comment shown in this chapter.
   */
  focus: number | null;
}

/**
 * How many comments each paragraph of a chapter has, which is what the reader
 * draws its paragraph markers from. Counts only: the threads themselves are
 * listed one paragraph at a time, when a reader opens one.
 */
export async function paragraphCommentSummary(
  chapterId: string,
  viewerId: string | null,
  focusCommentId?: string,
): Promise<ParagraphCommentSummary> {
  const content = await readableContent(chapterId, viewerId);
  const blocked = await blockedIds(viewerId);
  const anchored = await anchoredThreads(chapterId, content, blocked);

  const threadIds = [...anchored.keys()];
  const replies = new Map<string, number>();
  if (threadIds.length > 0) {
    let visible = db.orm.engagement.Comment.where((row) => row.parentId.in(threadIds))
      .where((row) => row.hiddenAt.isNull());
    if (blocked.length > 0) visible = visible.where((row) => row.userId.notIn(blocked));
    const grouped = await visible
      .groupBy("parentId")
      .aggregate((aggregate) => ({ total: aggregate.count() }));
    for (const group of grouped) {
      if (group.parentId !== null) replies.set(group.parentId, group.total);
    }
  }

  const counts = new Map<number, number>();
  for (const [id, start] of anchored) {
    if (start === null) continue;
    counts.set(start, (counts.get(start) ?? 0) + 1 + (replies.get(id) ?? 0));
  }

  let focus: number | null = null;
  if (focusCommentId !== undefined) {
    focus = anchored.get(focusCommentId) ?? null;
    if (focus === null && !anchored.has(focusCommentId)) {
      const reply = await db.orm.engagement.Comment.select("parentId")
        .where((row) => row.id.eq(focusCommentId))
        .where((row) => row.hiddenAt.isNull())
        .first();
      if (reply?.parentId) focus = anchored.get(reply.parentId) ?? null;
    }
  }

  return {
    paragraphs: [...counts]
      .map(([start, count]) => ({ start, count }))
      .sort((a, b) => a.start - b.start),
    focus,
  };
}

/* The author's view ------------------------------------------------------ */

/** Most paragraphs the author's view lists. */
const DISCUSSED_PARAGRAPHS = 10;

/** Longest quote of a paragraph the author's view carries. */
const DISCUSSED_QUOTE = 240;

export interface DiscussedParagraph {
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  /** The paragraph as it reads now, cut to a sensible length. */
  quote: string;
  /** Visible comments on it: threads and their replies. */
  comments: number;
  /** Distinct people who wrote them. */
  people: number;
}

/**
 * Which paragraphs of a story have the most conversation on them, most first.
 *
 * All-time, as the highlight summary is. Threads are re-anchored against each
 * chapter's current text exactly as readers see them, so two threads that
 * started on the same line count together and a rewritten-away paragraph is
 * left out: there is nothing to point at. Hidden comments are not counted.
 * The caller checks that the author wrote `storyId`.
 */
function shorten(text: string): string {
  return text.length > DISCUSSED_QUOTE ? `${text.slice(0, DISCUSSED_QUOTE).trimEnd()}…` : text;
}

export async function discussedParagraphs(storyId: string): Promise<DiscussedParagraph[]> {
  const threads = await db.orm.engagement.Comment.select(
    "id",
    "userId",
    "chapterId",
    "paragraphStart",
    "paragraphText",
  )
    .where((row) => row.storyId.eq(storyId))
    .where((row) => row.parentId.isNull())
    .where((row) => row.paragraphStart.isNotNull())
    .where((row) => row.hiddenAt.isNull())
    .all();
  if (threads.length === 0) return [];

  const chapterIds = [...new Set(threads.flatMap((row) => (row.chapterId ? [row.chapterId] : [])))];
  const [chapters, replies] = await Promise.all([
    db.orm.content.Chapter.select("id", "chapterNumber", "title", "content")
      .where((chapter) => chapter.id.in(chapterIds))
      .all(),
    db.orm.engagement.Comment.select("parentId", "userId")
      .where((row) => row.parentId.in(threads.map((thread) => thread.id)))
      .where((row) => row.hiddenAt.isNull())
      .all(),
  ]);
  const chapterById = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  const parsed = new Map(
    chapters.map((chapter) => [chapter.id, commentableParagraphs(chapter.content)]),
  );

  // One budget for the whole story, and each distinct line anchored once.
  const budget = fuzzyBudget();
  const anchors = new Map(
    [...parsed].map(([id, paragraphs]) => [id, paragraphAnchorer(paragraphs, budget)]),
  );
  const found = new Map<string, number | null>();

  const repliesOf = new Map<string, string[]>();
  for (const reply of replies) {
    if (reply.parentId === null) continue;
    repliesOf.set(reply.parentId, [...(repliesOf.get(reply.parentId) ?? []), reply.userId]);
  }

  const byParagraph = new Map<
    string,
    { chapterId: string; start: number; comments: number; people: Set<string> }
  >();
  for (const thread of threads) {
    if (!thread.chapterId || thread.paragraphStart === null || thread.paragraphText === null) {
      continue;
    }
    const anchor = anchors.get(thread.chapterId);
    if (!anchor) continue;
    const line = `${thread.chapterId}\u0000${thread.paragraphStart}\u0000${thread.paragraphText}`;
    let start = found.get(line);
    if (start === undefined) {
      start = anchor(thread.paragraphText, thread.paragraphStart);
      found.set(line, start);
    }
    if (start === null) continue;

    const key = `${thread.chapterId}:${start}`;
    const entry = byParagraph.get(key) ?? {
      chapterId: thread.chapterId,
      start,
      comments: 0,
      people: new Set<string>(),
    };
    const answers = repliesOf.get(thread.id) ?? [];
    entry.comments += 1 + answers.length;
    entry.people.add(thread.userId);
    for (const userId of answers) entry.people.add(userId);
    byParagraph.set(key, entry);
  }

  return [...byParagraph.values()]
    .sort(
      (a, b) =>
        b.comments - a.comments ||
        b.people.size - a.people.size ||
        (chapterById.get(a.chapterId)?.chapterNumber ?? 0) -
          (chapterById.get(b.chapterId)?.chapterNumber ?? 0) ||
        a.start - b.start,
    )
    .slice(0, DISCUSSED_PARAGRAPHS)
    .flatMap((entry) => {
      const chapter = chapterById.get(entry.chapterId);
      const text = parsed.get(entry.chapterId)?.find((p) => p.start === entry.start)?.text;
      if (!chapter || text === undefined) return [];
      return [
        {
          chapterId: chapter.id,
          chapterNumber: chapter.chapterNumber,
          chapterTitle: chapter.title,
          quote: shorten(text.replace(/^#{1,2} /, "")),
          comments: entry.comments,
          people: entry.people.size,
        },
      ];
    });
}
