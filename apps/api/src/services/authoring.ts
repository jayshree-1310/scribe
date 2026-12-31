/**
 * The author side of `content.Story`: everything that writes.
 *
 * `services/stories.ts` is the reader's half of the same table and stays
 * read-only; this module owns creation, editing, ordering and publication.
 * Reads that an author needs are delegated back to that module rather than
 * reimplemented, so an author and a reader can never disagree about what a
 * story looks like.
 *
 * Two invariants are enforced here and nowhere else:
 *
 * - Every function takes the caller's id and asserts ownership before it
 *   writes. Nothing trusts an id from a request body.
 * - `Chapter.chapterNumber` is contiguous from 1 with no gaps, and
 *   `Chapter.wordCount` matches the body it was written from. Both are
 *   maintained inside the same transaction as the write that disturbed them.
 */

import { Temporal } from "temporal-polyfill";
import { db } from "../prisma/db.js";
import { HttpError } from "../lib/http-error.js";
import { uniqueSlug } from "../lib/slug.js";
import { deleteAll } from "../prisma/delete-all.js";
import { removeStory } from "./removal.js";
import { removeChapterCopies, syncChapterCopies, syncStoryCopies } from "./notification-copies.js";
import { scheduleContinuityCheck } from "./ai/continuity-queue.js";
import { refreshStoryVector } from "./ai/embeddings.js";
import { scheduleBibleRefresh, scheduleChapterEmbedding } from "./ai/job-schedule.js";
import { logger } from "../lib/logger.js";
import { assertUsableUrl, discardUpload } from "./uploads.js";
import { assertNotSuspended } from "./roles.js";
import { evaluateBadges } from "./gamification.js";
import { notify } from "./notifications.js";
import { getStory, listStories, toIso, type Page, type Story } from "./stories.js";

/**
 * The transaction context, so the helpers below can take one. Read off
 * `db.transaction` rather than imported: the type is not re-exported from the
 * runtime entry point, and deriving it here cannot drift from the client.
 */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Either the transaction context or the client itself, for the handful of
 * helpers that are useful in both — a lookup that guards a write belongs
 * inside its transaction, the same lookup in a read path does not.
 */
type Orm = Pick<Tx, "orm"> | typeof db;

/* Shapes returned to the client ----------------------------------------- */

export interface AuthoredChapter {
  id: string;
  storyId: string;
  number: number;
  title: string;
  content: string;
  wordCount: number;
  publishedAt: string | null;
  /** When a draft is set to go live by itself; null when it is not. */
  scheduledAt: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * The chapter's attachments, so the editor can show what is attached
   * without a request per chapter. Same rows the reader gets from
   * `services/stories.ts`.
   */
  multimedia: AuthoredMedia[];
}

export interface AuthoredMedia {
  id: string;
  chapterId: string;
  type: MultimediaType;
  url: string;
  displayOrder: number;
}

/** An earlier version of a chapter, as the history list shows it. */
export interface ChapterRevisionSummary {
  id: string;
  title: string;
  wordCount: number;
  /** When a later save replaced it. */
  replacedAt: string;
}

export interface ChapterRevision extends ChapterRevisionSummary {
  content: string;
}

export const MULTIMEDIA_TYPES = ["IMAGE", "AUDIO", "VIDEO", "LINK"] as const;

export type MultimediaType = (typeof MULTIMEDIA_TYPES)[number];

export interface StoryInput {
  title: string;
  description?: string | undefined;
  coverUrl?: string | undefined;
  /** Replaces the whole `StoryGenre` set when present; absent leaves it be. */
  genreIds?: string[] | undefined;
  kidsAppropriate?: boolean | undefined;
  isCompleted?: boolean | undefined;
  /** Whether readers may make quote cards from the story; see `Story.quoteCards`. */
  quoteCards?: boolean | undefined;
}

export interface ChapterInput {
  title: string;
  content?: string | undefined;
}

export interface ChapterPatch {
  title?: string | undefined;
  content?: string | undefined;
}

/* Helpers ---------------------------------------------------------------- */

const STORY_NOT_FOUND = "That story could not be found.";
const CHAPTER_NOT_FOUND = "That chapter could not be found.";

function now(): Temporal.Instant {
  return Temporal.Now.instant();
}

/**
 * Words in a chapter body.
 *
 * Whitespace-separated runs, which is what the editor's own counter does
 * (`apps/web/src/pages/author/markdown.tsx`) -- the two have to agree or the
 * word count jumps the moment a chapter is saved. Markup is counted as written
 * rather than stripped: `**bold**` is one word either way, and a reading-time
 * estimate does not turn on the difference.
 */
export function countWords(content: string): number {
  const trimmed = content.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}

interface OwnedStoryRow {
  id: string;
  authorId: string;
  slug: string;
  title: string;
  source: string;
  coverUrl: string | null;
  listedAt: unknown;
  description: string | null;
}

/**
 * The story `storyId` names, once the caller is established as its author.
 *
 * 404 for a story that does not exist, 403 for one that does but belongs to
 * somebody else: an author must be told the difference, and a story's
 * existence is not a secret -- its *contents* are, and those are guarded by
 * the read path in `services/stories.ts`.
 *
 * A catalogue import is refused outright. Its `authorId` points at whichever
 * account the seed script attributed it to, so ownership alone would let that
 * account rewrite an imported edition through the authoring API.
 */
async function ownedStory(
  client: Orm,
  storyId: string,
  userId: string,
): Promise<OwnedStoryRow> {
  const row = await client.orm.content.Story.select(
    "id",
    "authorId",
    "slug",
    "title",
    "source",
    "coverUrl",
    "description",
    "listedAt",
  )
    .where((story) => story.id.eq(storyId))
    .first();

  if (!row) throw HttpError.notFound(STORY_NOT_FOUND);
  if (row.authorId !== userId) {
    // Somebody else's draft is a 404, exactly like an id that names nothing:
    // a 403 would confirm that an unlisted story exists. A listed one is
    // public, so saying it is not theirs gives nothing away.
    if (row.listedAt === null || row.listedAt === undefined) {
      throw HttpError.notFound(STORY_NOT_FOUND);
    }
    throw HttpError.forbidden("That story is not yours to edit.");
  }
  if (row.source !== "SCRIBE") {
    throw HttpError.forbidden("Catalogue editions cannot be edited here.");
  }

  return row;
}

interface OwnedChapterRow {
  id: string;
  storyId: string;
  chapterNumber: number;
  title: string;
  content: string;
  publishedAt: unknown;
}

/** The same guard, entered from a chapter id. */
/**
 * Refuses to list a story, or publish a chapter, that a moderator took down.
 *
 * A take-down unlists or unpublishes (see `setHidden` in
 * `services/moderation.ts`), and without this the author's own Publish
 * button would undo it. The way back is a moderator dismissing the report.
 */
async function assertNotTakenDown(
  tx: Tx,
  kind: "story" | "chapter",
  id: string,
): Promise<void> {
  const row =
    kind === "story"
      ? await tx.orm.content.Story.select("hiddenAt").where((r) => r.id.eq(id)).first()
      : await tx.orm.content.Chapter.select("hiddenAt").where((r) => r.id.eq(id)).first();

  if (row?.hiddenAt !== null && row?.hiddenAt !== undefined) {
    throw HttpError.forbidden(
      `A moderator has taken this ${kind} down, so it cannot be published again.`,
    );
  }
}

/**
 * Refuses a suspended author's change to something readers can already see.
 *
 * Suspension stops an account putting text in front of other people, and
 * rewriting a published chapter (or a listed story's description) into the
 * content they were suspended for is exactly that. Drafts stay theirs to work
 * on, so the check only applies once the thing is public.
 */
async function assertMayChangePublic(
  orm: typeof db.orm,
  userId: string,
  isPublicNow: boolean,
): Promise<void> {
  if (isPublicNow) await assertNotSuspended(userId, orm);
}

/** A chapter readers can open: published, in a listed story. */
function isPublic(
  chapter: { publishedAt: unknown },
  story: { listedAt?: unknown },
): boolean {
  return (
    chapter.publishedAt !== null && chapter.publishedAt !== undefined &&
    story.listedAt !== null && story.listedAt !== undefined
  );
}

async function ownedChapter(
  client: Orm,
  chapterId: string,
  userId: string,
): Promise<{ chapter: OwnedChapterRow; story: OwnedStoryRow }> {
  const chapter = await client.orm.content.Chapter.select(
    "id",
    "storyId",
    "chapterNumber",
    "title",
    "content",
    "publishedAt",
  )
    .where((row) => row.id.eq(chapterId))
    .first();

  if (!chapter) throw HttpError.notFound(CHAPTER_NOT_FOUND);

  return { chapter, story: await ownedStory(client, chapter.storyId, userId) };
}

function toChapter(row: {
  id: string;
  storyId: string;
  chapterNumber: number;
  title: string;
  content: string;
  wordCount: number;
  publishedAt: unknown;
  scheduledAt: unknown;
  createdAt: unknown;
  updatedAt: unknown;
},
  media: AuthoredMedia[] = [],
): AuthoredChapter {
  return {
    id: row.id,
    storyId: row.storyId,
    number: row.chapterNumber,
    title: row.title,
    content: row.content,
    wordCount: row.wordCount,
    publishedAt: toIso(row.publishedAt),
    scheduledAt: toIso(row.scheduledAt),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
    multimedia: media,
  };
}

const MEDIA_COLUMNS = [
  "id",
  "chapterId",
  "type",
  "url",
  "displayOrder",
] as const;

/**
 * Attachments for a set of chapters, grouped by chapter.
 *
 * One query for the whole story rather than one per chapter: the editor loads
 * every chapter at once, and this is the shape `toChapter` wants.
 */
async function mediaByChapter(
  chapterIds: string[],
): Promise<Map<string, AuthoredMedia[]>> {
  const grouped = new Map<string, AuthoredMedia[]>();
  if (chapterIds.length === 0) return grouped;

  const rows = await db.orm.content.Multimedia.select(...MEDIA_COLUMNS)
    .where((item) => item.chapterId.in(chapterIds))
    .orderBy((item) => item.displayOrder.asc())
    .all();

  for (const row of rows) {
    const list = grouped.get(row.chapterId) ?? [];
    list.push(toMedia(row));
    grouped.set(row.chapterId, list);
  }

  return grouped;
}

const CHAPTER_COLUMNS = [
  "id",
  "storyId",
  "chapterNumber",
  "title",
  "content",
  "wordCount",
  "publishedAt",
  "scheduledAt",
  "createdAt",
  "updatedAt",
] as const;

/**
 * Rewrites `chapterNumber` so the given order becomes 1..n.
 *
 * Two passes, through negative numbers, because `@@unique([storyId,
 * chapterNumber])` is checked per statement rather than at commit: moving
 * chapter 3 to position 1 collides with the sitting chapter 1 the instant the
 * first UPDATE lands. Negatives cannot collide with anything, so the second
 * pass always has a clear field.
 */
async function renumber(
  tx: Tx,
  orderedIds: string[],
  timestamp: Temporal.Instant,
): Promise<void> {
  for (const [index, id] of orderedIds.entries()) {
    await tx.orm.content.Chapter.where((chapter) => chapter.id.eq(id)).update({
      chapterNumber: -(index + 1),
    });
  }

  for (const [index, id] of orderedIds.entries()) {
    await tx.orm.content.Chapter.where((chapter) => chapter.id.eq(id)).update({
      chapterNumber: index + 1,
      updatedAt: timestamp,
    });
  }
}

/** Chapter ids of one story in reading order. */
async function chapterIdsInOrder(tx: Tx, storyId: string): Promise<string[]> {
  const rows = await tx.orm.content.Chapter.select("id")
    .where((chapter) => chapter.storyId.eq(storyId))
    .orderBy((chapter) => chapter.chapterNumber.asc())
    .all();

  return rows.map((row) => row.id);
}

/**
 * Points the story's genre set at exactly `genreIds`.
 *
 * Delete-then-insert rather than a diff: the set is at most a handful of rows,
 * and inside the caller's transaction the intermediate state is invisible.
 * Unknown ids are rejected before anything is written, so a typo cannot leave
 * a story with half its genres.
 */
async function replaceGenres(
  tx: Tx,
  storyId: string,
  genreIds: string[],
): Promise<void> {
  const wanted = [...new Set(genreIds)];

  if (wanted.length > 0) {
    const known = await tx.orm.content.Genre.select("id")
      .where((genre) => genre.id.in(wanted))
      .all();

    if (known.length !== wanted.length) {
      throw HttpError.badRequest("Some of the details need fixing.", {
        genreIds: "One of those genres no longer exists.",
      });
    }
  }

  await deleteAll(() =>
    tx.orm.content.StoryGenre.where((link) => link.storyId.eq(storyId)),
  );

  for (const genreId of wanted) {
    await tx.orm.content.StoryGenre.create({ storyId, genreId });
  }
}

/** Marks `updatedAt` on the story any child write just changed. */
async function touchStory(
  tx: Tx,
  storyId: string,
  timestamp: Temporal.Instant,
): Promise<void> {
  await tx.orm.content.Story.where((story) => story.id.eq(storyId)).update({
    updatedAt: timestamp,
  });
}

/* Stories ---------------------------------------------------------------- */

/**
 * The caller's own stories, drafts included.
 *
 * Delegated to the public list query with the caller as both filter and
 * viewer, because its visibility rule already answers exactly this: listed
 * stories plus the viewer's own drafts, narrowed to one author.
 */
export function listMyStories(
  userId: string,
  page: number,
  limit: number,
): Promise<Page<Story>> {
  return listStories(
    { authorId: userId, sort: "newest", page, limit },
    userId,
  );
}

export async function createStory(
  userId: string,
  input: StoryInput,
): Promise<Story> {
  const timestamp = now();

  if (input.coverUrl) await assertUsableUrl(userId, input.coverUrl, "coverUrl");

  const storyId = await db.transaction(async (tx) => {
    const slug = await uniqueSlug(input.title, async (candidate) => {
      const taken = await tx.orm.content.Story.select("id")
        .where((story) => story.slug.eq(candidate))
        .first();
      return taken !== undefined && taken !== null;
    });

    const story = await tx.orm.content.Story.select("id").create({
      authorId: userId,
      title: input.title,
      slug,
      source: "SCRIBE",
      // A new story is always a draft. Publishing is a deliberate, separate
      // act -- see `publishStory`.
      listedAt: null,
      description: input.description ?? null,
      coverUrl: input.coverUrl ?? null,
      kidsAppropriate: input.kidsAppropriate ?? false,
      isCompleted: input.isCompleted ?? false,
      quoteCards: input.quoteCards ?? true,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    if (input.genreIds) await replaceGenres(tx, story.id, input.genreIds);

    /**
     * Becoming an author is not a decision anyone makes separately: the flag
     * exists to tell the UI which navigation to show, and starting a story is
     * the only act that means "I write here". An explicit endpoint would be a
     * step with nothing behind it, so the write rides along with the first
     * story instead.
     */
    await tx.orm.auth.User.where((user) => user.id.eq(userId)).update({
      isAuthor: true,
      updatedAt: timestamp,
    });

    return story.id;
  });

  return getStory(storyId, userId);
}

export async function updateStory(
  userId: string,
  storyId: string,
  input: Partial<StoryInput>,
): Promise<Story> {
  const timestamp = now();

  /**
   * The file a new cover replaces. Removed only after the transaction commits:
   * a rollback would otherwise leave the story pointing at a file that is
   * already gone.
   */
  let replacedCover: string | null = null;

  await db.transaction(async (tx) => {
    // So that two renames at once each see the title the other left behind.
    await tx.query(
      db.raw.sql`
        SELECT 1 FROM "content"."story"
         WHERE "id" = ${storyId} AND "authorId" = ${userId}
           FOR NO KEY UPDATE
      `.affectedCount().build(),
    );
    const story = await ownedStory(tx, storyId, userId);

    // A listed story's title, description and cover are public text; a
    // suspended author may still work on a draft. See `assertMayChangePublic`.
    await assertMayChangePublic(tx.orm, userId, story.listedAt !== null && story.listedAt !== undefined);

    const changes: Record<string, unknown> = { updatedAt: timestamp };

    if (input.title !== undefined && input.title !== story.title) {
      changes["title"] = input.title;

      /**
       * A slug is stable once anyone could have linked to it, so a rename only
       * re-derives it while the story is still a draft. After publication the
       * old slug keeps working and simply no longer matches the title -- the
       * alternative is breaking every link and bookmark to the story.
       */
      if (story.listedAt === null || story.listedAt === undefined) {
        changes["slug"] = await uniqueSlug(input.title, async (candidate) => {
          if (candidate === story.slug) return false;
          const taken = await tx.orm.content.Story.select("id")
            .where((row) => row.slug.eq(candidate))
            .first();
          return taken !== undefined && taken !== null;
        });
      }
    }

    if (input.description !== undefined) {
      changes["description"] = input.description.length > 0
        ? input.description
        : null;
    }
    if (input.coverUrl !== undefined) {
      const next = input.coverUrl.length > 0 ? input.coverUrl : null;

      if (next !== story.coverUrl) {
        if (next !== null) {
          await assertUsableUrl(userId, next, "coverUrl", story.coverUrl, tx.orm);
        }
        changes["coverUrl"] = next;
        replacedCover = story.coverUrl;
      }
    }
    if (input.kidsAppropriate !== undefined) {
      changes["kidsAppropriate"] = input.kidsAppropriate;
    }
    if (input.isCompleted !== undefined) {
      changes["isCompleted"] = input.isCompleted;
    }
    if (input.quoteCards !== undefined) {
      changes["quoteCards"] = input.quoteCards;
    }

    await tx.orm.content.Story.where((row) => row.id.eq(storyId)).update(changes);
    // Only on a real change: the editor sends both with every autosave.
    if (
      "title" in changes ||
      (input.description !== undefined && (input.description || null) !== story.description)
    ) {
      await syncStoryCopies(tx, storyId, "title" in changes ? story.title : null);
    }

    if (input.genreIds) await replaceGenres(tx, storyId, input.genreIds);
  });

  await discardUpload(userId, replacedCover);

  return getStory(storyId, userId);
}

/**
 * Deletes a story and everything hanging off it -- including other people's
 * comments, ratings and progress, which is what the confirmation dialog warns
 * about. The sweep itself is `removeStory`, shared with `deleteAccount`.
 */
export async function deleteStory(
  userId: string,
  storyId: string,
): Promise<void> {
  let cover: string | null = null;
  const media: string[] = [];

  await db.transaction(async (tx) => {
    const story = await ownedStory(tx, storyId, userId);
    cover = story.coverUrl;

    const chapterIds = await chapterIdsInOrder(tx, storyId);
    media.push(...(await mediaUrls(tx, chapterIds)));

    await removeStory(tx, storyId);
  });

  // Nothing references the cover or the chapter attachments now.
  await discardUpload(userId, cover);
  await discardUploads(userId, media);
}

/* Publication ------------------------------------------------------------ */

/**
 * Lists the story, making it visible to every reader.
 *
 * A story with nothing published in it would appear on the shelves as an empty
 * book, so at least one published chapter is required. Chapter publication
 * stays a separate call rather than being implied here: an author holding
 * chapter 4 back while listing the story is the normal case, and a publish
 * that quietly published everything written would defeat it.
 */
export async function publishStory(
  userId: string,
  storyId: string,
): Promise<Story> {
  // Puts text in front of readers; see `routes/suspension.test.ts`.
  await assertNotSuspended(userId);

  const timestamp = now();

  const newlyListed = await db.transaction(async (tx) => {
    const story = await ownedStory(tx, storyId, userId);
    await assertNotTakenDown(tx, "story", storyId);

    const published = await tx.orm.content.Chapter.select("id")
      .where((chapter) => chapter.storyId.eq(storyId))
      .where((chapter) => chapter.publishedAt.isNotNull())
      .first();

    if (!published) {
      throw HttpError.badRequest("This story has nothing to read yet.", {
        chapters: "Publish at least one chapter before listing the story.",
      });
    }

    // Already listed: keep the original date. Re-publishing after an
    // unpublish is a correction, not a new release, and moving the date would
    // shuffle the story back to the top of "recently published".
    if (story.listedAt !== null && story.listedAt !== undefined) return false;

    await tx.orm.content.Story.where((row) => row.id.eq(storyId)).update({
      listedAt: timestamp,
      updatedAt: timestamp,
    });

    return true;
  });

  // Stories published, and the author level's words-written figure.
  evaluateBadges(userId);

  /**
   * Followers hear about a release, and only about a release. The same
   * transition `listedAt` records: an author who unlists a story to fix a typo
   * and lists it again has not written a second story, and telling everybody
   * twice is how an author learns not to fix the typo.
   */
  if (newlyListed) {
    notify({ event: "story-listed", actorId: userId, storyId });
  }

  // Listing makes every published chapter searchable, so each is queued for
  // embedding. Unchanged windows cost nothing: the handler skips them.
  const chapters = await db.orm.content.Chapter.select("id")
    .where((chapter) => chapter.storyId.eq(storyId))
    .where((chapter) => chapter.publishedAt.isNotNull())
    .all();
  for (const chapter of chapters) void scheduleChapterEmbedding(chapter.id, 0);

  return getStory(storyId, userId);
}

/** Returns the story to draft. Only its author can see it again. */
export async function unpublishStory(
  userId: string,
  storyId: string,
): Promise<Story> {
  const timestamp = now();

  await db.transaction(async (tx) => {
    await ownedStory(tx, storyId, userId);

    await tx.orm.content.Story.where((row) => row.id.eq(storyId)).update({
      listedAt: null,
      updatedAt: timestamp,
    });
  });

  return getStory(storyId, userId);
}

/**
 * Re-averages a story's vector for the recommender after a chapter changes
 * which passages count (`refreshStoryVector`). A stale vector skews a ranking
 * a little; failing the publish that made it stale would be worse, so a
 * failure is logged and the next embedding corrects it.
 */
async function refreshVectorQuietly(storyId: string): Promise<void> {
  try {
    await refreshStoryVector(storyId);
  } catch (error) {
    logger.warn({ err: error, storyId }, "story vector not refreshed");
  }
}

export async function publishChapter(
  userId: string,
  chapterId: string,
): Promise<AuthoredChapter> {
  // Puts text in front of readers; see `routes/suspension.test.ts`.
  await assertNotSuspended(userId);

  const timestamp = now();

  const { storyId, newlyPublished } = await db.transaction(async (tx) => {
    const { chapter } = await ownedChapter(tx, chapterId, userId);
    await assertNotTakenDown(tx, "chapter", chapterId);
    assertHasWords(chapter.content, "publishing");

    const newly = chapter.publishedAt === null || chapter.publishedAt === undefined;

    // Publishing by hand overtakes any schedule: the chapter is out now.
    await tx.orm.content.Chapter.where((row) => row.id.eq(chapterId)).update({
      ...(newly ? { publishedAt: timestamp } : {}),
      scheduledAt: null,
      updatedAt: timestamp,
    });

    await touchStory(tx, chapter.storyId, timestamp);
    return { storyId: chapter.storyId, newlyPublished: newly };
  });

  await afterChapterPublished(userId, storyId, chapterId, newlyPublished);

  return loadChapter(chapterId);
}

/** The emptiness rule publishing and scheduling share. */
function assertHasWords(content: string, doing: "publishing" | "scheduling"): void {
  if (content.trim().length === 0) {
    throw HttpError.badRequest("This chapter is still empty.", {
      content: `Write something before ${doing} this chapter.`,
    });
  }
}

/**
 * What follows a chapter going live, whoever made it go: the author's
 * Publish, or the release tick acting on their schedule.
 */
async function afterChapterPublished(
  authorId: string,
  storyId: string,
  chapterId: string,
  newlyPublished: boolean,
): Promise<void> {
  // Chapters published. Not on `updateChapter`, which is called on every
  // autosave: words written is re-counted by the next publish either way, and
  // eleven aggregates per keystroke is not a trade worth making.
  evaluateBadges(authorId);

  // Readers hear about a release, and only about a release -- the reasoning
  // `publishStory` gives for `story-listed`: republishing after an unpublish
  // is a correction, and telling everybody twice is how an author learns not
  // to fix the typo.
  if (newlyPublished) {
    notify({ event: "chapter-published", actorId: authorId, chapterId });
  }

  // Into the search index, off the request path (`ai/jobs.ts`). The handler
  // embeds only if the story is listed, so a chapter of a draft waits.
  void scheduleChapterEmbedding(chapterId, 0);
  // Windows stored before an earlier unpublish count again at once.
  await refreshVectorQuietly(storyId);
}

/* Scheduled release ------------------------------------------------------ */

/** The soonest a schedule may be set for, so "now" is the Publish button. */
const SCHEDULE_MIN_LEAD_MS = 60 * 1000;
/** The furthest ahead, so a typo in the year is caught rather than kept. */
const SCHEDULE_MAX_LEAD_MS = 366 * 24 * 60 * 60 * 1000;

/**
 * Sets a draft chapter to go live by itself at `at`.
 *
 * Guarded like publishing, because it *is* publishing, deferred: a suspended
 * author cannot queue up what they could not post, an empty chapter cannot be
 * scheduled, and neither can one a moderator took down. Rescheduling is the
 * same call with a new time. A chapter already live has nothing to schedule.
 */
export async function scheduleChapter(
  userId: string,
  chapterId: string,
  at: Date,
): Promise<AuthoredChapter> {
  await assertNotSuspended(userId);

  const lead = at.getTime() - Date.now();
  if (lead < SCHEDULE_MIN_LEAD_MS) {
    throw HttpError.badRequest("Pick a time at least a minute from now.", {
      at: "Pick a time in the future, or publish it now instead.",
    });
  }
  if (lead > SCHEDULE_MAX_LEAD_MS) {
    throw HttpError.badRequest("Pick a time within the next year.", {
      at: "Pick a time within the next year.",
    });
  }

  const timestamp = now();

  await db.transaction(async (tx) => {
    const { chapter } = await ownedChapter(tx, chapterId, userId);
    await assertNotTakenDown(tx, "chapter", chapterId);
    assertHasWords(chapter.content, "scheduling");

    if (chapter.publishedAt !== null && chapter.publishedAt !== undefined) {
      throw HttpError.conflict("This chapter is already published.");
    }

    await tx.orm.content.Chapter.where((row) => row.id.eq(chapterId)).update({
      scheduledAt: Temporal.Instant.fromEpochMilliseconds(at.getTime()),
      updatedAt: timestamp,
    });
  });

  return loadChapter(chapterId);
}

/** Takes the schedule off; the chapter stays a draft. Never guarded. */
export async function unscheduleChapter(
  userId: string,
  chapterId: string,
): Promise<AuthoredChapter> {
  await db.transaction(async (tx) => {
    await ownedChapter(tx, chapterId, userId);

    await tx.orm.content.Chapter.where((row) => row.id.eq(chapterId)).update({
      scheduledAt: null,
    });
  });

  return loadChapter(chapterId);
}

/**
 * Publishes every chapter whose time has come. Called on a short interval
 * from `server.ts`; returns how many went out.
 *
 * **One statement claims each release**, so two API instances ticking at the
 * same moment cannot both publish a chapter or both notify its readers: the
 * `UPDATE ... WHERE "scheduledAt" IS NOT NULL` lands for exactly one of them,
 * and only the one whose row came back carries on to the side effects.
 *
 * The checks publishing makes at request time are made again here, because
 * the world can change in between: an author suspended since, a chapter
 * emptied by a later edit, or one a moderator took down. Any of those drops
 * the schedule instead of publishing, and the chapter stays a draft for the
 * author to see.
 */
export async function releaseDueChapters(limit = 50): Promise<number> {
  const claimed = await db.runtime().query(
    db.raw.sql`
      UPDATE "content"."chapter" AS chapter
         SET "publishedAt" = CASE
               WHEN length(btrim(chapter."content")) > 0
                AND chapter."hiddenAt" IS NULL
                AND author."suspendedAt" IS NULL
               THEN chapter."scheduledAt"
             END,
             "scheduledAt" = NULL,
             "updatedAt" = now()
        FROM "content"."story" AS story
        JOIN "auth"."user" AS author ON author."id" = story."authorId"
       WHERE story."id" = chapter."storyId"
         AND chapter."id" IN (
               SELECT "id" FROM "content"."chapter"
                WHERE "scheduledAt" <= now() AND "publishedAt" IS NULL
                ORDER BY "scheduledAt"
                LIMIT ${limit}::int
                FOR UPDATE SKIP LOCKED
             )
         AND chapter."scheduledAt" IS NOT NULL
         AND chapter."publishedAt" IS NULL
      RETURNING chapter."id", chapter."storyId", story."authorId",
                chapter."publishedAt" IS NOT NULL AS "released"
    `
      .returnsRow({
        id: "pg/text@1",
        storyId: "pg/text@1",
        authorId: "pg/text@1",
        released: "pg/bool@1",
      })
      .build(),
  );

  let released = 0;

  for (const row of claimed) {
    if (!row.released) {
      logger.info({ chapterId: row.id }, "scheduled chapter not released; schedule dropped");
      continue;
    }

    released += 1;
    await db.runtime().query(
      db.raw.sql`
        UPDATE "content"."story" SET "updatedAt" = now() WHERE "id" = ${row.storyId}
      `.affectedCount().build(),
    );
    await afterChapterPublished(row.authorId, row.storyId, row.id, true);
  }

  return released;
}

export async function unpublishChapter(
  userId: string,
  chapterId: string,
): Promise<AuthoredChapter> {
  const timestamp = now();

  const storyId = await db.transaction(async (tx) => {
    const { chapter } = await ownedChapter(tx, chapterId, userId);

    await tx.orm.content.Chapter.where((row) => row.id.eq(chapterId)).update({
      publishedAt: null,
      scheduledAt: null,
      updatedAt: timestamp,
    });

    await touchStory(tx, chapter.storyId, timestamp);
    return chapter.storyId;
  });

  // Its passages stay stored, but stop shaping anybody's recommendations.
  await refreshVectorQuietly(storyId);

  return loadChapter(chapterId);
}

/* Chapters --------------------------------------------------------------- */

async function loadChapter(chapterId: string): Promise<AuthoredChapter> {
  const row = await db.orm.content.Chapter.select(...CHAPTER_COLUMNS)
    .where((chapter) => chapter.id.eq(chapterId))
    .first();

  if (!row) throw HttpError.notFound(CHAPTER_NOT_FOUND);

  const media = await mediaByChapter([row.id]);

  return toChapter(row, media.get(row.id) ?? []);
}

/**
 * A compact description of one of the caller's own stories, for prompting.
 *
 * Lives here rather than in an AI module because of the first line: the
 * ownership guard is `ownedStory`, and the alternative was a second check
 * written somewhere with less reason to be careful. Generating material "for
 * my story" must not be a way to read somebody else's draft.
 *
 * Chapter *titles* only, never bodies. A novel does not fit in a context
 * window, and placing a new chapter in the sequence is all this is for; Task
 * AI 13 is where the assistant learns what is inside the chapters.
 */
export interface StoryContext {
  id: string;
  title: string;
  description: string | null;
  kidsAppropriate: boolean;
  genres: string[];
  chapters: { number: number; title: string }[];
}

/**
 * Asserts the caller owns a story, and nothing else.
 *
 * The writing assistant needs the guard without the story: the prose it works
 * on travels in the request body, because the editor's buffer is the truth
 * while somebody is typing and this module's copy is a save behind.
 */
export async function assertStoryOwned(
  userId: string,
  storyId: string,
): Promise<void> {
  await ownedStory(db, storyId, userId);
}

export async function getStoryContext(
  userId: string,
  storyId: string,
): Promise<StoryContext> {
  await ownedStory(db, storyId, userId);

  const [story, chapters] = await Promise.all([
    getStory(storyId, userId),
    db.orm.content.Chapter.select("chapterNumber", "title")
      .where((chapter) => chapter.storyId.eq(storyId))
      .orderBy((chapter) => chapter.chapterNumber.asc())
      .all(),
  ]);

  return {
    id: story.id,
    title: story.title,
    description: story.description,
    kidsAppropriate: story.kidsAppropriate,
    genres: story.genres.map((genre) => genre.name),
    chapters: chapters.map((chapter) => ({
      number: chapter.chapterNumber,
      title: chapter.title,
    })),
  };
}

/**
 * Every chapter of one of the caller's stories, bodies included.
 *
 * The public chapter list returns summaries so a reader's chapter list costs
 * one query; the editor is the one caller that needs the prose, and asking for
 * it per chapter turned that into a request per chapter.
 */
export async function listMyChapters(
  userId: string,
  storyId: string,
): Promise<AuthoredChapter[]> {
  await ownedStory(db, storyId, userId);

  const rows = await db.orm.content.Chapter.select(...CHAPTER_COLUMNS)
    .where((chapter) => chapter.storyId.eq(storyId))
    .orderBy((chapter) => chapter.chapterNumber.asc())
    .all();

  const media = await mediaByChapter(rows.map((row) => row.id));

  return rows.map((row) => toChapter(row, media.get(row.id) ?? []));
}

/** Appends a chapter, as an unpublished draft, after the last one. */
export async function createChapter(
  userId: string,
  storyId: string,
  input: ChapterInput,
): Promise<AuthoredChapter> {
  const timestamp = now();
  const content = input.content ?? "";

  const chapterId = await db.transaction(async (tx) => {
    await ownedStory(tx, storyId, userId);

    const { highest } = await tx.orm.content.Chapter.where((chapter) =>
      chapter.storyId.eq(storyId),
    ).aggregate((aggregate) => ({ highest: aggregate.max("chapterNumber") }));

    const chapter = await tx.orm.content.Chapter.select("id").create({
      storyId,
      title: input.title,
      content,
      chapterNumber: (highest ?? 0) + 1,
      wordCount: countWords(content),
      publishedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    await touchStory(tx, storyId, timestamp);

    return chapter.id;
  });

  return loadChapter(chapterId);
}

/* Version history -------------------------------------------------------- */

const REVISION_NOT_FOUND = "That version is no longer kept.";

/** Ordinary typing keeps one version per this long; autosave fires every 1.5s. */
const REVISION_GAP_MS = 10 * 60 * 1000;
/** A save that takes out this many characters at once always keeps a version. */
const REVISION_CUT_LENGTH = 200;
/** Versions kept per chapter. The oldest go first. */
const REVISIONS_KEPT = 50;

/** How much of `before` is gone from `after`, between what they start and end with alike. */
function cutLength(before: string, after: string): number {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start += 1;
  let end = 0;
  while (
    end < shortest - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end += 1;
  }
  return before.length - start - end;
}

/**
 * Keeps the chapter as it stands, before a save replaces it.
 *
 * Not on every save: autosave would fill the history with half-sentences. A
 * version is kept when the last one is `REVISION_GAP_MS` old, which covers the
 * first save of a session, or when the save cuts a passage, which is the
 * moment an author will want back.
 */
async function keepRevision(
  tx: Tx,
  chapter: OwnedChapterRow,
  next: ChapterPatch,
  timestamp: Temporal.Instant,
  always: boolean,
): Promise<void> {
  const title = next.title ?? chapter.title;
  const content = next.content ?? chapter.content;
  if (title === chapter.title && content === chapter.content) return;
  if (chapter.content.trim().length === 0) return;

  if (!always && cutLength(chapter.content, content) < REVISION_CUT_LENGTH) {
    const last = await tx.orm.content.ChapterRevision.select("replacedAt")
      .where((row) => row.chapterId.eq(chapter.id))
      .orderBy((row) => row.replacedAt.desc())
      .first();
    const age = last
      ? timestamp.epochMilliseconds - Date.parse(String(last.replacedAt))
      : Infinity;
    if (age < REVISION_GAP_MS) return;
  }

  await tx.orm.content.ChapterRevision.create({
    chapterId: chapter.id,
    title: chapter.title,
    content: chapter.content,
    wordCount: countWords(chapter.content),
    replacedAt: timestamp,
  });

  await tx.query(
    db.raw.sql`
      DELETE FROM "content"."chapterRevision"
       WHERE "id" IN (
         SELECT "id" FROM "content"."chapterRevision"
          WHERE "chapterId" = ${chapter.id}
          ORDER BY "replacedAt" DESC, "id" DESC
         OFFSET ${REVISIONS_KEPT}
       )
    `.affectedCount().build(),
  );
}

/** A chapter's earlier versions, newest first. Never more than `REVISIONS_KEPT`. */
export async function listRevisions(
  userId: string,
  chapterId: string,
): Promise<ChapterRevisionSummary[]> {
  await ownedChapter(db, chapterId, userId);

  const rows = await db.orm.content.ChapterRevision.select(
    "id",
    "title",
    "wordCount",
    "replacedAt",
  )
    .where((row) => row.chapterId.eq(chapterId))
    .orderBy([(row) => row.replacedAt.desc(), (row) => row.id.desc()])
    .all();

  return rows.map((row) => ({ ...row, replacedAt: toIso(row.replacedAt)! }));
}

/**
 * One version as restoring it would leave the chapter: without the
 * `[media:<id>]` lines of attachments removed since. The file is gone, so the
 * line would only show as a raw tag.
 */
async function loadRevision(
  client: Orm,
  chapterId: string,
  revisionId: string,
): Promise<ChapterRevision> {
  const row = await client.orm.content.ChapterRevision.select(
    "id",
    "title",
    "content",
    "wordCount",
    "replacedAt",
  )
    .where((revision) => revision.id.eq(revisionId))
    // Ownership was checked on this chapter, so the version has to be one of its.
    .where((revision) => revision.chapterId.eq(chapterId))
    .first();

  if (!row) throw HttpError.notFound(REVISION_NOT_FOUND);

  const media = await client.orm.content.Multimedia.select("id")
    .where((item) => item.chapterId.eq(chapterId))
    .all();
  const attached = new Set(media.map((item) => item.id));
  const content = row.content.replace(
    /^\[media:([\w-]+)\]$\n{0,2}/gm,
    (line, id: string) => (attached.has(id) ? line : ""),
  );

  return {
    ...row,
    // A tag on the last line leaves the blank lines above it behind.
    content: content === row.content ? content : content.trimEnd(),
    replacedAt: toIso(row.replacedAt)!,
  };
}

export async function getRevision(
  userId: string,
  chapterId: string,
  revisionId: string,
): Promise<ChapterRevision> {
  await ownedChapter(db, chapterId, userId);
  return loadRevision(db, chapterId, revisionId);
}

/**
 * Puts an earlier version's title and text back. What it replaces is always
 * kept, so a restore can itself be undone.
 */
export function restoreRevision(
  userId: string,
  chapterId: string,
  revisionId: string,
): Promise<AuthoredChapter> {
  return writeChapter(userId, chapterId, { revisionId });
}

/**
 * Edits a chapter's title or body. `wordCount` is rewritten whenever the body
 * is, because the chapter list and every reading-time estimate read it rather
 * than the prose.
 */
export function updateChapter(
  userId: string,
  chapterId: string,
  patch: ChapterPatch,
): Promise<AuthoredChapter> {
  return writeChapter(userId, chapterId, patch);
}

/** The one path that changes a chapter's words, whether typed or restored. */
async function writeChapter(
  userId: string,
  chapterId: string,
  change: ChapterPatch | { revisionId: string },
): Promise<AuthoredChapter> {
  const restoring = "revisionId" in change;

  const { storyId, patch } = await db.transaction(async (tx) => {
    // Holds the chapter until this commits. Without it, two saves at once (a
    // phone and a laptop) could both read the same old text, and the one
    // written first would end up in neither the chapter nor its history.
    // Only the author's own row, so nobody else can make their saves wait, and
    // `NO KEY` because a like holds the story while it checks that the chapter
    // exists: a full `FOR UPDATE` would block that check and deadlock.
    await tx.query(
      db.raw.sql`
        SELECT 1 FROM "content"."chapter" AS c
          JOIN "content"."story" AS s ON s."id" = c."storyId"
         WHERE c."id" = ${chapterId} AND s."authorId" = ${userId}
           FOR NO KEY UPDATE OF c
      `.affectedCount().build(),
    );
    const timestamp = now();

    const { chapter, story } = await ownedChapter(tx, chapterId, userId);

    await assertMayChangePublic(tx.orm, userId, isPublic(chapter, story));

    const patch: ChapterPatch = restoring
      ? await loadRevision(tx, chapterId, change.revisionId)
      : change;
    await keepRevision(tx, chapter, patch, timestamp, restoring);

    const changes: Record<string, unknown> = { updatedAt: timestamp };

    if (patch.title !== undefined) changes["title"] = patch.title;
    if (patch.content !== undefined) {
      changes["content"] = patch.content;
      changes["wordCount"] = countWords(patch.content);
    }

    await tx.orm.content.Chapter.where((row) => row.id.eq(chapterId)).update(
      changes,
    );
    await touchStory(tx, chapter.storyId, timestamp);
    // After the story is locked, the order a story rename takes.
    if (patch.title !== undefined && patch.title !== chapter.title) {
      await syncChapterCopies(tx, chapterId);
    }
    return { storyId: chapter.storyId, patch };
  });

  // After the commit, and only when the prose moved: a retitled chapter says
  // nothing new. Returns at once -- the check runs a quiet minute later, if
  // the story has a bible to check against. See `ai/continuity-queue.ts`.
  if (patch.content !== undefined) {
    scheduleContinuityCheck(chapterId);
    // A published chapter's index entry is now stale. Debounced by chapter, so
    // an editing session is one embedding; an unpublished one is skipped.
    void scheduleChapterEmbedding(chapterId);
    // And the story bible, if the author has one, learns what changed.
    void scheduleBibleRefresh(storyId, userId);
  }

  return loadChapter(chapterId);
}

/**
 * Removes a chapter and closes the gap it leaves, so what was chapter 4 is
 * chapter 3 rather than the sequence reading 1, 2, 4.
 */
export async function deleteChapter(
  userId: string,
  chapterId: string,
): Promise<AuthoredChapter[]> {
  const timestamp = now();
  const media: string[] = [];

  const storyId = await db.transaction(async (tx) => {
    const { chapter } = await ownedChapter(tx, chapterId, userId);

    // The bells quote these words, and are found through the rows, so they go
    // first. Locked, so that a fan-out still writing them finishes before that.
    await tx.query(
      db.raw.sql`SELECT "id" FROM "engagement"."comment" WHERE "chapterId" = ${chapterId} FOR UPDATE`.affectedCount().build(),
    );
    await tx.query(
      db.raw.sql`
        DELETE FROM "notifications"."notification"
         WHERE "sourceType" = 'COMMENT'
           AND "sourceId" IN (SELECT "id" FROM "engagement"."comment" WHERE "chapterId" = ${chapterId})
      `.affectedCount().build(),
    );

    await removeChapterCopies(tx, chapterId);

    media.push(...(await mediaUrls(tx, [chapterId])));

    await deleteAll(() =>
      tx.orm.content.Multimedia.where((item) => item.chapterId.eq(chapterId)),
    );
    // The chapter's likes, taken off its story's `likeCount` as they go --
    // see `LIKE_STATEMENTS` in `services/engagement.ts`.
    await tx.query(
      db.raw.sql`
        WITH removed AS (
          DELETE FROM "engagement"."chapterLike" WHERE "chapterId" = ${chapterId}
          RETURNING 1
        )
        UPDATE "content"."story"
           SET "likeCount" = GREATEST("likeCount" - (SELECT count(*) FROM removed)::int, 0)
         WHERE "id" = ${chapter.storyId}
      `.affectedCount().build(),
    );
    // See the same pass in `deleteStory`: the recap holds a foreign key onto
    // the chapter, so it goes first or the delete below fails.
    await deleteAll(() =>
      tx.orm.ai.ChapterSummary.where((row) => row.chapterId.eq(chapterId)),
    );

    // Likes on this chapter's comments, then the comments -- threads and
    // replies in one statement, for the reason `services/removal.ts` gives.
    await tx.query(
      db.raw.sql`
        DELETE FROM "engagement"."commentLike"
         WHERE "commentId" IN (SELECT "id" FROM "engagement"."comment" WHERE "chapterId" = ${chapterId})
      `.affectedCount().build(),
    );
    await tx.query(
      db.raw.sql`DELETE FROM "engagement"."comment" WHERE "chapterId" = ${chapterId}`.affectedCount().build(),
    );
    // A resume point inside the deleted chapter has nowhere to point; the
    // story-level row survives, so the reader keeps their place in the story.
    await tx.orm.engagement.ReadingHistory.where((row) =>
      row.chapterId.eq(chapterId),
    ).update({ chapterId: null, progress: 0, updatedAt: timestamp });

    await tx.orm.content.Chapter.where((row) => row.id.eq(chapterId)).delete();

    await renumber(tx, await chapterIdsInOrder(tx, chapter.storyId), timestamp);
    await touchStory(tx, chapter.storyId, timestamp);

    return chapter.storyId;
  });

  await discardUploads(userId, media);
  // Its passages went with it (the foreign key cascades).
  await refreshVectorQuietly(storyId);

  return listMyChapters(userId, storyId);
}

/**
 * Reorders a story's chapters to exactly `orderedIds`.
 *
 * The list has to be the story's whole set: a partial order leaves the rest of
 * the chapters somewhere the caller did not choose, which is a silent way to
 * lose a chapter's place in the sequence.
 */
export async function reorderChapters(
  userId: string,
  storyId: string,
  orderedIds: string[],
): Promise<AuthoredChapter[]> {
  const timestamp = now();

  await db.transaction(async (tx) => {
    await ownedStory(tx, storyId, userId);

    const existing = await chapterIdsInOrder(tx, storyId);
    const wanted = new Set(orderedIds);

    if (wanted.size !== orderedIds.length) {
      throw HttpError.badRequest("That chapter order is not valid.", {
        chapterIds: "The same chapter appears more than once.",
      });
    }

    if (
      orderedIds.length !== existing.length ||
      existing.some((id) => !wanted.has(id))
    ) {
      throw HttpError.badRequest("That chapter order is not valid.", {
        chapterIds: "List every chapter of this story exactly once.",
      });
    }

    await renumber(tx, orderedIds, timestamp);
    await touchStory(tx, storyId, timestamp);
  });

  return listMyChapters(userId, storyId);
}

/* Multimedia ------------------------------------------------------------- */

/** The stored URLs of some chapters' attachments, for cleanup after a delete. */
async function mediaUrls(tx: Tx, chapterIds: string[]): Promise<string[]> {
  if (chapterIds.length === 0) return [];

  const rows = await tx.orm.content.Multimedia.select("url")
    .where((item) => item.chapterId.in(chapterIds))
    .all();

  return rows.map((row) => row.url);
}

/** Best-effort cleanup of the files whose rows have just gone. */
async function discardUploads(userId: string, urls: string[]): Promise<void> {
  await Promise.all(urls.map((url) => discardUpload(userId, url)));
}

function toMedia(row: {
  id: string;
  chapterId: string;
  type: string;
  url: string;
  displayOrder: number;
}): AuthoredMedia {
  return {
    id: row.id,
    chapterId: row.chapterId,
    type: row.type as MultimediaType,
    url: row.url,
    displayOrder: row.displayOrder,
  };
}

/**
 * Attaches media to a chapter. `displayOrder` defaults to the end of the list,
 * which is where an author who did not say otherwise means it to go.
 */
export async function addMultimedia(
  userId: string,
  chapterId: string,
  input: { type: MultimediaType; url: string; displayOrder?: number | undefined },
): Promise<AuthoredMedia> {
  const timestamp = now();

  await assertUsableUrl(userId, input.url, "url");

  const mediaId = await db.transaction(async (tx) => {
    const { chapter, story } = await ownedChapter(tx, chapterId, userId);

    await assertMayChangePublic(tx.orm, userId, isPublic(chapter, story));

    let order = input.displayOrder;

    if (order === undefined) {
      const { highest } = await tx.orm.content.Multimedia.where((item) =>
        item.chapterId.eq(chapterId),
      ).aggregate((aggregate) => ({ highest: aggregate.max("displayOrder") }));

      order = highest === null ? 0 : highest + 1;
    }

    const item = await tx.orm.content.Multimedia.select("id").create({
      chapterId,
      type: input.type,
      url: input.url,
      displayOrder: order,
      createdAt: timestamp,
    });

    await touchStory(tx, chapter.storyId, timestamp);

    return item.id;
  });

  const row = await db.orm.content.Multimedia.select(
    "id",
    "chapterId",
    "type",
    "url",
    "displayOrder",
  )
    .where((item) => item.id.eq(mediaId))
    .first();

  if (!row) throw HttpError.notFound("That attachment could not be found.");

  return toMedia(row);
}

export async function removeMultimedia(
  userId: string,
  mediaId: string,
): Promise<void> {
  const timestamp = now();
  let url: string | null = null;

  await db.transaction(async (tx) => {
    const item = await tx.orm.content.Multimedia.select(
      "id",
      "chapterId",
      "url",
    )
      .where((row) => row.id.eq(mediaId))
      .first();

    if (!item) throw HttpError.notFound("That attachment could not be found.");

    const { chapter } = await ownedChapter(tx, item.chapterId, userId);

    await tx.orm.content.Multimedia.where((row) => row.id.eq(mediaId)).delete();
    await touchStory(tx, chapter.storyId, timestamp);

    url = item.url;
  });

  // After the commit, and only for the caller's own file -- `discardUpload`
  // ignores anything else, so a LINK attachment costs nothing here.
  await discardUpload(userId, url);
}
