/**
 * Reporting, and what a moderator does about a report.
 *
 * Four decisions are written into this file and nowhere else.
 *
 * - **There is one staff flag, and it is `auth.User.isAdmin`.** Read through
 *   `assertAdmin` in `services/roles.ts`, the same call `services/challenges.ts`
 *   makes. Splitting it into `MODERATOR` and `ADMIN` was on the table and is
 *   not done, because the two would have identical powers *here*: the same
 *   person triages the queue, hides the comment and suspends the account, and
 *   an enum whose values differ in nothing is exactly the second notion of
 *   staff that `services/roles.ts` exists to prevent. The day hiding a comment
 *   and suspending an account want different people, that is a migration on
 *   one column and a second assert in this file -- and nothing else changes,
 *   because nothing else reads the flag.
 *
 * - **Content is hidden, never deleted.** `hiddenAt` on
 *   `engagement.Comment`, `clubs.ClubDiscussion` and `channels.ChannelPost`;
 *   null means visible. A moderator acting on a false report is one `DISMISS`
 *   away from undoing it, which is the whole argument for a column over a
 *   `DELETE`. The price is that *every* public read path has to filter, and
 *   the list of them is below.
 *
 *   Stories and chapters are the exception to that price. They have
 *   `hiddenAt` too, but hiding one unlists or unpublishes it, keeping the old
 *   `listedAt` / `publishedAt` aside to restore -- every read path already
 *   treats an unlisted story or unpublished chapter as not there, so none had
 *   to learn a new filter. `setHidden` holds the details, and
 *   `services/authoring.ts` refuses the author's Publish while it is set.
 *
 *   A profile works the same way: hiding it moves the display name, avatar
 *   and bio into `hidden*` columns, so every place they are drawn falls back
 *   to the username and monogram; `services/account.ts` refuses new ones
 *   while it is hidden. A club, channel or reading list is taken down whole,
 *   and the filter for that lives in exactly one place each -- `clubsBase`,
 *   `channelsBase` and `listsBase` -- which every read of one goes through.
 *
 * - **A hidden row's notifications are deleted, not blanked.**
 *   `notifications.Notification.excerpt` is a copy taken at fan-out time, so
 *   hiding the comment it quotes does not touch it -- the abusive reply is
 *   still sitting in the bell of the person it was aimed at, which is the
 *   reader who least needs to see it again. Blanking leaves a row saying
 *   somebody replied to you and showing nothing, pointing at a comment that no
 *   longer renders: an artefact worse than its absence. So the copies go.
 *   `DISMISS` does not bring them back, deliberately -- re-announcing a
 *   week-old reply is not a correction, and the notification's job (telling
 *   somebody at the time) is long over. Rows written before the `sourceType` /
 *   `sourceId` columns landed carry null and cannot be found; see the
 *   migration's header.
 *
 * - **Suspension stops writing, not reading.** `auth.User.suspendedAt`, read
 *   only through `assertNotSuspended` in `services/roles.ts`. Which seams call
 *   it is no longer written here: this list said "exactly these four" while
 *   there were six, because two like endpoints were added and the prose was
 *   not, which is exactly what a list maintained by hand does.
 *
 *   `routes/suspension.test.ts` holds it now, beside a test that fails when a
 *   write route is added without a decision recorded against it. The guard is
 *   still per service function rather than in `requireUser` -- a check there
 *   would cost every request in the app a query to answer a question a handful
 *   of them ask -- so what that test enforces is that nobody adds the seventh
 *   seam without saying which kind it is.
 *
 * - **The automated check is a reporter with no account, and nothing more.**
 *   `services/ai/moderation.ts` scores new comments and calls
 *   `fileAutomatedReport` here when one needs a person. That function is the
 *   only way it can touch content: it files a report with a null `reporterId`
 *   and, above the reject threshold, hides through the same `hideContent` a
 *   moderator's `HIDE` uses -- so every read path below that filters on
 *   `hiddenAt` treats a machine's call exactly as it treats a person's, and
 *   the classifier never learns the list. Its report sits in the same queue
 *   and is resolved by the same three actions; `DISMISS` is the override, and
 *   once a person has ruled, the classifier leaves those words alone.
 *
 * **Every public read path that had to learn about `hiddenAt`**, audited when
 * this landed, and the place to add to when a new one appears:
 *
 *     services/engagement.ts  commentsBase        the comment list and replies
 *     services/engagement.ts  hydrateComments     a thread's reply count
 *     services/engagement.ts  createComment       the parent a reply attaches to
 *     services/clubs.ts       listDiscussions     the thread list and replies
 *     services/clubs.ts       hydrateDiscussions  a thread's reply count
 *     services/clubs.ts       hydrate             a club card's discussionCount
 *     services/clubs.ts       createDiscussion    the parent a reply attaches to
 *     services/channels.ts    postsBase           the channel feed
 *     services/channels.ts    hydrate             a channel card's postCount
 *     services/analytics.ts   loadTotals          an author's comment count
 *     services/gamification.ts metricsFor         commentsPosted and clubPosts
 *
 * The counts are on that list for the same reason the lists are: a card
 * reading "12 discussions" above a list of eleven is a moderation bug that
 * looks like a pagination bug. The two badge metrics are there because credit
 * for something that was taken down is credit for nothing.
 */

import { createHash } from "node:crypto";
import { Temporal } from "temporal-polyfill";
import { db } from "../prisma/db.js";
import { HttpError } from "../lib/http-error.js";
import { invalidateReadCache } from "../lib/read-cache.js";
import { removeListCopies } from "./notification-copies.js";
import { notify } from "./notifications.js";
import { assertAdmin, assertNotSuspended } from "./roles.js";
import { toIso } from "./stories.js";

/**
 * The transaction context, derived from `db.transaction` for the reason
 * `services/authoring.ts` gives: the type is not re-exported.
 */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/* Shapes returned to the client ------------------------------------------ */

export const REPORT_TARGETS = [
  "COMMENT",
  "CLUB_DISCUSSION",
  "CHANNEL_POST",
  "STORY",
  "CHAPTER",
  "PROFILE",
  "CLUB",
  "CHANNEL",
  "READING_LIST",
  "AI_ANSWER",
] as const;

export type ReportTarget = (typeof REPORT_TARGETS)[number];

export const REPORT_REASONS = [
  "SPAM",
  "HARASSMENT",
  "HATE",
  "SEXUAL",
  "VIOLENCE",
  "SPOILER",
  "OTHER",
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_STATUSES = ["OPEN", "RESOLVED"] as const;

export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const REPORT_ACTIONS = ["DISMISS", "HIDE", "SUSPEND"] as const;

export type ReportAction = (typeof REPORT_ACTIONS)[number];

/**
 * What a reason is called when it is said back to the person it was used
 * against.
 *
 * **The category, never the report.** A reporter's `details` are their words
 * about somebody, written in confidence and unreviewed; handing them to the
 * person they are about would turn the queue into a channel for exactly the
 * harassment it exists to stop, and would identify the reporter by content
 * where the row does not identify them by name. The moderator's `note` is
 * internal for the same reason -- it is written to another moderator. So what
 * is revealed is the enum a human chose from a fixed list, which is enough to
 * know what rule was applied and carries nobody else's voice.
 */
const REASON_WORDS: Record<ReportReason, string> = {
  SPAM: "spam or advertising",
  HARASSMENT: "harassment",
  HATE: "hate speech",
  SEXUAL: "sexual content",
  VIOLENCE: "violence",
  SPOILER: "unmarked spoilers",
  OTHER: "a breach of the community rules",
};

/** What each kind of target is called in a sentence. */
const TARGET_WORDS: Record<ReportTarget, string> = {
  COMMENT: "comment",
  CLUB_DISCUSSION: "club post",
  CHANNEL_POST: "channel post",
  STORY: "story",
  CHAPTER: "chapter",
  PROFILE: "profile",
  CLUB: "club",
  CHANNEL: "channel",
  READING_LIST: "reading list",
  AI_ANSWER: "AI answer",
};

/** Where an AI answer can be reported from. */
export const AI_SURFACES = [
  "SCRIBBLE",
  "ASK_BOOK",
  "EXPLAIN",
  "RECAP",
  "STORY_SUMMARY",
  "WRITING_ASSIST",
  "STORY_ASSISTANT",
  "IDEA_STUDIO",
] as const;

export type AiSurface = (typeof AI_SURFACES)[number];

export const AI_ANSWER_MAX_LENGTH = 20_000;

/** The same four fields every other author summary in the app carries. */
export interface ModerationUser {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

/**
 * What was reported, as it stands *now*.
 *
 * Read back rather than copied onto the report, unlike a notification's
 * excerpt: a moderator has to judge the text that is live, and a frozen copy
 * would have them hiding something the author edited an hour ago. The
 * consequence is the null below.
 */
export interface ReportedContent {
  type: ReportTarget;
  id: string;
  /** The body, cut to `EXCERPT_LENGTH` -- except an AI answer, which is whole. */
  excerpt: string;
  /** Fingerprint of the text shown; sent back with a dismissal. */
  version: string;
  hidden: boolean;
  author: ModerationUser;
  /** Where to go and read it in context, as a web-app path. */
  href: string;
}

/**
 * What the automated check found, for a report it filed. Shown beside the
 * report so a moderator can see how sure the machine was and of what, and so
 * nothing in the queue reads as though a person had written it.
 */
export interface AutomatedFinding {
  /** `REJECT` means the content was hidden before anybody looked. */
  outcome: "REVIEW" | "REJECT";
  /** The category that decided it, as the classifier names it. */
  category: string | null;
  model: string;
  promptVersion: number;
  scores: { category: string; confidence: number }[];
  decidedAt: string;
}

export interface Report {
  id: string;
  targetType: ReportTarget;
  targetId: string;
  reason: ReportReason;
  /** What the reporter typed, or null when they only picked a reason. */
  details: string | null;
  status: ReportStatus;
  /** Null while open. */
  action: ReportAction | null;
  /** The moderator's own note. Never shown to the reporter. */
  note: string | null;
  /** Null when the automated check filed it; see `automated`. */
  reporter: ModerationUser | null;
  /** Null for a report a person filed. */
  automated: AutomatedFinding | null;
  resolvedBy: ModerationUser | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Null when the row this report names is gone -- its author deleted it, or
   * it went with the story it was on. The report is kept either way: it is a
   * record of somebody asking, and a queue that lost rows whenever content
   * was deleted would hide exactly the accounts worth noticing.
   */
  target: ReportedContent | null;
}

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export const MAX_PAGE_SIZE = 100;

export const DETAILS_MAX_LENGTH = 1000;

export const NOTE_MAX_LENGTH = 1000;

/** How much of a reported body a moderator sees in the queue. */
const EXCERPT_LENGTH = 400;

const REPORT_NOT_FOUND = "That report could not be found.";

const TARGET_NOT_FOUND = "That content could not be found.";

/** How much of a reported chapter the queue shows. */
const CHAPTER_EXCERPT_CHARS = 1200;

/* Helpers ---------------------------------------------------------------- */

/** `now()` in the spelling the timestamp codec writes. */
function now(): Temporal.Instant {
  return Temporal.Now.instant();
}

/** These columns are never null; the epoch fallback keeps one bad row local. */
function isoOf(value: unknown): string {
  return toIso(value) ?? new Date(0).toISOString();
}

function emptyPage<T>(page: number, limit: number): Page<T> {
  return { items: [], page, limit, total: 0, totalPages: 0, hasMore: false };
}

/** What was read, without keeping it. */
export function versionOf(body: string): string {
  return createHash("sha256").update(body).digest("hex");
}

function excerptOf(body: string): string {
  return body.length <= EXCERPT_LENGTH ? body : body.slice(0, EXCERPT_LENGTH);
}

async function usersByIds(ids: string[]): Promise<Map<string, ModerationUser>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();

  const rows = await db.orm.auth.User.select(
    "id",
    "username",
    "displayName",
    "avatarUrl",
  )
    .where((user) => user.id.in(unique))
    .all();

  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        username: row.username,
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
      },
    ]),
  );
}

/* Resolving a target ------------------------------------------------------ */

/**
 * One row of reported content, whatever table it is in.
 *
 * `authorId` is who gets suspended, which is not always the column called
 * `userId`: a channel post has no author of its own, because only the
 * channel's owner may write one.
 */
interface TargetRow {
  type: ReportTarget;
  id: string;
  body: string;
  authorId: string;
  hidden: boolean;
  href: string;
  /**
   * Whether readers can reach it at all, apart from a moderator's hide: false
   * for a draft story or an unpublished chapter. A report against one is a
   * report against something the reporter cannot have seen, so it 404s the
   * way a hidden row does. Absent means reachable.
   */
  reachable?: boolean;
}

/**
 * Loads one target, or null when there is no such row.
 *
 * One query per report rather than a batched read, because the two callers
 * want one: `createReport` is validating a single id, and `resolveReport` is
 * acting on a single id. The queue's own hydration batches instead -- see
 * `loadTargets`.
 */
async function loadTarget(
  type: ReportTarget,
  id: string,
): Promise<TargetRow | null> {
  const [row] = await loadTargets(type, [id]);
  return row ?? null;
}

/**
 * Loads a page's worth of targets of one type.
 *
 * Three shapes of row and one shape out, so the queue can draw a comment, a
 * club thread and a channel post with the same component. The extra reads are
 * what make `href` and `authorId` answerable: a comment's link needs its
 * story's slug and, when it has one, its chapter's number, and a channel post
 * has no author column of its own because only the channel's owner may write
 * one.
 *
 * Batched by id rather than joined in SQL, the way `usersByIds` above is: two
 * small keyed reads cost less than one statement this file would then be the
 * only place in the app to hand-write.
 */
async function loadTargets(
  type: ReportTarget,
  ids: string[],
): Promise<TargetRow[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];

  if (type === "COMMENT") {
    const rows = await db.orm.engagement.Comment.select(
      "id",
      "content",
      "userId",
      "storyId",
      "chapterId",
      "parentId",
      "paragraphStart",
      "hiddenAt",
    )
      .where((row) => row.id.in(unique))
      .all();

    if (rows.length === 0) return [];

    /**
     * Which threads are on one paragraph, so the link opens that paragraph's
     * comments: a thread says so itself, and a reply through its thread.
     */
    const parentIds = [
      ...new Set(rows.flatMap((row) => (row.parentId === null ? [] : [row.parentId]))),
    ];
    const paragraphThreads = new Set(
      rows.flatMap((row) => (row.paragraphStart === null ? [] : [row.id])),
    );
    if (parentIds.length > 0) {
      const parents = await db.orm.engagement.Comment.select("id")
        .where((row) => row.id.in(parentIds))
        .where((row) => row.paragraphStart.isNotNull())
        .all();
      for (const parent of parents) paragraphThreads.add(parent.id);
    }

    const stories = await db.orm.content.Story.select("id", "slug")
      .where((row) => row.id.in(rows.map((comment) => comment.storyId)))
      .all();
    const slugs = new Map(stories.map((story) => [story.id, story.slug]));

    const chapterIds = rows.flatMap((row) =>
      row.chapterId === null ? [] : [row.chapterId],
    );
    const chapters =
      chapterIds.length === 0
        ? []
        : await db.orm.content.Chapter.select("id", "chapterNumber")
            .where((row) => row.id.in(chapterIds))
            .all();
    const numbers = new Map(
      chapters.map((chapter) => [chapter.id, chapter.chapterNumber]),
    );

    return rows.flatMap((row) => {
      const slug = slugs.get(row.storyId);
      // A comment whose story is gone is a comment nobody can reach, so it
      // reads as gone here too rather than as a target with a broken link.
      if (slug === undefined) return [];

      const chapterNumber =
        row.chapterId === null ? undefined : numbers.get(row.chapterId);
      const thread = row.parentId ?? row.id;

      return [
        {
          type,
          id: row.id,
          body: row.content,
          authorId: row.userId,
          hidden: row.hiddenAt !== null && row.hiddenAt !== undefined,
          href:
            chapterNumber === undefined
              ? `/story/${slug}`
              : paragraphThreads.has(thread)
                ? `/read/${slug}/${chapterNumber}?comment=${thread}`
                : `/read/${slug}/${chapterNumber}`,
        },
      ];
    });
  }

  if (type === "CLUB_DISCUSSION") {
    const rows = await db.orm.clubs.ClubDiscussion.select(
      "id",
      "body",
      "userId",
      "clubId",
      "hiddenAt",
    )
      .where((row) => row.id.in(unique))
      .all();

    if (rows.length === 0) return [];

    const clubs = await db.orm.clubs.BookClub.select("id", "slug", "hiddenAt")
      .where((row) => row.id.in(rows.map((item) => item.clubId)))
      .all();
    const byClub = new Map(clubs.map((club) => [club.id, club]));

    return rows.flatMap((row) => {
      const club = byClub.get(row.clubId);
      if (club === undefined) return [];
      const slug = club.slug;

      return [
        {
          type,
          id: row.id,
          body: row.body,
          authorId: row.userId,
          hidden: row.hiddenAt !== null && row.hiddenAt !== undefined,
          // A thread in a club that was taken down is out of everybody's sight.
          reachable: club.hiddenAt === null || club.hiddenAt === undefined,
          href: `/clubs/${slug}`,
        },
      ];
    });
  }

  if (type === "STORY") {
    const rows = await db.orm.content.Story.select(
      "id",
      "slug",
      "title",
      "description",
      "authorId",
      "source",
      "listedAt",
      "hiddenAt",
    )
      .where((row) => row.id.in(unique))
      .all();

    return rows.flatMap((row) =>
      // A catalogue book has no member author to answer for it.
      row.authorId === null || row.source !== "SCRIBE"
        ? []
        : [
            {
              type,
              id: row.id,
              // What a reader saw on the story's page: its title and blurb.
              body: `${row.title}\n${row.description ?? ""}`.trim(),
              authorId: row.authorId,
              hidden: row.hiddenAt !== null && row.hiddenAt !== undefined,
              reachable: row.listedAt !== null && row.listedAt !== undefined,
              href: `/story/${row.slug}`,
            },
          ],
    );
  }

  if (type === "CHAPTER") {
    const rows = await db.orm.content.Chapter.select(
      "id",
      "storyId",
      "chapterNumber",
      "title",
      "content",
      "publishedAt",
      "hiddenAt",
    )
      .where((row) => row.id.in(unique))
      .all();

    if (rows.length === 0) return [];

    const stories = await db.orm.content.Story.select("id", "slug", "authorId", "listedAt")
      .where((row) => row.id.in(rows.map((chapter) => chapter.storyId)))
      .all();
    const byId = new Map(stories.map((story) => [story.id, story]));

    return rows.flatMap((row) => {
      const story = byId.get(row.storyId);
      if (story === undefined || story.authorId === null) return [];

      return [
        {
          type,
          id: row.id,
          // The opening, not the whole chapter: enough for a moderator to see
          // what is on the page, with the link for the rest.
          body: `${row.title}\n${row.content.slice(0, CHAPTER_EXCERPT_CHARS)}`,
          authorId: story.authorId,
          hidden: row.hiddenAt !== null && row.hiddenAt !== undefined,
          reachable:
            row.publishedAt !== null && row.publishedAt !== undefined &&
            story.listedAt !== null && story.listedAt !== undefined,
          href: `/read/${story.slug}/${row.chapterNumber}`,
        },
      ];
    });
  }

  if (type === "PROFILE") {
    const rows = await db.orm.auth.User.select(
      "id",
      "username",
      "displayName",
      "bio",
      "hiddenDisplayName",
      "hiddenBio",
      "profileHiddenAt",
    )
      .where((row) => row.id.in(unique))
      .all();

    return rows.map((row) => {
      const hidden = row.profileHiddenAt !== null && row.profileHiddenAt !== undefined;
      // While hidden the words live in the `hidden*` columns, and the queue
      // still has to show the moderator what was taken down.
      const name = hidden ? row.hiddenDisplayName : row.displayName;
      const bio = hidden ? row.hiddenBio : row.bio;

      return {
        type,
        id: row.id,
        body: `${name ?? `@${row.username}`}\n${bio ?? ""}`.trim(),
        // The profile is its own author: suspending "the author" of a profile
        // report suspends the account the profile belongs to.
        authorId: row.id,
        hidden,
        href: `/profile/${row.username}`,
      };
    });
  }

  if (type === "CLUB") {
    const rows = await db.orm.clubs.BookClub.select(
      "id",
      "slug",
      "name",
      "description",
      "hiddenAt",
    )
      .where((row) => row.id.in(unique))
      .all();

    if (rows.length === 0) return [];

    // Answerable is whoever owns it now, which is the membership row, not
    // `creatorId` -- ownership transfers (see `services/clubs.ts`).
    const owners = await db.orm.clubs.ClubMembership.select("clubId", "userId")
      .where((row) => row.clubId.in(rows.map((club) => club.id)))
      .where((row) => row.role.eq("OWNER"))
      .all();
    const ownerOf = new Map(owners.map((owner) => [owner.clubId, owner.userId]));

    return rows.flatMap((row) => {
      const ownerId = ownerOf.get(row.id);
      if (ownerId === undefined) return [];

      return [
        {
          type,
          id: row.id,
          body: `${row.name}\n${row.description ?? ""}`.trim(),
          authorId: ownerId,
          hidden: row.hiddenAt !== null && row.hiddenAt !== undefined,
          href: `/clubs/${row.slug}`,
        },
      ];
    });
  }

  if (type === "READING_LIST") {
    const rows = await db.orm.lists.ReadingList.select(
      "id",
      "slug",
      "name",
      "description",
      "userId",
      "isPublic",
      "hiddenAt",
    )
      .where((row) => row.id.in(unique))
      .all();

    if (rows.length === 0) return [];

    /**
     * The notes are the list's words too, and what a report about a list is
     * as often about as its name. Shown after the name and description, one
     * per line, cut with the rest by `excerptOf`.
     */
    const notes = await db.orm.lists.ListEntry.select("listId", "note")
      .where((row) => row.listId.in(rows.map((list) => list.id)))
      .where((row) => row.note.isNotNull())
      .orderBy([(row) => row.addedAt.desc(), (row) => row.id.desc()])
      .all();
    const notesOf = new Map<string, string[]>();
    for (const row of notes) {
      if (!row.note) continue;
      notesOf.set(row.listId, [...(notesOf.get(row.listId) ?? []), row.note]);
    }

    return rows.map((row) => ({
      type,
      id: row.id,
      body: [row.name, row.description ?? "", ...(notesOf.get(row.id) ?? [])]
        .filter((line) => line.length > 0)
        .join("\n"),
      authorId: row.userId,
      hidden: row.hiddenAt !== null && row.hiddenAt !== undefined,
      // A private list is its owner's alone, so nobody else can have seen it.
      reachable: row.isPublic,
      href: `/lists/${row.slug}`,
    }));
  }

  if (type === "CHANNEL") {
    const rows = await db.orm.channels.BroadcastChannel.select(
      "id",
      "slug",
      "name",
      "description",
      "authorId",
      "hiddenAt",
    )
      .where((row) => row.id.in(unique))
      .all();

    return rows.map((row) => ({
      type,
      id: row.id,
      body: `${row.name}\n${row.description ?? ""}`.trim(),
      authorId: row.authorId,
      hidden: row.hiddenAt !== null && row.hiddenAt !== undefined,
      href: `/channels/${row.slug}`,
    }));
  }

  if (type === "AI_ANSWER") {
    const rows = await db.orm.moderation.AiAnswer.select("id", "userId", "surface", "content")
      .where((row) => row.id.in(unique))
      .all();

    // `authorId` is the reader it was shown to: nobody wrote it, and only
    // `DISMISS` is allowed, so it is never suspended.
    return rows.map((row) => ({
      type,
      id: row.id,
      body: `[${row.surface}]\n${row.content}`,
      authorId: row.userId,
      hidden: false,
      href: "/notifications",
    }));
  }

  const rows = await db.orm.channels.ChannelPost.select(
    "id",
    "title",
    "content",
    "channelId",
    "hiddenAt",
  )
    .where((row) => row.id.in(unique))
    .all();

  if (rows.length === 0) return [];

  const channels = await db.orm.channels.BroadcastChannel.select(
    "id",
    "slug",
    "authorId",
    "hiddenAt",
  )
    .where((row) => row.id.in(rows.map((post) => post.channelId)))
    .all();
  const owners = new Map(channels.map((channel) => [channel.id, channel]));

  return rows.flatMap((row) => {
    const channel = owners.get(row.channelId);
    if (channel === undefined) return [];

    return [
      {
        type,
        id: row.id,
        // The headline and the body, because a post's title is often the
        // whole of what was objected to.
        body: `${row.title}\n${row.content}`,
        authorId: channel.authorId,
        hidden: row.hiddenAt !== null && row.hiddenAt !== undefined,
        // A post in a channel that was taken down is out of everybody's sight.
        reachable: channel.hiddenAt === null || channel.hiddenAt === undefined,
        href: `/channels/${channel.slug}`,
      },
    ];
  });
}

/* Hiding and restoring ---------------------------------------------------- */

/**
 * Sets or clears `hiddenAt` on one row, whichever table it is in.
 *
 * A switch rather than three exported functions, so the only way to hide
 * something is to name one of the three types the contract allows -- the
 * compiler then refuses a fourth surface that forgot to add its table here.
 */
async function setHidden(
  tx: Tx,
  type: ReportTarget,
  id: string,
  hiddenAt: Temporal.Instant | null,
): Promise<void> {
  switch (type) {
    case "COMMENT":
      await tx.orm.engagement.Comment.where((row) => row.id.eq(id)).update({
        hiddenAt,
      });
      return;
    case "CLUB_DISCUSSION":
      await tx.orm.clubs.ClubDiscussion.where((row) => row.id.eq(id)).update({
        hiddenAt,
      });
      return;
    case "CHANNEL_POST":
      await tx.orm.channels.ChannelPost.where((row) => row.id.eq(id)).update({
        hiddenAt,
      });
      return;
    /**
     * A story or chapter is hidden by unlisting or unpublishing it, which
     * every read path already honours, with the original date kept aside so
     * restoring puts it back exactly where it was in "newest" and the rest.
     * Guarded on `hiddenAt` so hiding twice cannot overwrite the kept date
     * with the null the first hide left.
     */
    case "STORY":
      await tx.query(
        hiddenAt === null
          ? db.raw.sql`
              UPDATE "content"."story"
                 SET "listedAt" = "hiddenListedAt", "hiddenListedAt" = NULL, "hiddenAt" = NULL
               WHERE "id" = ${id} AND "hiddenAt" IS NOT NULL
            `.affectedCount().build()
          : db.raw.sql`
              UPDATE "content"."story"
                 SET "hiddenListedAt" = "listedAt", "listedAt" = NULL, "hiddenAt" = now()
               WHERE "id" = ${id} AND "hiddenAt" IS NULL
            `.affectedCount().build(),
      );
      return;
    case "CHAPTER":
      await tx.query(
        hiddenAt === null
          ? db.raw.sql`
              UPDATE "content"."chapter"
                 SET "publishedAt" = "hiddenPublishedAt", "hiddenPublishedAt" = NULL, "hiddenAt" = NULL
               WHERE "id" = ${id} AND "hiddenAt" IS NOT NULL
            `.affectedCount().build()
          : db.raw.sql`
              UPDATE "content"."chapter"
                 SET "hiddenPublishedAt" = "publishedAt", "publishedAt" = NULL, "hiddenAt" = now()
               WHERE "id" = ${id} AND "hiddenAt" IS NULL
            `.affectedCount().build(),
      );
      return;
    /**
     * A profile is hidden the way a story is: by moving what it says aside,
     * so every place a name, avatar or bio is drawn falls back to the
     * username and the monogram with no filter of its own. Guarded the same
     * way, so a second hide cannot overwrite the kept values with nulls.
     */
    case "PROFILE":
      await tx.query(
        hiddenAt === null
          ? db.raw.sql`
              UPDATE "auth"."user"
                 SET "displayName" = "hiddenDisplayName", "avatarUrl" = "hiddenAvatarUrl",
                     "bio" = "hiddenBio", "hiddenDisplayName" = NULL,
                     "hiddenAvatarUrl" = NULL, "hiddenBio" = NULL, "profileHiddenAt" = NULL
               WHERE "id" = ${id} AND "profileHiddenAt" IS NOT NULL
            `.affectedCount().build()
          : db.raw.sql`
              UPDATE "auth"."user"
                 SET "hiddenDisplayName" = "displayName", "hiddenAvatarUrl" = "avatarUrl",
                     "hiddenBio" = "bio", "displayName" = NULL, "avatarUrl" = NULL,
                     "bio" = NULL, "profileHiddenAt" = now()
               WHERE "id" = ${id} AND "profileHiddenAt" IS NULL
            `.affectedCount().build(),
      );
      return;
    /**
     * A club or channel goes whole: its name is usually what was objected to,
     * and there is nothing to blank a name to. `clubsBase` and `channelsBase`
     * filter on `hiddenAt`, and every club and channel read goes through them.
     */
    case "CLUB":
      await tx.orm.clubs.BookClub.where((row) => row.id.eq(id)).update({
        hiddenAt,
      });
      return;
    case "CHANNEL":
      await tx.orm.channels.BroadcastChannel.where((row) => row.id.eq(id)).update({
        hiddenAt,
      });
      return;
    // Nobody else can see it, so there is nothing to hide.
    case "AI_ANSWER":
      return;
    /**
     * A reading list goes whole too, notes and all; `listsBase` in
     * `services/reading-lists.ts` filters on `hiddenAt`.
     */
    case "READING_LIST":
      await tx.orm.lists.ReadingList.where((row) => row.id.eq(id)).update({
        hiddenAt,
      });
      return;
  }
}

/**
 * Hides a row and deletes every notification that quoted it.
 *
 * The sweep is the point: see the module header for why the copies go rather
 * than being blanked. One statement, keyed on the index
 * `notification_sourceType_sourceId_idx`, so a comment nobody was notified
 * about costs an index probe and no rows.
 */
async function hideContent(tx: Tx, type: ReportTarget, id: string): Promise<void> {
  await setHidden(tx, type, id, now());

  const plan = db.raw.sql`
    DELETE FROM "notifications"."notification"
     WHERE "sourceType" = ${type}
       AND "sourceId" = ${id}
  `
    .affectedCount()
    .build();

  await tx.query(plan);

  /**
   * Hiding a club or channel hides everything in it, so the bells quoting its
   * threads or posts go too -- each would otherwise link to a page that now
   * 404s.
   */
  if (type === "STORY") {
    await tx.query(
      db.raw.sql`
        DELETE FROM "notifications"."notification"
         WHERE "sourceType" = 'CHAPTER'
           AND "sourceId" IN (SELECT "id" FROM "content"."chapter" WHERE "storyId" = ${id})
      `.affectedCount().build(),
    );
    // Comment and reading list bells carry its title too.
    await tx.query(
      db.raw.sql`
        DELETE FROM "notifications"."notification"
         WHERE "sourceType" = 'COMMENT'
           AND "sourceId" IN (SELECT "id" FROM "engagement"."comment" WHERE "storyId" = ${id})
      `.affectedCount().build(),
    );
    const story = await tx.orm.content.Story.select("title")
      .where((row) => row.id.eq(id))
      .first();
    if (story) await removeListCopies(tx, id, story.title);
  } else if (type === "CLUB") {
    await tx.query(
      db.raw.sql`
        DELETE FROM "notifications"."notification"
         WHERE "sourceType" = 'CLUB_DISCUSSION'
           AND "sourceId" IN (SELECT "id" FROM "clubs"."clubDiscussion" WHERE "clubId" = ${id})
      `.affectedCount().build(),
    );
  } else if (type === "CHANNEL") {
    await tx.query(
      db.raw.sql`
        DELETE FROM "notifications"."notification"
         WHERE "sourceType" = 'CHANNEL_POST'
           AND "sourceId" IN (SELECT "id" FROM "channels"."channelPost" WHERE "channelId" = ${id})
      `.affectedCount().build(),
    );
  }
}

/* Reports ----------------------------------------------------------------- */

export interface ReportInput {
  targetType: ReportTarget;
  targetId: string;
  reason: ReportReason;
  details?: string | undefined;
}

/**
 * Files a report.
 *
 * The target has to be one the reporter can actually see: an id that names
 * nothing, or something already hidden, answers 404 rather than confirming
 * that a hidden row exists. Reporting your own post is refused -- deleting it
 * is right there, and the queue is for things you cannot fix yourself.
 *
 * **One open report per reporter per target**, which is not a unique index
 * because it cannot be: a target resolved today may legitimately be reported
 * again tomorrow, and no constraint can say "unique only while open". The
 * insert is therefore an `INSERT ... SELECT ... WHERE NOT EXISTS`, which two
 * requests arriving in the same instant can both pass -- read-committed shows
 * neither the other's uncommitted row. The leftover is one duplicate row in
 * the queue, and `resolveReport` sweeps every open report on a target rather
 * than only the one it was handed, so resolving either clears both. That is
 * the right behaviour regardless of the race: a moderator who has looked at a
 * comment has looked at it for everybody who reported it.
 */
export async function createReport(
  userId: string,
  input: ReportInput,
): Promise<Report> {
  // The fourth write seam a suspension stops. A suspended account filing
  // reports is the one that matters most here: somebody just told they may not
  // post has an obvious next move, and it is this queue.
  await assertNotSuspended(userId);

  const target = await loadTarget(input.targetType, input.targetId);

  // Hidden reads as absent here exactly as it does on every public list, and
  // so does a draft: nobody but its author could have seen it.
  if (!target || target.hidden || target.reachable === false) {
    throw HttpError.notFound(TARGET_NOT_FOUND);
  }

  if (target.authorId === userId) {
    throw HttpError.badRequest("You cannot report your own post.");
  }

  const details = input.details?.trim();

  const plan = db.raw.sql`
    INSERT INTO "moderation"."report"
      ("id", "reporterId", "targetType", "targetId", "reason", "details",
       "status", "createdAt", "updatedAt")
    SELECT gen_random_uuid()::text, ${userId}, ${input.targetType},
           ${input.targetId}, ${input.reason},
           NULLIF(${details ?? ""}::text, ''), 'OPEN', now(), now()
     WHERE NOT EXISTS (
       SELECT 1
         FROM "moderation"."report" AS existing
        WHERE existing."reporterId" = ${userId}
          AND existing."targetType" = ${input.targetType}
          AND existing."targetId" = ${input.targetId}
          AND existing."status" = 'OPEN'
     )
    RETURNING "id"
  `
    .returnsRow({ id: "pg/text@1" })
    .build();

  const [inserted] = await db.runtime().query(plan);

  // No row means the `NOT EXISTS` matched: this reporter already has one open
  // against this target. 409 rather than a silent success, so the UI can say
  // "you have already reported this" instead of implying a second one landed.
  if (!inserted) {
    throw HttpError.conflict("You have already reported this. We are looking.");
  }

  const report = await findReport(inserted.id);
  if (!report) throw HttpError.notFound(REPORT_NOT_FOUND);

  return report;
}

/**
 * Files a report about something a model wrote.
 *
 * The answer is stored with the report because most answers are stored
 * nowhere else. It is the reporter's copy, so a moderator reads it as their
 * claim about what was shown.
 */
export async function createAiAnswerReport(
  userId: string,
  input: {
    surface: AiSurface;
    question?: string | undefined;
    answer: string;
    reason: ReportReason;
    details?: string | undefined;
  },
): Promise<Report> {
  await assertNotSuspended(userId);

  const reportId = await db.transaction(async (tx) => {
    const answer = await tx.orm.moderation.AiAnswer.select("id").create({
      userId,
      surface: input.surface,
      content: input.question
        ? `Question: ${input.question}\n\nAnswer: ${input.answer}`
        : input.answer,
      createdAt: now(),
    });
    const report = await tx.orm.moderation.Report.select("id").create({
      reporterId: userId,
      targetType: "AI_ANSWER",
      targetId: answer.id,
      reason: input.reason,
      details: input.details?.trim() || null,
      createdAt: now(),
      updatedAt: now(),
    });
    return report.id;
  });

  const report = await findReport(reportId);
  if (!report) throw HttpError.notFound(REPORT_NOT_FOUND);
  return report;
}

interface ReportRow {
  id: string;
  reporterId: string | null;
  targetType: string;
  targetId: string;
  reason: string;
  details: string | null;
  status: string;
  action: string | null;
  note: string | null;
  resolvedById: string | null;
  resolvedAt: unknown;
  createdAt: unknown;
  updatedAt: unknown;
}

function reportsBase() {
  return db.orm.moderation.Report.select(
    "id",
    "reporterId",
    "targetType",
    "targetId",
    "reason",
    "details",
    "status",
    "action",
    "note",
    "resolvedById",
    "resolvedAt",
    "createdAt",
    "updatedAt",
  );
}

async function findReport(id: string): Promise<Report | null> {
  const row = await reportsBase()
    .where((report) => report.id.eq(id))
    .first();

  if (!row) return null;

  const [report] = await hydrateReports([row as ReportRow]);
  return report ?? null;
}

/**
 * Attaches each report's reporter, resolver and target.
 *
 * Grouped by target type, so a page of fifty mixed reports costs three target
 * queries and one user query rather than fifty of each.
 */
async function hydrateReports(rows: ReportRow[]): Promise<Report[]> {
  if (rows.length === 0) return [];

  const targets = new Map<string, TargetRow>();

  for (const type of REPORT_TARGETS) {
    const ids = rows
      .filter((row) => row.targetType === type)
      .map((row) => row.targetId);

    for (const target of await loadTargets(type, ids)) {
      targets.set(`${type}:${target.id}`, target);
    }
  }

  const findings = await findingsFor(
    rows.filter((row) => row.reporterId === null).map((row) => row.id),
  );

  const users = await usersByIds([
    ...rows.flatMap((row) => (row.reporterId ? [row.reporterId] : [])),
    ...rows.flatMap((row) => (row.resolvedById ? [row.resolvedById] : [])),
    ...[...targets.values()].map((target) => target.authorId),
  ]);

  return rows
    .map((row) => {
      // A report whose reporter was deleted drops out rather than failing the
      // whole page, the way `services/library.ts` drops a vanished book. The
      // *target* going is different and expected -- see `Report.target`.
      const reporter =
        row.reporterId === null ? null : users.get(row.reporterId);
      if (reporter === undefined) return null;

      const target = targets.get(`${row.targetType}:${row.targetId}`);
      const author = target ? users.get(target.authorId) : undefined;

      return {
        id: row.id,
        targetType: row.targetType as ReportTarget,
        targetId: row.targetId,
        reason: row.reason as ReportReason,
        details: row.details,
        status: row.status as ReportStatus,
        action: row.action === null ? null : (row.action as ReportAction),
        note: row.note,
        reporter,
        automated: findings.get(row.id) ?? null,
        resolvedBy:
          row.resolvedById === null
            ? null
            : (users.get(row.resolvedById) ?? null),
        resolvedAt: toIso(row.resolvedAt),
        createdAt: isoOf(row.createdAt),
        updatedAt: isoOf(row.updatedAt),
        target:
          target && author
            ? {
                type: target.type,
                id: target.id,
                // Whole for an AI answer: there is no page to read the rest on.
                excerpt:
                  target.type === "AI_ANSWER"
                    ? target.body
                    : excerptOf(target.body),
                version: versionOf(target.body),
                hidden: target.hidden,
                author,
                href: target.href,
              }
            : null,
      };
    })
    .filter((report): report is Report => report !== null);
}

/**
 * The classifier's working for each report it filed, keyed by report id.
 *
 * Read from `ai.ModerationDecision`, which is where a machine's call is
 * explained -- model, prompt version, a confidence per category. Two keyed
 * reads for a page, like every other hydration here. A report with no
 * decision behind it (the row was pruned, or filed by a version that recorded
 * none) simply has no finding and still renders.
 */
async function findingsFor(
  reportIds: string[],
): Promise<Map<string, AutomatedFinding>> {
  if (reportIds.length === 0) return new Map();

  const decisions = await db.orm.ai.ModerationDecision.select(
    "id",
    "reportId",
    "outcome",
    "category",
    "model",
    "promptVersion",
    "createdAt",
  )
    .where((row) => row.reportId.in(reportIds))
    .orderBy((row) => row.createdAt.desc())
    .all();

  if (decisions.length === 0) return new Map();

  const scores = await db.orm.ai.ModerationScore.select(
    "decisionId",
    "category",
    "confidence",
  )
    .where((row) => row.decisionId.in(decisions.map((row) => row.id)))
    .all();

  const findings = new Map<string, AutomatedFinding>();

  // Newest first: an edit can reuse an open report and rewrite its reason and
  // details, and the scores beside them have to be about the same words.
  for (const decision of decisions) {
    if (decision.reportId === null || findings.has(decision.reportId)) continue;
    if (decision.outcome !== "REVIEW" && decision.outcome !== "REJECT") continue;

    findings.set(decision.reportId, {
      outcome: decision.outcome,
      category: decision.category ?? null,
      model: decision.model,
      promptVersion: decision.promptVersion,
      scores: scores
        .filter((score) => score.decisionId === decision.id)
        .map((score) => ({
          category: score.category,
          confidence: Number(score.confidence),
        }))
        .sort((a, b) => b.confidence - a.confidence),
      decidedAt: isoOf(decision.createdAt),
    });
  }

  return findings;
}

/* The automated check ----------------------------------------------------- */

/** What the classifier is allowed to know about a row before judging it. */
export interface ModerationTarget {
  body: string;
  hidden: boolean;
}

/**
 * The text of one target, for the automated check.
 *
 * A narrow view of `loadTarget` rather than the function itself: the
 * classifier needs the words and whether somebody already took them down, and
 * has no business with who wrote them -- a score that could depend on the
 * author is one that eventually does.
 */
export async function readModerationTarget(
  type: ReportTarget,
  id: string,
): Promise<ModerationTarget | null> {
  const target = await loadTarget(type, id);
  // A private list is its owner's alone: its words are never sent to a model.
  if (!target || (type === "READING_LIST" && target.reachable === false)) return null;
  return { body: target.body, hidden: target.hidden };
}

export interface AutomatedReportInput {
  targetType: ReportTarget;
  targetId: string;
  reason: ReportReason;
  /** A sentence saying what was found and how sure; shown in the queue. */
  details: string;
  /** Take the content down now, rather than only asking somebody to look. */
  hide: boolean;
  /** Fingerprint of the text judged; compared with what a moderator had read. */
  contentHash?: string;
}

/**
 * Whether a ruling made at `ruledAt` was about the text now being judged.
 *
 * Words are compared, not times: a list's `updatedAt` moves when a story is
 * added. The time of the last write is only the fallback for a target with no
 * check recorded before the ruling.
 */
async function rulingCovers(input: AutomatedReportInput, ruledAt: number): Promise<boolean> {
  const decisions = await db.orm.ai.ModerationDecision.select("contentHash", "createdAt")
    .where((row) => row.targetType.eq(input.targetType))
    .where((row) => row.targetId.eq(input.targetId))
    .orderBy((row) => row.createdAt.desc())
    .all();
  const read = decisions.find((row) => Date.parse(String(row.createdAt)) <= ruledAt);
  if (read && input.contentHash !== undefined) return read.contentHash === input.contentHash;

  const writtenAt = await lastWrittenAt(input.targetType, input.targetId);
  return writtenAt === null || Date.parse(String(writtenAt)) <= ruledAt;
}

/**
 * When the owner last wrote to a target whose words can change. Null for the
 * kinds that cannot be edited. Hiding and restoring leave `updatedAt` alone.
 */
async function lastWrittenAt(type: ReportTarget, id: string): Promise<unknown> {
  const row =
    type === "CHANNEL_POST"
      ? await db.orm.channels.ChannelPost.select("updatedAt")
          .where((post) => post.id.eq(id))
          .first()
      : type === "READING_LIST"
        ? await db.orm.lists.ReadingList.select("updatedAt")
            .where((list) => list.id.eq(id))
            .first()
        : null;
  return row?.updatedAt ?? null;
}

/**
 * Files the automated check's finding, and hides the content if asked to.
 *
 * Returns the id of the report the finding now sits under, or null when
 * nothing was filed.
 *
 * **A person's ruling wins for the words they read.** If a moderator resolved a
 * report on this target and the text is still what was last checked before then,
 * this does nothing: a model re-reading it -- on a backfill, on a new prompt
 * version -- is not new information. Without this a dismissed
 * false positive would be re-hidden by the next run, and the override would be
 * an override only until the classifier got another turn.
 *
 * **One open automated report per target**, by the same `INSERT ... WHERE NOT
 * EXISTS` `createReport` uses and with the same tolerated race. A second run
 * that finds one open reuses it rather than stacking a duplicate.
 *
 * **The report is written before the content is hidden**, so there is no
 * moment at which something is hidden by a machine with nothing in the queue
 * saying so. A failure between the two leaves a visible comment and an open
 * report, which is the review outcome -- the safe way to be half done.
 *
 * Hiding goes through `hideContent`, so the notifications that quoted the row
 * are swept exactly as they are for a moderator. The author is told, and told
 * that it was automatic: a notice that read as a person's judgement would be
 * the one place in the app where generated output passed for human.
 */
export async function fileAutomatedReport(
  input: AutomatedReportInput,
): Promise<string | null> {
  const target = await loadTarget(input.targetType, input.targetId);
  if (!target) return null;

  const ruled = await db.orm.moderation.Report.select("resolvedAt")
    .where((row) => row.targetType.eq(input.targetType))
    .where((row) => row.targetId.eq(input.targetId))
    .where((row) => row.resolvedById.isNotNull())
    .orderBy((row) => row.resolvedAt.desc())
    .first();

  // A ruling is about the words a moderator read, not ones written since.
  if (ruled && (await rulingCovers(input, Date.parse(String(ruled.resolvedAt))))) {
    return null;
  }

  const plan = db.raw.sql`
    INSERT INTO "moderation"."report"
      ("id", "targetType", "targetId", "reason", "details",
       "status", "createdAt", "updatedAt")
    SELECT gen_random_uuid()::text, ${input.targetType}, ${input.targetId},
           ${input.reason}, ${input.details.slice(0, DETAILS_MAX_LENGTH)},
           'OPEN', now(), now()
     WHERE NOT EXISTS (
       SELECT 1
         FROM "moderation"."report" AS existing
        WHERE existing."reporterId" IS NULL
          AND existing."targetType" = ${input.targetType}
          AND existing."targetId" = ${input.targetId}
          AND existing."status" = 'OPEN'
     )
    RETURNING "id"
  `
    .returnsRow({ id: "pg/text@1" })
    .build();

  const [inserted] = await db.runtime().query(plan);

  // A reused report describes what was found now, not on the earlier words.
  if (!inserted) {
    await db.orm.moderation.Report.where((row) => row.targetType.eq(input.targetType))
      .where((row) => row.targetId.eq(input.targetId))
      .where((row) => row.reporterId.isNull())
      .where((row) => row.status.eq("OPEN"))
      .update({ reason: input.reason, details: input.details.slice(0, DETAILS_MAX_LENGTH) });
  }

  const reportId =
    inserted?.id ??
    (
      await db.orm.moderation.Report.select("id")
        .where((row) => row.targetType.eq(input.targetType))
        .where((row) => row.targetId.eq(input.targetId))
        .where((row) => row.reporterId.isNull())
        .where((row) => row.status.eq("OPEN"))
        .first()
    )?.id ??
    null;

  if (input.hide && !target.hidden) {
    await db.transaction((tx) => hideContent(tx, input.targetType, input.targetId));
    // An automated hide has no moderator request for app.ts to clear the
    // public read cache after, so it clears it here, once committed.
    invalidateReadCache();

    notify({
      event: "content-hidden",
      userId: target.authorId,
      title: `Your ${TARGET_WORDS[input.targetType]} was hidden for review`,
      reason:
        `An automated check flagged it for possible ${REASON_WORDS[input.reason]}. ` +
        "A moderator will look at it and restore it if the check was wrong.",
      href: target.href,
    });
  }

  return reportId;
}

export interface ReportQuery {
  /** Undefined lists both. The queue's default is `OPEN`; the route sets it. */
  status?: ReportStatus | undefined;
  targetType?: ReportTarget | undefined;
  reason?: ReportReason | undefined;
  page: number;
  limit: number;
}

/**
 * The moderation queue. Administrators only.
 *
 * Newest first with `id` as the tie-breaker, the same ordering every other
 * paginated list in the app uses and for the same reason: two reports filed in
 * the same millisecond must not be able to swap places between pages and show
 * one of them twice.
 */
export async function listReports(
  callerId: string,
  query: ReportQuery,
): Promise<Page<Report>> {
  await assertAdmin(callerId);

  let collection = reportsBase();

  if (query.status !== undefined) {
    const status = query.status;
    collection = collection.where((row) => row.status.eq(status));
  }
  if (query.targetType !== undefined) {
    const targetType = query.targetType;
    collection = collection.where((row) => row.targetType.eq(targetType));
  }
  if (query.reason !== undefined) {
    const reason = query.reason;
    collection = collection.where((row) => row.reason.eq(reason));
  }

  const totals = await collection.aggregate((aggregate) => ({
    total: aggregate.count(),
  }));

  if (totals.total === 0) return emptyPage(query.page, query.limit);

  const rows = await collection
    .orderBy([(row) => row.createdAt.desc(), (row) => row.id.desc()])
    .offset((query.page - 1) * query.limit)
    .limit(query.limit)
    .all();

  const items = await hydrateReports(rows as ReportRow[]);
  const total = totals.total;

  return {
    items,
    page: query.page,
    limit: query.limit,
    total,
    totalPages: Math.ceil(total / query.limit),
    hasMore: query.page * query.limit < total,
  };
}

export interface ResolveInput {
  action: ReportAction;
  note?: string | undefined;
  /** `ReportedContent.version` as the moderator saw it. */
  version?: string;
}

/**
 * Closes a report, and does the thing it was closed with.
 *
 * The three actions, and what each one means:
 *
 * - `HIDE` hides the content and deletes the notifications that copied it.
 * - `SUSPEND` does all of that *and* stops the author posting. Never one
 *   without the other: suspending somebody over a post left standing says the
 *   post was fine and the person was not, which is not a judgement this queue
 *   is for.
 * - `DISMISS` is the undo. It restores content an earlier call hid, and lifts
 *   a suspension *this same report* imposed -- knowable, because the report
 *   records the action it took. It deliberately does not lift a suspension
 *   some other report imposed: that call was made about other content and is
 *   not this one's to reverse.
 *
 * Re-resolving an already-resolved report is therefore allowed and is the
 * documented path back from a wrong call. It overwrites `resolvedBy` and
 * `resolvedAt`, so the queue records the current judgement rather than a
 * history of them; a history is an append-only second table and nobody has
 * asked for one.
 *
 * Every *open* report on the same target is closed alongside, with the same
 * action and resolver. Ten people reporting one comment is one decision.
 */
export async function resolveReport(
  callerId: string,
  reportId: string,
  input: ResolveInput,
): Promise<Report> {
  await assertAdmin(callerId);

  const report = await reportsBase()
    .where((row) => row.id.eq(reportId))
    .first();

  if (!report) throw HttpError.notFound(REPORT_NOT_FOUND);

  const targetType = report.targetType as ReportTarget;
  const target = await loadTarget(targetType, report.targetId);

  if (input.action !== "DISMISS" && targetType === "AI_ANSWER") {
    throw HttpError.badRequest("An AI answer can only be reviewed and closed.");
  }

  if (input.action !== "DISMISS" && !target) {
    // Nothing to hide and nobody to suspend: the row went before a moderator
    // got to it. Dismissing still works, which is how such a report is closed.
    throw HttpError.notFound(
      "That content no longer exists, so it can only be dismissed.",
    );
  }

  // A dismissal approves what the moderator read. An open report can outlive
  // that text, and approving the new words unseen would restore and protect them.
  if (
    input.action === "DISMISS" &&
    input.version !== undefined &&
    target &&
    versionOf(target.body) !== input.version
  ) {
    throw HttpError.conflict(
      "That content changed after you opened it. Read it again before dismissing.",
    );
  }

  if (input.action === "SUSPEND" && target) {
    await assertSuspendable(target.authorId);
  }

  const timestamp = now();

  /**
   * The content, the account and the report change together or not at all.
   * They used to be separate statements, so a failure part-way left content
   * hidden under a report still open, or an account suspended by a report
   * that never recorded doing it.
   */
  const swept = await db.transaction(async (tx) => {
    if (input.action === "HIDE" || input.action === "SUSPEND") {
      await hideContent(tx, targetType, report.targetId);
    } else if (target?.hidden) {
      await setHidden(tx, targetType, report.targetId, null);
    }

    if (input.action === "SUSPEND" && target) {
      await tx.orm.auth.User.where((user) => user.id.eq(target.authorId)).update({
        suspendedAt: timestamp,
        updatedAt: timestamp,
      });
    }

    // The undo half of a suspension: only for the report that imposed it.
    if (input.action === "DISMISS" && report.action === "SUSPEND" && target) {
      await tx.orm.auth.User.where((user) => user.id.eq(target.authorId)).update({
        suspendedAt: null,
        updatedAt: timestamp,
      });
    }

    const note = input.note?.trim();

    /**
     * One statement for the report itself and every other open report on the
     * same target. `OR` rather than two updates, so a moderator cannot see a
     * half-resolved queue between them.
     *
     * `RETURNING "reporterId"` is what makes the reporters tellable: the sweep
     * already knows every person who asked about this target, and a second
     * query to find them again could only disagree with it.
     */
    const plan = db.raw.sql`
      UPDATE "moderation"."report"
         SET "status" = 'RESOLVED',
             "action" = ${input.action},
             "note" = NULLIF(${note ?? ""}::text, ''),
             "resolvedById" = ${callerId},
             "resolvedAt" = now(),
             "updatedAt" = now()
       WHERE "id" = ${reportId}
          OR ("targetType" = ${report.targetType}
              AND "targetId" = ${report.targetId}
              AND "status" = 'OPEN')
      RETURNING "reporterId"
    `
      .returnsRow({ reporterId: { codecId: "pg/text@1", nullable: true } })
      .build();

    return (await tx.query(plan)) as {
      reporterId: string | null;
    }[];
  });

  const resolved = await findReport(reportId);
  if (!resolved) throw HttpError.notFound(REPORT_NOT_FOUND);

  announceOutcome({
    action: input.action,
    reason: report.reason as ReportReason,
    targetType,
    target,
    callerId,
    // The automated check has no bell to ring.
    reporterIds: swept.flatMap((row) =>
      row.reporterId === null ? [] : [row.reporterId],
    ),
    restoredFromAutomatedHide:
      input.action === "DISMISS" &&
      report.reporterId === null &&
      target?.hidden === true,
  });

  return resolved;
}

/**
 * Tells the people a resolution is about: the author it was applied to, and
 * everybody who reported it.
 *
 * **Issued after the writes, never inside them.** `notify` is fire-and-forget
 * by design, and a notification about a resolution that then failed to commit
 * would be the one kind of moderation message that cannot be taken back.
 *
 * Two audiences and two types, rather than one type with two meanings. The
 * author is being told a rule was applied to them and needs to know which; a
 * reporter is being told their report was read and needs to know nothing about
 * the author at all. Folding them together would mean one row whose wording
 * had to be safe for both, which is how a moderation notice ends up saying
 * nothing.
 */
function announceOutcome(input: {
  action: ReportAction;
  reason: ReportReason;
  targetType: ReportTarget;
  target: TargetRow | null;
  callerId: string;
  reporterIds: string[];
  restoredFromAutomatedHide: boolean;
}): void {
  const { action, reason, targetType, target } = input;
  const thing = TARGET_WORDS[targetType];

  /**
   * The one `DISMISS` an author does hear about. They were told a machine hid
   * their post; a moderator has now said the machine was wrong, and leaving
   * that unsaid would leave them believing they broke a rule. Sent as the same
   * notification type as the notice it corrects, so a reader who muted
   * moderation notices is not told about the undo of something they never saw.
   */
  if (target && input.restoredFromAutomatedHide) {
    notify({
      event: "content-hidden",
      userId: target.authorId,
      title: `Your ${thing} is visible again`,
      reason:
        "A moderator reviewed the automated check that hid it and found nothing wrong.",
      href: target.href,
    });
  }

  /**
   * The author, but only when something was actually done to them. A
   * `DISMISS` means the report was not upheld, so there is nothing to tell
   * them about -- and telling somebody "you were reported and we decided you
   * were fine" hands them a grievance they did not have.
   */
  if (target && (action === "HIDE" || action === "SUSPEND")) {
    notify({
      event: "content-hidden",
      userId: target.authorId,
      title:
        action === "SUSPEND"
          ? `Your ${thing} was hidden and your account suspended`
          : `Your ${thing} was hidden`,
      reason: `A moderator hid it for ${REASON_WORDS[reason]}.`,
      /**
       * The link goes where the content was, which for a hidden row is a page
       * that no longer shows it. That is the honest destination: there is no
       * "your hidden content" surface, and inventing a link to one here would
       * be inventing the surface.
       */
      href: target.href,
    });
  }

  const outcome =
    targetType === "AI_ANSWER"
      ? "We reviewed the answer you reported."
      : action === "DISMISS"
      ? "We looked at it and took no action."
      : action === "SUSPEND"
        ? "The content was hidden and the account suspended."
        : "The content was hidden.";

  for (const reporterId of new Set(input.reporterIds)) {
    // A moderator resolving their own report has just been told by doing it.
    if (reporterId === input.callerId) continue;

    notify({
      event: "report-resolved",
      userId: reporterId,
      title: `Your report on ${targetType === "AI_ANSWER" ? "an" : "a"} ${thing} was reviewed`,
      description: outcome,
    });
  }
}

/**
 * Lifts a suspension, on its own.
 *
 * **The gap this closes.** A suspension could only be undone through the
 * report that imposed it -- `DISMISS` on that row clears the column -- which
 * made the undo depend on a row that can legitimately disappear. Delete the
 * reporter's account and the report goes with it, and the suspension outlives
 * the only thing that could lift it: the account is then locked out until
 * somebody writes SQL. This is that statement, with an administrator and an
 * audit trail in front of it.
 *
 * It deliberately does *not* touch the reports. A suspension and the report
 * that prompted it are different facts -- the queue records what a moderator
 * decided at the time, and reopening a resolved report to say "and then we
 * changed our minds" would lose the first decision rather than add to it.
 * Nothing re-hides content either: reinstating somebody says they may write
 * again, not that what they wrote was fine.
 *
 * Idempotent in effect but not in answer: reinstating an account in good
 * standing is a 409 rather than a silent success, because a moderator who
 * clicked it expected somebody to be suspended and should be told they were
 * not.
 */
export async function reinstateUser(
  callerId: string,
  userId: string,
): Promise<ModerationUser> {
  await assertAdmin(callerId);

  const user = await db.orm.auth.User.select(
    "id",
    "username",
    "displayName",
    "avatarUrl",
    "suspendedAt",
  )
    .where((row) => row.id.eq(userId))
    .first();

  if (!user) throw HttpError.notFound("That account could not be found.");

  if (user.suspendedAt === null || user.suspendedAt === undefined) {
    throw HttpError.conflict("That account is not suspended.");
  }

  await db.orm.auth.User.where((row) => row.id.eq(userId)).update({
    suspendedAt: null,
    updatedAt: now(),
  });

  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName ?? null,
    avatarUrl: user.avatarUrl ?? null,
  };
}

/**
 * Refuses to suspend an administrator.
 *
 * A guard rather than a rule about who reports whom: the queue is reachable by
 * every administrator, and one of them locking the others out -- deliberately
 * or by mis-clicking a row -- is the failure that has no in-app way back.
 * Lifting an administrator's account is a database statement either way, so
 * this only ever refuses something that would have needed one.
 */
async function assertSuspendable(userId: string): Promise<void> {
  const row = await db.orm.auth.User.select("isAdmin")
    .where((user) => user.id.eq(userId))
    .first();

  if (row?.isAdmin === true) {
    throw HttpError.conflict(
      "An administrator cannot be suspended from the moderation queue.",
    );
  }
}
