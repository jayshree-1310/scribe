/**
 * Notifications: the one place anything is told to anybody.
 *
 * Seven things are decided here and nowhere else.
 *
 * - **There is one `notify()`, and the services call it.** Not the routes:
 *   `createComment` has two callers' worth of reasons to exist and exactly one
 *   place a comment is written, so the notification belongs beside the write,
 *   where a second caller cannot forget it. The same rule `evaluateBadges`
 *   follows, and for the same reason.
 * - **A caller names an event, not an audience.** `notify({ event:
 *   "channel-post", ... })` says what happened; who hears about it is decided
 *   below, by the resolver for that event. A service that knew its own
 *   audience would be a second copy of the subscription rules, and the day
 *   they disagreed the quiet one would look like a bug in the other feature.
 * - **Fan-out is one statement, whatever the audience.** Each resolver is a
 *   single `INSERT ... SELECT` whose `SELECT` *is* the audience -- subscribers,
 *   members, followers. A channel with ten thousand subscribers is one round
 *   trip and no array in this process's memory, a deleted subject inserts
 *   nothing instead of breaching a foreign key, and the actor is excluded by
 *   the same `WHERE` rather than by a second query. The shape
 *   `services/analytics.ts` uses for the same reasons.
 * - **Nobody is told about their own action.** Every resolver carries
 *   `<> actor` in that `WHERE`, so it is a property of the statement and not a
 *   filter somebody has to remember. `BADGE_EARNED` is the deliberate
 *   exception and the only type with a null actor: nobody else caused it.
 * - **A mute is part of the audience, not a filter after it.** Every resolver
 *   carries `NOT EXISTS (... auth."notificationMute" ...)` for the type it
 *   writes, in the same `WHERE` that selects the recipients -- so a muted
 *   reader is never a row, rather than a row nobody shows. Filtering on the
 *   read side would have meant storing what somebody asked not to be told and
 *   trusting six query paths to remember; this way the rule is enforced by
 *   the one statement that could break it. The preferences behind it are
 *   `services/preferences.ts`, and the cost is one indexed lookup per
 *   recipient. The list of types that honour a mute is therefore exactly the
 *   list of resolvers below, and a seventh type that forgets the clause is a
 *   type nobody can turn off.
 * - **The actor is a join; the subject is a copy.** See the header of
 *   `notifications.Notification` in the contract for why those two fields are
 *   treated differently. Because the excerpt is a copy, every fan-out that
 *   quotes something a moderator can hide also records *what* it quoted, in
 *   `sourceType` / `sourceId`. That is the only handle `hideContent` in
 *   `services/moderation.ts` has on the copies, and without it hiding a
 *   comment would leave it legible in somebody's bell. `BADGE_EARNED` quotes
 *   nothing hideable and leaves both null.
 * - **Nothing is kept forever, and the reader can say when.** Every row here
 *   is a pointer to content that outlives it, so a notification is the one
 *   thing in this codebase that is safe to delete on a timer. Two ceilings do
 *   it -- a week after it was read, a month after it arrived either way -- and
 *   `clearRead` lets somebody who does not want to wait empty the read half
 *   now. The sweep rides on the list read rather than a scheduler; see
 *   `maybePrune` for what that buys and what it costs.
 *
 * `notify` is fire-and-forget by construction: it returns `void`, so a handler
 * *cannot* await it, and it swallows its own failures into the log. Nobody
 * waits to post a comment while five hundred rows are written, and a fan-out
 * that fails must never fail the write it followed. `flushNotifications` is
 * the one seam that settles those writes -- for the tests, for a shutdown, and
 * for `deleteAccount`, which cannot open its transaction while a row naming
 * the leaving account is still in flight.
 *
 * **One event may have two audiences.** `story-comment` resolves through two
 * statements, not one: the reply's parent, if it had one, and the story's
 * author. They are mutually exclusive by construction -- `notifyCommentParent`
 * joins `reply."parentId"` and so selects nothing for a top-level comment,
 * while `notifyStoryAuthor` carries `parentId IS NULL` and so selects nothing
 * for a reply -- so exactly one of the two fires for any comment and nobody
 * gets told the same thing twice. The alternative, deciding which to run in
 * `fanOut`, would have put "is this a reply?" in two places. `list-addition`
 * is the other: the list's followers and the story's author, with the author
 * left out of the first so one addition is one row.
 *
 * **What is deliberately not notified.** A rating is not: a score with no
 * words is not something to interrupt somebody with. A new follower is not --
 * `services/users.ts` would be the caller, and the profile already shows the
 * count. A new follower of a *reading list* is (`LIST_FOLLOW`), because a
 * list has no comments, ratings or analytics to tell its owner anybody reads
 * it; see `notifyListOwner`. A like is not, for the rating's reason: there is
 * nothing to read.
 * Each is a row in `NotificationType` and a resolver below, and none of them
 * is a change to anything else.
 */

import { blockedIds } from "./blocks.js";
import { Temporal } from "temporal-polyfill";
import { db } from "../prisma/db.js";
import { or } from "@prisma/orm-postgres/orm-client";
import { HttpError } from "../lib/http-error.js";
import { logger } from "../lib/logger.js";
import { toIso } from "./stories.js";

/** `now()` in the spelling the timestamp codec writes. */
function now(): Temporal.Instant {
  return Temporal.Now.instant();
}

/* Shapes returned to the client ------------------------------------------ */

export const NOTIFICATION_TYPES = [
  "CHANNEL_POST",
  "COMMENT_REPLY",
  "STORY_COMMENT",
  "CLUB_DISCUSSION",
  "NEW_STORY",
  "NEW_CHAPTER",
  "BADGE_EARNED",
  "LEVEL_UP",
  "CONTENT_HIDDEN",
  "REPORT_RESOLVED",
  "BETA_FEEDBACK",
  "BETA_REPLY",
  "LIST_ADDITION",
  "LIST_FOLLOW",
  "STORY_ADDED_TO_LIST",
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** The same four fields every other author summary carries, and no more. */
export interface NotificationActor {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface Notification {
  id: string;
  type: NotificationType;
  /** The channel, club, story or badge this is about. */
  title: string;
  /** A line of the thing itself, or null where there is no body to quote. */
  excerpt: string | null;
  /** Where clicking it goes, as a web-app path. */
  href: string;
  /** Null until read. */
  readAt: string | null;
  createdAt: string;
  /** Null for `BADGE_EARNED`; nobody else caused it. */
  actor: NotificationActor | null;
}

/**
 * The shared page shape, plus the count the bell draws.
 *
 * `unreadCount` is the whole account's, never the page's and never the
 * filter's: a reader looking at page three of their read notifications still
 * has the same number of unread ones, and a badge that changed when they
 * paged would be telling them something that did not happen.
 */
export interface NotificationPage {
  items: Notification[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
  unreadCount: number;
}

export const MAX_PAGE_SIZE = 50;

/**
 * How much of a post or a reply is quoted.
 *
 * Cut in SQL rather than here, so the audience still never enters this
 * process: the excerpt is written by the same statement that chooses who
 * receives it.
 */
export const EXCERPT_LENGTH = 180;

/*
 * A fan-out that copies words ends in `FOR SHARE OF` the rows it quotes. An
 * edit or delete then waits until the copies exist, and can reach them.
 */

const NOTIFICATION_NOT_FOUND = "That notification could not be found.";

/* Events ----------------------------------------------------------------- */

/**
 * What a service reports, in its own vocabulary.
 *
 * Every variant names one row that has just been written and who wrote it, and
 * nothing else -- the resolver reads the rest back. Passing the rendered text
 * in would put the wording in five services instead of one, and passing the
 * audience in would put the subscription rules there.
 *
 * `badge-earned` is the one that carries text, because there is nothing to
 * read it back from: the badge catalogue is an array in
 * `services/gamification.ts` rather than a table (see that file's header), so
 * the caller is the only place the name and the description exist. Taking them
 * as arguments also keeps this module from importing that one, which imports
 * this one.
 */
export type NotificationEvent =
  | { event: "channel-post"; actorId: string; postId: string }
  | { event: "story-comment"; actorId: string; commentId: string }
  | { event: "club-discussion"; actorId: string; discussionId: string }
  | { event: "story-listed"; actorId: string; storyId: string }
  /** A chapter went live for the first time, by hand or on its schedule. */
  | { event: "chapter-published"; actorId: string; chapterId: string }
  | {
      event: "badge-earned";
      userId: string;
      name: string;
      description: string;
    }
  /**
   * A level crossed. Carries the words rather than the number for the same
   * reason `badge-earned` carries the badge's name: the ladders live in
   * `services/gamification.ts`, and taking the rendered title as an argument
   * is what keeps this module from importing the one that imports it.
   */
  | { event: "level-up"; userId: string; title: string; description: string }
  /**
   * Somebody's own content was hidden by a moderator, and the reason. The one
   * event that is bad news, and the only one whose recipient is the person the
   * write was performed *against* rather than an audience for it.
   *
   * Deliberately carries no `sourceType` / `sourceId`. Those exist so
   * `hideContent` can delete notifications that *quote* hidden content, and
   * this one does not quote it -- it is a notice about the hiding. Recording
   * the source would put the notice in the path of the next sweep of the same
   * row, which would delete the author's only explanation.
   */
  | { event: "content-hidden"; userId: string; title: string; reason: string; href: string }
  /** A report the recipient filed reached an outcome, either way. */
  | {
      event: "report-resolved";
      userId: string;
      title: string;
      description: string;
    }
  /** A beta reader left feedback on a story; see `services/beta.ts`. */
  | { event: "beta-feedback"; actorId: string; feedbackId: string }
  /** The author replied to a beta reader's feedback; see `services/beta.ts`. */
  | { event: "beta-reply"; actorId: string; feedbackId: string }
  /** A story was added to a reading list; see `services/reading-lists.ts`. */
  | { event: "list-addition"; actorId: string; entryId: string }
  /** Somebody followed a reading list; the actor is the new follower. */
  | { event: "list-follow"; actorId: string; listId: string };

/* Fan-out ---------------------------------------------------------------- */

/**
 * In-flight fan-out writes.
 *
 * The same seam `services/analytics.ts` and `services/gamification.ts` keep,
 * and for the same three callers: a test that asserts an event notified
 * somebody, a shutdown that should not drop a write already issued, and
 * `deleteAccount`, whose transaction would otherwise race a row naming the
 * account it is deleting.
 */
const pending = new Set<Promise<unknown>>();

/**
 * Settles every fan-out write issued so far.
 *
 * **Drain this last.** A badge award is itself fire-and-forget and calls
 * `notify` when it lands, so a notification can be issued *after* this returns
 * by work `flushBadges` has not settled yet. Draining the two in parallel --
 * `Promise.all([flushBadges(), flushNotifications()])` -- therefore loses the
 * badge notification about one time in ten, which is the worst kind of flake:
 * rare, real, and about the one write nobody is watching. Every caller awaits
 * `flushBadges()` first and this second, and the comment at each of them says
 * so.
 */
export async function flushNotifications(): Promise<void> {
  while (pending.size > 0) await Promise.all([...pending]);
}

/**
 * Tells whoever should hear about `event`.
 *
 * `void`, so no handler can accidentally make somebody wait for it, and no
 * failure here can fail the write it followed. Call it from the service that
 * performed that write, immediately after the transaction commits -- inside
 * one, a rollback would leave notifications about something that never
 * happened.
 */
export function notify(event: NotificationEvent): void {
  const work = fanOut(event).catch((error: unknown) => {
    // A notification is never worth a failed request. Warn rather than error,
    // the level `services/analytics.ts` logs a dropped event at: a broken
    // fan-out should be visible without being paged on.
    logger.warn({ err: error, event: event.event }, "notifications: fan-out failed");
  });

  pending.add(work);
  void work.finally(() => pending.delete(work));
}

async function fanOut(event: NotificationEvent): Promise<void> {
  switch (event.event) {
    case "channel-post":
      return notifySubscribers(event.postId);
    case "story-comment":
      return notifyComment(event.commentId);
    case "club-discussion":
      return notifyClub(event.discussionId);
    case "story-listed":
      return notifyFollowers(event.storyId);
    case "chapter-published":
      return notifyChapterReaders(event.chapterId);
    case "badge-earned":
      return notifyEarner(event.userId, event.name, event.description);
    case "level-up":
      return notifyPlain(
        event.userId,
        "LEVEL_UP",
        event.title,
        event.description,
        "/badges",
      );
    case "content-hidden":
      return notifyPlain(
        event.userId,
        "CONTENT_HIDDEN",
        event.title,
        event.reason,
        event.href,
      );
    case "report-resolved":
      return notifyPlain(
        event.userId,
        "REPORT_RESOLVED",
        event.title,
        event.description,
        "/notifications",
      );
    case "beta-feedback":
      return notifyBetaFeedback(event.feedbackId);
    case "beta-reply":
      return notifyBetaReply(event.feedbackId);
    case "list-addition":
      return notifyListAddition(event.entryId);
    case "list-follow":
      return notifyListOwner(event.listId, event.actorId);
  }
}

/**
 * Both audiences a story added to a list has: the list's followers, and the
 * story's author. Sequential for `notifyComment`'s reason.
 */
async function notifyListAddition(entryId: string): Promise<void> {
  await notifyListFollowers(entryId);
  await notifyListedAuthor(entryId);
}

/**
 * A story added to a reading list, to the list's followers.
 *
 * Only for a public list that is not taken down, and only for a story
 * readers can open. **Coalesced per list:** a follower who still has an
 * unread `LIST_ADDITION` for this list is not told again, so a curator adding
 * twenty stories in one sitting rings each follower's bell once rather than
 * twenty times; the list page shows everything that was added, newest first.
 *
 * A follower who wrote the story is left out: they hear about it as its
 * author, from `notifyListedAuthor`, and one addition is one row. A catalogue
 * book's author is a record nobody signs in as, so that exclusion is for
 * Scribe stories only.
 *
 * The excerpt names the story, never the curator's note. The list is the
 * source, so a moderator taking it down sweeps these, and so does deleting it.
 */
async function notifyListFollowers(entryId: string): Promise<void> {
  const plan = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "excerpt", "href",
       "sourceType", "sourceId", "createdAt")
    SELECT gen_random_uuid()::text,
           follower."userId",
           'LIST_ADDITION',
           list."userId",
           list."name",
           left('Added ' || story."title", ${EXCERPT_LENGTH}),
           '/lists/' || list."slug",
           'READING_LIST',
           list."id",
           now()
      FROM "lists"."listEntry" AS entry
      JOIN "lists"."readingList" AS list ON list."id" = entry."listId"
      JOIN "content"."story" AS story ON story."id" = entry."storyId"
      JOIN "lists"."listFollower" AS follower ON follower."listId" = list."id"
     WHERE entry."id" = ${entryId}
       AND list."isPublic"
       AND list."hiddenAt" IS NULL
       AND story."listedAt" IS NOT NULL
       AND follower."userId" <> list."userId"
       AND NOT (story."source" = 'SCRIBE' AND follower."userId" = story."authorId")
       AND NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = follower."userId"
                AND mute."type" = 'LIST_ADDITION'
           )
       AND NOT EXISTS (
             SELECT 1 FROM "notifications"."notification" AS earlier
              WHERE earlier."sourceType" = 'READING_LIST'
                AND earlier."sourceId" = list."id"
                AND earlier."userId" = follower."userId"
                AND earlier."type" = 'LIST_ADDITION'
                AND earlier."readAt" IS NULL
           )
       FOR SHARE OF list, story
  `.affectedCount().build();

  await db.runtime().query(plan);
}

/**
 * A story added to a public reading list, to the story's author.
 *
 * Only for a Scribe story: a catalogue book's author is a record nobody signs
 * in as. Only for a public list that is not taken down and a story readers can
 * open, and never when the curator added their own story. A list made public
 * later does not announce what it already held.
 *
 * Two rules keep the bell quiet, as for list follows:
 *
 * - **Coalesced per list:** while the author has an unread one for this list,
 *   more of their stories added to it add nothing.
 * - **Once per story per list,** read or not, so removing a story and adding
 *   it again cannot be used to ring the author's bell. The row has no story
 *   id, so the story is matched by its title in the excerpt; a story retitled
 *   in between can be announced once more, which is harmless.
 *
 * The title is the list's name and the excerpt the story's title, never the
 * curator's note. The list is the source, so hiding or deleting it sweeps
 * these with the additions.
 */
async function notifyListedAuthor(entryId: string): Promise<void> {
  const plan = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "excerpt", "href",
       "sourceType", "sourceId", "createdAt")
    SELECT gen_random_uuid()::text,
           story."authorId",
           'STORY_ADDED_TO_LIST',
           list."userId",
           list."name",
           left(story."title", ${EXCERPT_LENGTH}),
           '/lists/' || list."slug",
           'READING_LIST',
           list."id",
           now()
      FROM "lists"."listEntry" AS entry
      JOIN "lists"."readingList" AS list ON list."id" = entry."listId"
      JOIN "content"."story" AS story ON story."id" = entry."storyId"
     WHERE entry."id" = ${entryId}
       AND list."isPublic"
       AND list."hiddenAt" IS NULL
       AND story."listedAt" IS NOT NULL
       AND story."source" = 'SCRIBE'
       AND story."authorId" <> list."userId"
       AND NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = story."authorId"
                AND mute."type" = 'STORY_ADDED_TO_LIST'
           )
       AND NOT EXISTS (
             SELECT 1 FROM "notifications"."notification" AS earlier
              WHERE earlier."sourceType" = 'READING_LIST'
                AND earlier."sourceId" = list."id"
                AND earlier."userId" = story."authorId"
                AND earlier."type" = 'STORY_ADDED_TO_LIST'
                AND (earlier."readAt" IS NULL
                     OR earlier."excerpt" = left(story."title", ${EXCERPT_LENGTH}))
           )
       FOR SHARE OF list, story
  `.affectedCount().build();

  await db.runtime().query(plan);
}

/**
 * A new follower, to the reading list's owner.
 *
 * A list gets no comments, ratings or analytics, so a follow is the only
 * sign its owner has that anybody reads it. That is why this is notified when
 * following a person is not (see the module header).
 *
 * Only for a public list that is not taken down, and only while the follow
 * still exists: this runs after the commit, and a follower who left in
 * between is not announced. Two rules keep the bell quiet:
 *
 * - **Coalesced per list,** as additions are: while the owner has an unread
 *   `LIST_FOLLOW` for this list, later follows add nothing. The list page
 *   shows the follower count. One from somebody the owner has blocked does
 *   not count: the owner cannot see it, so it must not silence the rest.
 * - **Once per follower.** If the owner already has a notification about
 *   this follower and this list, read or not, nothing is added, so
 *   unfollowing and following again cannot be used to ring somebody's bell.
 *   Bounded by retention, like every row here.
 *
 * The excerpt is null: the line under the follower's name has nothing to
 * quote. The list is the source, so deleting it or a moderator taking it down
 * sweeps these with the additions.
 */
async function notifyListOwner(listId: string, followerId: string): Promise<void> {
  const plan = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "href",
       "sourceType", "sourceId", "createdAt")
    SELECT gen_random_uuid()::text,
           list."userId",
           'LIST_FOLLOW',
           follower."userId",
           list."name",
           '/lists/' || list."slug",
           'READING_LIST',
           list."id",
           now()
      FROM "lists"."readingList" AS list
      JOIN "lists"."listFollower" AS follower ON follower."listId" = list."id"
     WHERE list."id" = ${listId}
       AND follower."userId" = ${followerId}
       AND list."isPublic"
       AND list."hiddenAt" IS NULL
       AND follower."userId" <> list."userId"
       AND NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = list."userId"
                AND mute."type" = 'LIST_FOLLOW'
           )
       AND NOT EXISTS (
             SELECT 1 FROM "notifications"."notification" AS earlier
              WHERE earlier."sourceType" = 'READING_LIST'
                AND earlier."sourceId" = list."id"
                AND earlier."userId" = list."userId"
                AND earlier."type" = 'LIST_FOLLOW'
                AND (earlier."actorId" = follower."userId"
                     OR (earlier."readAt" IS NULL
                         AND NOT EXISTS (
                               SELECT 1 FROM "engagement"."userBlock" AS block
                                WHERE block."blockerId" = list."userId"
                                  AND block."blockedId" = earlier."actorId"
                             )))
           )
       FOR SHARE OF list
  `.affectedCount().build();

  await db.runtime().query(plan);
}

/**
 * Beta feedback, to the story's author.
 *
 * The excerpt names the chapter rather than quoting the feedback. Feedback
 * is private between its writer and the author, and the writer can delete it;
 * a quoted copy in the author's notifications would outlive that delete,
 * with nothing to sweep it by.
 */
async function notifyBetaFeedback(feedbackId: string): Promise<void> {
  const plan = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "excerpt", "href",
       "sourceType", "sourceId", "createdAt")
    SELECT gen_random_uuid()::text,
           story."authorId",
           'BETA_FEEDBACK',
           feedback."userId",
           story."title",
           left('Chapter ' || chapter."chapterNumber" || ': ' || chapter."title", ${EXCERPT_LENGTH}),
           '/author/stories/' || story."slug" || '/beta',
           'CHAPTER',
           chapter."id",
           now()
      FROM "beta"."feedback" AS feedback
      JOIN "content"."story" AS story ON story."id" = feedback."storyId"
      JOIN "content"."chapter" AS chapter ON chapter."id" = feedback."chapterId"
     WHERE feedback."id" = ${feedbackId}
       AND story."authorId" <> feedback."userId"
       AND NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = story."authorId"
                AND mute."type" = 'BETA_FEEDBACK'
           )
       FOR SHARE OF chapter, story
  `.affectedCount().build();

  await db.runtime().query(plan);
}

/**
 * An author's reply to beta feedback, to the reader who wrote the feedback.
 *
 * Names the chapter and not the reply, for the reason `notifyBetaFeedback`
 * gives: the reply is private to the two of them and the author can delete it.
 * The link opens the chapter in the reader, where the feedback sheet shows it.
 */
async function notifyBetaReply(feedbackId: string): Promise<void> {
  const plan = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "excerpt", "href",
       "sourceType", "sourceId", "createdAt")
    SELECT gen_random_uuid()::text,
           feedback."userId",
           'BETA_REPLY',
           story."authorId",
           story."title",
           left('Chapter ' || chapter."chapterNumber" || ': ' || chapter."title", ${EXCERPT_LENGTH}),
           '/read/' || story."slug" || '/' || chapter."chapterNumber",
           'CHAPTER',
           chapter."id",
           now()
      FROM "beta"."feedback" AS feedback
      JOIN "content"."story" AS story ON story."id" = feedback."storyId"
      JOIN "content"."chapter" AS chapter ON chapter."id" = feedback."chapterId"
     WHERE feedback."id" = ${feedbackId}
       AND story."hiddenAt" IS NULL
       AND chapter."hiddenAt" IS NULL
       AND story."authorId" <> feedback."userId"
       AND NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = feedback."userId"
                AND mute."type" = 'BETA_REPLY'
           )
       FOR SHARE OF chapter, story
  `.affectedCount().build();

  await db.runtime().query(plan);
}

/**
 * A new post, to everybody subscribed to the channel it was posted in.
 *
 * The channel's author is excluded although they are also the only person who
 * can post: an author subscribed to their own channel would otherwise be told
 * about their own announcement.
 */
async function notifySubscribers(postId: string): Promise<void> {
  const plan = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "excerpt", "href",
       "sourceType", "sourceId", "createdAt")
    SELECT gen_random_uuid()::text,
           sub."userId",
           'CHANNEL_POST',
           ch."authorId",
           ch."name",
           left(post."title", ${EXCERPT_LENGTH}),
           '/channels/' || ch."slug",
           'CHANNEL_POST',
           post."id",
           now()
      FROM "channels"."channelPost" AS post
      JOIN "channels"."broadcastChannel" AS ch ON ch."id" = post."channelId"
      JOIN "channels"."channelSubscriber" AS sub ON sub."channelId" = ch."id"
     WHERE post."id" = ${postId}
       AND sub."userId" <> ch."authorId"
       AND NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = sub."userId"
                AND mute."type" = 'CHANNEL_POST'
           )
       FOR SHARE OF post, ch
  `.affectedCount().build();

  await db.runtime().query(plan);
}

/**
 * Both audiences a story comment can have. See the header for why this is two
 * statements and why only one of them can match.
 *
 * Sequential rather than `Promise.all`: they are two writes to the same table
 * in the same fan-out, and nothing is waiting on them -- `notify` already made
 * this fire-and-forget -- so there is no latency to win and one less
 * connection to hold.
 */
async function notifyComment(commentId: string): Promise<void> {
  await notifyCommentParent(commentId);
  await notifyThreadParticipants(commentId);
  await notifyStoryAuthor(commentId);
}

/**
 * A reply on a paragraph thread, to everyone else already talking in it.
 *
 * `notifyCommentParent` tells the person who started the thread. A paragraph
 * thread is a conversation, so the others who replied in it hear too: one row
 * per distinct earlier replier, never the actor, never the thread's starter
 * (who already got theirs), and never somebody whose only replies were hidden
 * by a moderator. Plain story and chapter threads are unchanged -- this
 * selects nothing unless the parent is anchored on a paragraph.
 *
 * Same type and mute as the reply notification: to the person hearing it, it
 * is a reply in a thread they are in.
 */
async function notifyThreadParticipants(commentId: string): Promise<void> {
  const plan = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "excerpt", "href",
       "sourceType", "sourceId", "createdAt")
    SELECT gen_random_uuid()::text,
           member."userId",
           'COMMENT_REPLY',
           reply."userId",
           story."title",
           left(reply."content", ${EXCERPT_LENGTH}),
           '/read/' || story."slug" || '/' || chapter."chapterNumber" || '?comment=' || parent."id",
           'COMMENT',
           reply."id",
           now()
      FROM "engagement"."comment" AS reply
      JOIN "engagement"."comment" AS parent ON parent."id" = reply."parentId"
      JOIN "content"."story" AS story ON story."id" = reply."storyId"
      JOIN "content"."chapter" AS chapter ON chapter."id" = reply."chapterId"
      JOIN (
             SELECT DISTINCT earlier."parentId", earlier."userId"
               FROM "engagement"."comment" AS earlier
              WHERE earlier."hiddenAt" IS NULL
           ) AS member ON member."parentId" = parent."id"
     WHERE reply."id" = ${commentId}
       AND story."hiddenAt" IS NULL
       AND parent."paragraphStart" IS NOT NULL
       AND member."userId" <> reply."userId"
       AND member."userId" <> parent."userId"
       AND NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = member."userId"
                AND mute."type" = 'COMMENT_REPLY'
           )
       FOR SHARE OF reply, story
  `.affectedCount().build();

  await db.runtime().query(plan);
}

/**
 * A reply on a story, to the author of the comment it answers.
 *
 * Nothing at all for a top-level comment: the join to `parent` is what makes
 * "this is a reply" and "here is who to tell" the same condition, so a comment
 * with no parent selects no rows rather than being filtered out afterwards.
 *
 * The link is the chapter the thread sits under when it has one, and the story
 * page otherwise -- a reader's comment panel is chapter-scoped, and sending
 * somebody to the story page to find which of forty chapters was being
 * discussed is the kind of link people stop clicking.
 */
async function notifyCommentParent(commentId: string): Promise<void> {
  const plan = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "excerpt", "href",
       "sourceType", "sourceId", "createdAt")
    SELECT gen_random_uuid()::text,
           parent."userId",
           'COMMENT_REPLY',
           reply."userId",
           story."title",
           left(reply."content", ${EXCERPT_LENGTH}),
           CASE
             WHEN chapter."id" IS NULL THEN '/story/' || story."slug"
             -- A thread on one paragraph: the link opens that paragraph's
             -- comments rather than leaving the reader to find it.
             WHEN parent."paragraphStart" IS NOT NULL THEN
               '/read/' || story."slug" || '/' || chapter."chapterNumber" || '?comment=' || parent."id"
             ELSE '/read/' || story."slug" || '/' || chapter."chapterNumber"
           END,
           'COMMENT',
           reply."id",
           now()
      FROM "engagement"."comment" AS reply
      JOIN "engagement"."comment" AS parent ON parent."id" = reply."parentId"
      JOIN "content"."story" AS story ON story."id" = reply."storyId"
      LEFT JOIN "content"."chapter" AS chapter ON chapter."id" = reply."chapterId"
     WHERE reply."id" = ${commentId}
       AND story."hiddenAt" IS NULL
       AND parent."userId" <> reply."userId"
       AND NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = parent."userId"
                AND mute."type" = 'COMMENT_REPLY'
           )
       FOR SHARE OF reply, story
  `.affectedCount().build();

  await db.runtime().query(plan);
}

/**
 * A new comment on a story, to the story's author.
 *
 * `parentId IS NULL` is what keeps this from doubling up with the reply
 * notification above: a reply is addressed to whoever wrote what it answers,
 * and telling the author about it as well would be two rows for one comment --
 * and three lines in the bell for an author replying under their own story.
 * The two conditions live in the two statements rather than in `fanOut`, so
 * "is this a reply?" is asked once, by the row itself.
 *
 * The author is joined through `story."authorId"` rather than passed in, for
 * the reason every resolver here reads its subject back: `createComment` knows
 * the story id and not who wrote it, and looking it up there would be a round
 * trip on the request's own path for a row this statement already touches.
 *
 * The link is the chapter when the comment has one, as the reply's is -- an
 * author following "somebody commented" to the story page and then hunting
 * which of forty chapters it was about is the kind of link people stop
 * clicking. `sourceType` / `sourceId` are recorded so hiding the comment
 * sweeps this copy of it; see `hideContent` in `services/moderation.ts`.
 */
async function notifyStoryAuthor(commentId: string): Promise<void> {
  const plan = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "excerpt", "href",
       "sourceType", "sourceId", "createdAt")
    SELECT gen_random_uuid()::text,
           story."authorId",
           'STORY_COMMENT',
           comment."userId",
           story."title",
           left(comment."content", ${EXCERPT_LENGTH}),
           CASE
             WHEN chapter."id" IS NULL THEN '/story/' || story."slug"
             WHEN comment."paragraphStart" IS NOT NULL THEN
               '/read/' || story."slug" || '/' || chapter."chapterNumber" || '?comment=' || comment."id"
             ELSE '/read/' || story."slug" || '/' || chapter."chapterNumber"
           END,
           'COMMENT',
           comment."id",
           now()
      FROM "engagement"."comment" AS comment
      JOIN "content"."story" AS story ON story."id" = comment."storyId"
      LEFT JOIN "content"."chapter" AS chapter ON chapter."id" = comment."chapterId"
     WHERE comment."id" = ${commentId}
       AND comment."parentId" IS NULL
       AND story."authorId" <> comment."userId"
       AND NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = story."authorId"
                AND mute."type" = 'STORY_COMMENT'
           )
       FOR SHARE OF comment, story
  `.affectedCount().build();

  await db.runtime().query(plan);
}

/**
 * A club thread, to the whole club; a club reply, to the person replied to.
 *
 * Two statements and one event, because "activity in a club you belong to" is
 * the wrong thing to send for a reply: a thread that gets twenty of them would
 * be twenty notifications for every member, and the club would be muted by
 * everybody within a week. A reply is addressed to whoever wrote what it
 * answers, which is the same rule story comments follow -- the same
 * `COMMENT_REPLY` type, deliberately, because a reader does not care which
 * surface a reply to them arrived on.
 *
 * Only one of the two can match: a discussion either has a `parentId` or it
 * does not, so this runs both and lets the `WHERE` decide.
 */
async function notifyClub(discussionId: string): Promise<void> {
  const thread = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "excerpt", "href",
       "sourceType", "sourceId", "createdAt")
    SELECT gen_random_uuid()::text,
           member."userId",
           'CLUB_DISCUSSION',
           post."userId",
           club."name",
           left(post."body", ${EXCERPT_LENGTH}),
           '/clubs/' || club."slug",
           'CLUB_DISCUSSION',
           post."id",
           now()
      FROM "clubs"."clubDiscussion" AS post
      JOIN "clubs"."bookClub" AS club ON club."id" = post."clubId"
      JOIN "clubs"."clubMembership" AS member ON member."clubId" = club."id"
     WHERE post."id" = ${discussionId}
       AND post."parentId" IS NULL
       AND member."userId" <> post."userId"
       AND NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = member."userId"
                AND mute."type" = 'CLUB_DISCUSSION'
           )
       FOR SHARE OF post, club
  `.affectedCount().build();

  const reply = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "excerpt", "href",
       "sourceType", "sourceId", "createdAt")
    SELECT gen_random_uuid()::text,
           parent."userId",
           'COMMENT_REPLY',
           post."userId",
           club."name",
           left(post."body", ${EXCERPT_LENGTH}),
           '/clubs/' || club."slug",
           'CLUB_DISCUSSION',
           post."id",
           now()
      FROM "clubs"."clubDiscussion" AS post
      JOIN "clubs"."clubDiscussion" AS parent ON parent."id" = post."parentId"
      JOIN "clubs"."bookClub" AS club ON club."id" = post."clubId"
     WHERE post."id" = ${discussionId}
       AND parent."userId" <> post."userId"
       AND NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = parent."userId"
                AND mute."type" = 'COMMENT_REPLY'
           )
       FOR SHARE OF post, club
  `.affectedCount().build();

  await db.runtime().query(thread);
  await db.runtime().query(reply);
}

/**
 * A newly listed story, to everybody following its author.
 *
 * `listedAt IS NOT NULL` is re-checked here rather than trusted from the
 * caller: this runs after the transaction committed, and a story unlisted in
 * between should not announce itself. `publishStory` is the only caller and
 * only fires on the transition, so a re-publish after an unpublish does not
 * announce twice -- see the comment there.
 */
async function notifyFollowers(storyId: string): Promise<void> {
  const plan = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "excerpt", "href",
       "sourceType", "sourceId", "createdAt")
    SELECT gen_random_uuid()::text,
           follow."followerId",
           'NEW_STORY',
           story."authorId",
           story."title",
           left(story."description", ${EXCERPT_LENGTH}),
           '/story/' || story."slug",
           'STORY',
           story."id",
           now()
      FROM "content"."story" AS story
      JOIN "engagement"."follow" AS follow ON follow."followingId" = story."authorId"
     WHERE story."id" = ${storyId}
       AND story."listedAt" IS NOT NULL
       AND follow."followerId" <> story."authorId"
       AND NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = follow."followerId"
                AND mute."type" = 'NEW_STORY'
           )
       FOR SHARE OF story
  `.affectedCount().build();

  await db.runtime().query(plan);
}

/**
 * A new chapter, to the story's readers: everybody with it on a shelf or with
 * reading progress in it, once each, never its author.
 *
 * Only for a listed story -- a chapter published into a draft reaches nobody
 * yet, and listing the story is its own `NEW_STORY` announcement. Records the
 * chapter as its source, so a moderator taking the chapter down sweeps these
 * the way it sweeps a hidden comment's.
 */
async function notifyChapterReaders(chapterId: string): Promise<void> {
  const plan = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "excerpt", "href",
       "sourceType", "sourceId", "createdAt")
    SELECT gen_random_uuid()::text,
           reader."userId",
           'NEW_CHAPTER',
           story."authorId",
           story."title",
           left('Chapter ' || chapter."chapterNumber" || ': ' || chapter."title", ${EXCERPT_LENGTH}),
           '/read/' || story."slug" || '/' || chapter."chapterNumber",
           'CHAPTER',
           chapter."id",
           now()
      FROM "content"."chapter" AS chapter
      JOIN "content"."story" AS story ON story."id" = chapter."storyId"
      JOIN (
             SELECT "userId", "storyId" FROM "library"."libraryEntry"
             UNION
             SELECT "userId", "storyId" FROM "engagement"."readingHistory"
           ) AS reader ON reader."storyId" = story."id"
     WHERE chapter."id" = ${chapterId}
       AND chapter."publishedAt" IS NOT NULL
       AND story."listedAt" IS NOT NULL
       AND reader."userId" <> story."authorId"
       AND NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = reader."userId"
                AND mute."type" = 'NEW_CHAPTER'
           )
       FOR SHARE OF chapter, story
  `.affectedCount().build();

  await db.runtime().query(plan);
}

/**
 * A badge, to the person who earned it.
 *
 * The one type addressed to the actor, and so the one with a null `actorId`:
 * there is no "somebody" who did this, and drawing this row with the
 * recipient's own avatar beside it would say there was.
 *
 * Exactly once per award without any dedupe of its own, because
 * `insertBadge` in `services/gamification.ts` returns a row only for the
 * insert that actually landed -- two evaluations racing on the same badge
 * produce one caller here, not two.
 */
async function notifyEarner(
  userId: string,
  name: string,
  description: string,
): Promise<void> {
  const plan = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "excerpt", "href", "createdAt")
    SELECT gen_random_uuid()::text,
           ${userId},
           'BADGE_EARNED',
           NULL,
           ${name},
           left(${description}::text, ${EXCERPT_LENGTH}),
           '/badges',
           now()
     WHERE NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = ${userId}
                AND mute."type" = 'BADGE_EARNED'
           )
  `.affectedCount().build();

  await db.runtime().query(plan);
}

/**
 * One row, to one person, about something nobody else did.
 *
 * `LEVEL_UP`, `CONTENT_HIDDEN` and `REPORT_RESOLVED` share a shape that the
 * five older resolvers do not: there is no audience to select and no actor to
 * record, so the whole of the fan-out is a single insert of values the caller
 * already computed. `notifyEarner` predates it and is left alone rather than
 * folded in -- it is the same statement, but rewriting a working resolver to
 * save nine lines is how a working resolver stops working.
 *
 * The mute check is the same `NOT EXISTS` every other resolver carries, and
 * carrying it is not optional: it is the clause that makes a muted type a type
 * that is never *written*, rather than one that is written and hidden. See the
 * module header.
 *
 * `source` is passed only where the notification quotes something that can
 * later be hidden, which is what lets `hideContent` sweep the copies.
 */
async function notifyPlain(
  userId: string,
  type: NotificationType,
  title: string,
  excerpt: string,
  href: string,
  source?: { sourceType: string; sourceId: string },
): Promise<void> {
  const plan = db.raw.sql`
    INSERT INTO "notifications"."notification"
      ("id", "userId", "type", "actorId", "title", "excerpt", "href",
       "sourceType", "sourceId", "createdAt")
    SELECT gen_random_uuid()::text,
           ${userId},
           ${type},
           NULL,
           ${title},
           left(${excerpt}::text, ${EXCERPT_LENGTH}),
           ${href},
           -- NULLIF rather than a null parameter: the raw-SQL lane takes no
           -- nulls, and two statements differing only in two columns would be
           -- two places to change the next time this row grows a field.
           NULLIF(${source?.sourceType ?? ""}::text, ''),
           NULLIF(${source?.sourceId ?? ""}::text, ''),
           now()
     WHERE NOT EXISTS (
             SELECT 1 FROM "auth"."notificationMute" AS mute
              WHERE mute."userId" = ${userId}
                AND mute."type" = ${type}
           )
  `.affectedCount().build();

  await db.runtime().query(plan);
}

/* Reading ---------------------------------------------------------------- */

interface NotificationRow {
  id: string;
  type: string;
  actorId: string | null;
  title: string;
  excerpt: string | null;
  href: string;
  readAt: unknown;
  createdAt: unknown;
}

export interface NotificationQuery {
  page: number;
  limit: number;
  /** Narrows the list to what has not been read. The count is unaffected. */
  unreadOnly?: boolean | undefined;
}

/**
 * One person's notifications, newest first, with their unread count.
 *
 * `createdAt` descending with `id` as the tie-breaker, the shared shape every
 * other paginated list here uses: two notifications written in the same
 * millisecond -- which a fan-out of five hundred rows guarantees -- cannot
 * swap places between pages and show one of them twice.
 */
export async function listNotifications(
  userId: string,
  query: NotificationQuery,
): Promise<NotificationPage> {
  /**
   * The retention sweep rides here, on the one request every reader makes
   * anyway, rather than in a scheduler. Awaited before the reads below so the
   * page and the count cannot include rows this is about to delete, throttled
   * to once an hour per account, and silent about its own failures. See
   * `maybePrune`.
   */
  await maybePrune(userId);

  // Filtered on read rather than at each fan-out, so it covers every type and
  // unblocking brings them back.
  const blocked = await blockedIds(userId);
  const mine = () => visibleTo(userId, blocked);

  let collection = visibleTo(userId, blocked).select(
    "id",
    "type",
    "actorId",
    "title",
    "excerpt",
    "href",
    "readAt",
    "createdAt",
  );

  if (query.unreadOnly) {
    collection = collection.where((row) => row.readAt.isNull());
  }

  const [totals, unread] = await Promise.all([
    collection.aggregate((aggregate) => ({ total: aggregate.count() })),
    mine()
      .where((row) => row.readAt.isNull())
      .aggregate((aggregate) => ({ total: aggregate.count() })),
  ]);

  const rows = await collection
    .orderBy([(row) => row.createdAt.desc(), (row) => row.id.desc()])
    .offset((query.page - 1) * query.limit)
    .limit(query.limit)
    .all();

  const total = totals.total;

  return {
    items: await hydrate(rows as NotificationRow[]),
    page: query.page,
    limit: query.limit,
    total,
    totalPages: Math.ceil(total / query.limit),
    hasMore: query.page * query.limit < total,
    unreadCount: unread.total,
  };
}

function visibleTo(userId: string, blocked: string[]) {
  const mine = db.orm.notifications.Notification.where((row) => row.userId.eq(userId));
  if (blocked.length === 0) return mine;
  // `NOT IN` alone would also drop the rows that have no actor.
  return mine.where((row) => or(row.actorId.isNull(), row.actorId.notIn(blocked)));
}

/** The unread count on its own, for a poll that only needs the badge. */
export async function countUnread(userId: string): Promise<number> {
  const { total } = await visibleTo(userId, await blockedIds(userId))
    .where((row) => row.readAt.isNull())
    .aggregate((aggregate) => ({ total: aggregate.count() }));

  return total;
}

async function hydrate(rows: NotificationRow[]): Promise<Notification[]> {
  if (rows.length === 0) return [];

  const actorIds = rows
    .map((row) => row.actorId)
    .filter((id): id is string => id !== null);

  const actors = await actorsByIds(actorIds);

  return rows
    .map((row) => {
      /**
       * A type this build does not know about is dropped rather than shown.
       * The CHECK constraint makes it impossible going forward, but a rollback
       * past a migration that added one leaves rows the client cannot draw,
       * and a blank line in a dropdown is worse than a shorter list.
       */
      if (!isKnownType(row.type)) return null;

      return {
        id: row.id,
        type: row.type,
        title: row.title,
        excerpt: row.excerpt,
        href: row.href,
        readAt: toIso(row.readAt),
        createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
        // A notification whose actor has since deleted their account keeps its
        // frozen title and simply loses the face beside it -- the thing that
        // happened still happened.
        actor: row.actorId === null ? null : actors.get(row.actorId) ?? null,
      };
    })
    .filter((item): item is Notification => item !== null);
}

function isKnownType(value: string): value is NotificationType {
  return (NOTIFICATION_TYPES as readonly string[]).includes(value);
}

async function actorsByIds(
  ids: string[],
): Promise<Map<string, NotificationActor>> {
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

/* Marking read ----------------------------------------------------------- */

/**
 * Marks one notification read, and answers with the account's new unread
 * count.
 *
 * The count rather than the row: the only thing the client redraws is the
 * bell, and making it ask again would be a second round trip for a number this
 * request already had to touch.
 *
 * Scoped to the caller, so reading somebody else's notification is a 404
 * rather than a 403 -- the id of a row that is not yours is not something the
 * API should confirm exists.
 */
export async function markRead(
  userId: string,
  notificationId: string,
): Promise<{ unreadCount: number }> {
  const updated = await db.orm.notifications.Notification.where((row) =>
    row.id.eq(notificationId),
  )
    .where((row) => row.userId.eq(userId))
    // Already read: leave `readAt` at the moment it was first read rather than
    // moving it, so a double click does not rewrite history.
    .where((row) => row.readAt.isNull())
    .update({ readAt: now() });

  if (updated === null) {
    /**
     * Either it is not theirs, or it was already read. Those have to be told
     * apart: marking an already-read notification read is a no-op the client
     * may well repeat, and answering 404 to it would make a second click look
     * like a failure.
     */
    const exists = await db.orm.notifications.Notification.select("id")
      .where((row) => row.id.eq(notificationId))
      .where((row) => row.userId.eq(userId))
      .first();

    if (!exists) throw HttpError.notFound(NOTIFICATION_NOT_FOUND);
  }

  return { unreadCount: await countUnread(userId) };
}

/**
 * Marks everything read.
 *
 * Raw SQL rather than the ORM, for the reason `prisma/delete-all.ts` gives
 * about `delete`: `where(...).update(...)` writes **one** row per call however
 * many the predicate matches. Looping it -- the `deleteAll` shape -- would be
 * a round trip per notification, and a reader who has ignored the bell for a
 * month has hundreds. One statement over the `[userId, readAt]` index is what
 * this actually wants, and there is nothing to lose to a race: a notification
 * arriving mid-sweep is simply unread, which is true.
 */
export async function markAllRead(
  userId: string,
): Promise<{ unreadCount: number }> {
  const plan = db.raw.sql`
    UPDATE "notifications"."notification"
       SET "readAt" = now()
     WHERE "userId" = ${userId}
       AND "readAt" IS NULL
  `.affectedCount().build();

  await db.runtime().query(plan);

  return { unreadCount: await countUnread(userId) };
}

/* Clearing and retention -------------------------------------------------- */

/**
 * How long a notification survives.
 *
 * Two ceilings, because "read" and "old" are different reasons to let
 * something go. A notification somebody has read has done its job: it is kept
 * a week so that "what was that reply again?" is still answerable, and the
 * clock starts at `readAt` rather than `createdAt` so a fortnight-old row read
 * this morning is not swept tonight. An unread one is kept a month and then
 * dropped anyway -- a reader who has not opened the bell in thirty days is not
 * about to act on what is in it, and without that second ceiling the table has
 * no bound at all for exactly the accounts that generate the most rows.
 *
 * Both are deliberately generous. The thing being deleted is a pointer to
 * content that still exists: every notification's `href` outlives it, so a
 * swept row costs somebody a trip to the story rather than the story itself.
 */
const READ_RETENTION_DAYS = 7;
const MAX_RETENTION_DAYS = 30;

/**
 * How often one account's expired rows are swept.
 *
 * There is no scheduler here -- no cron, no worker, nothing that has to be
 * deployed alongside the API -- so the sweep rides on the request that was
 * going to read the list anyway. Once an hour per account is the throttle that
 * makes that affordable: a reader who refreshes the bell every sixty seconds
 * pays for one extra `DELETE` in sixty polls, and the rows are found by the
 * `[userId, readAt]` index either way.
 *
 * The consequence to know about: sweeping is driven by *reading*, so an
 * abandoned account's rows are never swept. That is the right trade for now --
 * an account nobody opens also stops accruing notifications the moment it
 * stops being followed -- and the day it is not, this is the one function to
 * call from a job instead.
 */
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

/**
 * When each account was last swept, in this process's memory.
 *
 * In memory rather than a column, because being wrong is free in both
 * directions: a restart, or a second API instance, means an account is swept
 * twice in an hour instead of once, and the second sweep deletes nothing. A
 * column would be a migration and a write on the read path to avoid a `DELETE`
 * that matches no rows.
 */
const lastPruned = new Map<string, number>();

/**
 * How many accounts that map will track before it is emptied.
 *
 * A bound rather than an eviction policy: the entries are worth nothing
 * individually -- losing one costs a single no-op `DELETE` -- so the cheap
 * thing to do when the map grows is drop the lot rather than sort it by age.
 * Ten thousand keys is a few hundred kilobytes and far more concurrent readers
 * than this runs on.
 */
const MAX_TRACKED_ACCOUNTS = 10_000;

/**
 * Deletes one account's expired notifications.
 *
 * Exported and unthrottled, so a test can assert the retention rule without
 * waiting an hour and a future job can call it per user. `listNotifications`
 * goes through `maybePrune` instead.
 *
 * Raw SQL for `markAllRead`'s reason: the ORM's `delete` writes one row per
 * call however many the predicate matches, and this is a bulk sweep.
 */
export async function pruneExpired(userId: string): Promise<void> {
  const plan = db.raw.sql`
    DELETE FROM "notifications"."notification"
     WHERE "userId" = ${userId}
       AND (
             ("readAt" IS NOT NULL
              AND "readAt" < now() - make_interval(days => ${READ_RETENTION_DAYS}::int))
          OR "createdAt" < now() - make_interval(days => ${MAX_RETENTION_DAYS}::int)
       )
  `.affectedCount().build();

  await db.runtime().query(plan);
}

/**
 * Sweeps this account if it has not been swept in the last hour.
 *
 * Awaited by its caller rather than fired and forgotten, so the list and the
 * count that follow it cannot describe rows this statement is about to remove.
 * It swallows its own failures: a sweep is housekeeping, and a reader should
 * never be shown an error because the tidying failed.
 */
async function maybePrune(userId: string): Promise<void> {
  const now = Date.now();
  const previous = lastPruned.get(userId);

  if (previous !== undefined && now - previous < PRUNE_INTERVAL_MS) return;

  // Stamped before the await, not after: two requests arriving together should
  // produce one sweep, and the second should skip on what the first recorded
  // rather than on what it eventually finishes.
  if (lastPruned.size >= MAX_TRACKED_ACCOUNTS) lastPruned.clear();
  lastPruned.set(userId, now);

  try {
    await pruneExpired(userId);
  } catch (error: unknown) {
    logger.warn({ err: error, userId }, "notifications: prune failed");
  }
}

/**
 * Forgets every account's sweep stamp.
 *
 * For the tests, which create a user, read their list -- sweeping them -- and
 * then need the next read to sweep again. Nothing in the running app calls it.
 */
export function resetPruneThrottle(): void {
  lastPruned.clear();
}

/**
 * Deletes everything this account has read, and answers with the unread count.
 *
 * The count rather than the remaining list, for the reason `markRead` gives:
 * the bell is what redraws, and the client already knows which of its rows
 * were read. It is also unchanged by definition -- this touches no unread row
 * -- so the number comes back purely to settle any read this browser has not
 * seen yet.
 *
 * Deliberately narrower than "clear all": an unread notification is something
 * somebody has not seen, and a button that threw those away would lose the
 * reply they opened the bell to find. Unread rows leave via `markAllRead` and
 * then this, or via the thirty-day ceiling above.
 */
export async function clearRead(
  userId: string,
): Promise<{ unreadCount: number }> {
  const plan = db.raw.sql`
    DELETE FROM "notifications"."notification"
     WHERE "userId" = ${userId}
       AND "readAt" IS NOT NULL
  `.affectedCount().build();

  await db.runtime().query(plan);

  return { unreadCount: await countUnread(userId) };
}
