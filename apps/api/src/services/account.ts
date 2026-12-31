/**
 * The signed-in reader's own account.
 *
 * Every function takes the caller's id explicitly — the route resolves it once
 * through `middleware/current-user.ts` — so no id from a request body can ever
 * decide whose profile is read or written.
 */

import { assertFreshGoogle } from "./google-reauth.js";
import argon2 from "argon2";
import { Temporal } from "temporal-polyfill";
import { db } from "../prisma/db.js";
import { deleteAll } from "../prisma/delete-all.js";
import { HttpError } from "../lib/http-error.js";
import { sniffImage } from "../lib/image.js";
import { revokeAllSessions } from "../lib/sessions.js";
import { storage } from "../lib/storage.js";
import { drainDeferredWrites } from "./deferred.js";
import {
  deletePreferencesFor,
  getAccountPreferences,
  setBirthday,
  type Birthday,
} from "./preferences.js";
import { discardUpload, discardUploadsOf, recordUpload } from "./uploads.js";
import { removeChannel, removeClub, removeStory } from "./removal.js";
import { confirmIdentity } from "./two-factor.js";

/** The profile shape the account endpoints return. Written out field by field
 * rather than spread from the row, so adding a column — `passwordHash` being
 * the one that matters — can never start leaking it. */
export interface AccountProfile {
  id: string;
  username: string;
  email: string;
  emailVerified: boolean;
  displayName: string | null;
  avatarUrl: string | null;
  bio: string | null;
  isAuthor: boolean;
  /**
   * Platform administrator.
   *
   * Read-only here and set only by `scripts/grant-admin.ts` -- no endpoint
   * writes it, so no request can escalate itself, and `PATCH /api/account/me`
   * ignores it like any field it does not name.
   *
   * On the profile because the web app has to know whether to *offer* the
   * moderation queue and the challenge host form at all. That is a
   * convenience, not a control: every privileged endpoint calls `assertAdmin`
   * for itself, so a browser that lied about this would get a 403 from the
   * first request it made.
   */
  isAdmin: boolean;
  readingStreak: number;
  readerLevel: number;
  authorLevel: number;
  joinedAt: string;
  /**
   * Whether this reader has been through onboarding.
   *
   * Carried on the profile rather than left to `GET
   * /api/account/preferences`, because it is the flag the web app gates its
   * routing on and the profile is already fetched on every page load. One
   * request answers "who is this?" and "where do they belong?" together;
   * splitting it would flash the feed before the redirect. The column behind
   * it is `auth.UserPreference.onboardingCompletedAt` -- see
   * `services/preferences.ts` for why an absent row means "never asked".
   */
  onboardingComplete: boolean;
  /**
   * Whether this account can be signed into with a password at all. A
   * Google-only account has none (`contract.prisma`), so the settings form
   * has to offer "set a password" rather than "change your password" — and
   * the *hash itself* obviously never leaves the server, only this boolean.
   */
  hasPassword: boolean;
  /**
   * The reader's birthday, day and month only, or null. It puts on the
   * birthday theme for the week before. Never anybody else's to know: it is
   * here, on the owner's own account, and on no public profile or other API
   * (`services/users.ts` names its own fields).
   */
  birthday: Birthday | null;
}

export interface ProfileUpdate {
  username?: string | undefined;
  email?: string | undefined;
  /** Both confirm a change of email, and are ignored otherwise. */
  password?: string | undefined;
  /** Asked for instead of `password` on an account without one. */
  googleIdToken?: string | undefined;
  code?: string | undefined;
  displayName?: string | undefined;
  bio?: string | undefined;
  /**
   * Self-declared, and deliberately one-way in practice: the authoring and
   * channel endpoints already set it to `true` the first time somebody
   * publishes. Accepting it here is what makes onboarding's last question --
   * "do you write too?" -- an answer that survives a reload rather than a
   * local flag. It is a display flag and gates nothing: every author-side
   * endpoint authorises on ownership of the row it is about.
   */
  isAuthor?: boolean | undefined;
  /** Sets the birthday; `null` clears it. Lives in `auth.UserPreference`. */
  birthday?: Birthday | null | undefined;
}

/** Largest avatar we accept, before any re-encoding. */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

/** Timestamp columns decode to `Temporal.Instant`; the API speaks ISO strings. */
function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();

  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime())
    ? new Date(0).toISOString()
    : parsed.toISOString();
}

const PROFILE_COLUMNS = [
  "id",
  "username",
  "email",
  "emailVerified",
  "displayName",
  "avatarUrl",
  "bio",
  "isAuthor",
  "isAdmin",
  "readingStreak",
  "readerLevel",
  "authorLevel",
  "createdAt",
  // Read only to answer `hasPassword` below. `toProfile` is the reason that
  // is safe: it names every field it returns, so the hash has no path out.
  "passwordHash",
] as const;

function toProfile(
  row: {
    id: string;
    username: string;
    email: string;
    emailVerified: boolean;
    displayName: string | null;
    avatarUrl: string | null;
    bio: string | null;
    isAuthor: boolean;
    isAdmin: boolean;
    readingStreak: number;
    readerLevel: number;
    authorLevel: number;
    createdAt: unknown;
    passwordHash: string | null;
  },
  { onboardingComplete, birthday }: { onboardingComplete: boolean; birthday: Birthday | null },
): AccountProfile {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    emailVerified: row.emailVerified,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl,
    bio: row.bio,
    isAuthor: row.isAuthor,
    isAdmin: row.isAdmin,
    readingStreak: row.readingStreak,
    readerLevel: row.readerLevel,
    authorLevel: row.authorLevel,
    joinedAt: toIso(row.createdAt),
    onboardingComplete,
    hasPassword: row.passwordHash !== null,
    birthday,
  };
}

async function loadProfile(userId: string): Promise<AccountProfile> {
  // Two statements in parallel rather than a join: the onboarding flag and
  // the birthday live in a different table whose row may not exist, and the profile is read on
  // every page load, so the cost worth minimising is the round trips.
  const [row, preferences] = await Promise.all([
    db.orm.auth.User.select(...PROFILE_COLUMNS)
      .where((u) => u.id.eq(userId))
      .first(),
    getAccountPreferences(userId),
  ]);

  /**
   * A live access token for a deleted account: the token is valid, the account
   * is not. 401 rather than 404 so the client signs the caller out instead of
   * showing an empty profile.
   */
  if (!row) throw HttpError.unauthorized("Your account no longer exists.");

  return toProfile(row, preferences);
}

export function getProfile(userId: string): Promise<AccountProfile> {
  return loadProfile(userId);
}

/**
 * Refuses a new display name, bio or avatar while a moderator has the
 * profile's taken down (`setHidden` in `services/moderation.ts`). Without it,
 * Settings would undo the take-down; the way back is a moderator dismissing
 * the report, which restores the old ones.
 */
async function assertProfileNotHidden(userId: string): Promise<void> {
  const row = await db.orm.auth.User.select("profileHiddenAt")
    .where((u) => u.id.eq(userId))
    .first();

  if (row?.profileHiddenAt !== null && row?.profileHiddenAt !== undefined) {
    throw HttpError.forbidden(
      "A moderator has hidden your profile's name, picture and bio, so they cannot be changed for now.",
    );
  }
}

/**
 * Applies a partial profile update.
 *
 * Only the keys present in `update` are written, so a form that sends just the
 * bio cannot blank the display name. Errors come back as a field map, which is
 * what the settings form displays inline.
 */
export async function updateProfile(
  userId: string,
  update: ProfileUpdate,
): Promise<AccountProfile> {
  const current = await loadProfile(userId);

  // Clearing is not a change while they are already cleared, so a settings
  // form that sends every field still saves the username or email beside them.
  if (
    (update.displayName !== undefined && update.displayName.length > 0) ||
    (update.bio !== undefined && update.bio.length > 0)
  ) {
    await assertProfileNotHidden(userId);
  }

  const changes: Record<string, unknown> = {};

  if (update.username !== undefined && update.username !== current.username) {
    const taken = await db.orm.auth.User.select("id")
      .where((u) => u.username.eq(update.username!))
      .first();

    if (taken) {
      throw HttpError.badRequest("Some of the details need fixing.", {
        username: "That username is already taken.",
      });
    }

    changes["username"] = update.username;
  }

  if (update.email !== undefined && update.email !== current.email) {
    // A password reset goes to whatever address the account holds, so a
    // session alone must not be able to change it. Before the lookup below,
    // so the answer about an address is not free either.
    await assertFreshGoogle(userId, update.googleIdToken);
    await confirmIdentity(userId, update.password, update.code);

    const taken = await db.orm.auth.User.select("id")
      .where((u) => u.email.eq(update.email!))
      .first();

    if (taken) {
      throw HttpError.badRequest("Some of the details need fixing.", {
        email: "That email address is already in use.",
      });
    }

    changes["email"] = update.email;
    // The new address has not been proven to belong to this person, and
    // Google sign-in matches accounts by *verified* email — leaving the flag
    // set would let anyone claim a stranger's address and inherit their
    // Google login.
    changes["emailVerified"] = false;
    // Whoever holds the old address's Google identity loses this way in. An
    // account with no password keeps it, having no other.
    const credentials = await db.orm.auth.User.select("passwordHash")
      .where((u) => u.id.eq(userId))
      .first();
    if (credentials?.passwordHash) changes["googleId"] = null;
  }

  if (update.displayName !== undefined) {
    // Empty means "no display name": the UI falls back to the username, which
    // reads better than a blank heading.
    changes["displayName"] = update.displayName.length > 0
      ? update.displayName
      : null;
  }

  if (update.bio !== undefined) {
    changes["bio"] = update.bio.length > 0 ? update.bio : null;
  }

  if (update.isAuthor !== undefined && update.isAuthor !== current.isAuthor) {
    changes["isAuthor"] = update.isAuthor;
  }

  const birthdayChanged =
    update.birthday !== undefined &&
    (update.birthday?.month !== current.birthday?.month ||
      update.birthday?.day !== current.birthday?.day);

  if (birthdayChanged) await setBirthday(userId, update.birthday ?? null);

  if (Object.keys(changes).length === 0) {
    return birthdayChanged ? loadProfile(userId) : current;
  }

  // `updatedAt` has no `@updatedAt` behaviour in the contract, so every write
  // path sets it. The column's codec encodes a `Temporal.Instant`; a string
  // is rejected outright.
  changes["updatedAt"] = Temporal.Now.instant();

  try {
    await db.orm.auth.User.where((u) => u.id.eq(userId)).update(changes);
  } catch (error) {
    // The checks above race concurrent updates; the unique indexes are the
    // real arbiter and 23505 is how they say someone got there first.
    if (
      error instanceof Error &&
      "sqlState" in error &&
      (error as { sqlState?: string }).sqlState === "23505"
    ) {
      throw HttpError.conflict("That username or email is already taken.");
    }

    throw error;
  }

  return loadProfile(userId);
}

/**
 * Stores a new avatar and points the account at it.
 *
 * The bytes decide the type — see `lib/image.ts` for why the declared one is
 * not trusted — and the previous file is removed only after the row is
 * updated, so a failed write never leaves the profile pointing at a file that
 * is gone.
 */
export async function setAvatar(
  userId: string,
  bytes: Buffer,
): Promise<AccountProfile> {
  if (bytes.length === 0) {
    throw HttpError.badRequest("That upload was empty.", {
      avatar: "Choose an image to upload.",
    });
  }

  if (bytes.length > MAX_AVATAR_BYTES) {
    throw new HttpError(
      413,
      "payload_too_large",
      "That image is too large. Pick one under 2 MB.",
      { avatar: "That image is too large. Pick one under 2 MB." },
    );
  }

  await assertProfileNotHidden(userId);

  const kind = sniffImage(bytes);

  if (!kind) {
    throw HttpError.badRequest("That file is not an image we can read.", {
      avatar: "Use a PNG, JPEG, WebP or GIF image.",
    });
  }

  const previous = (await loadProfile(userId)).avatarUrl;

  const stored = await storage.put({
    prefix: "avatars",
    data: bytes,
    extension: kind.extension,
    contentType: kind.contentType,
  });
  await recordUpload(userId, stored.url);

  try {
    await db.orm.auth.User.where((u) => u.id.eq(userId)).update({
      avatarUrl: stored.url,
      updatedAt: Temporal.Now.instant(),
    });
  } catch (error) {
    // Nothing references the file we just wrote, so it would leak.
    await discardUpload(userId, stored.url);
    throw error;
  }

  await discardUpload(userId, previous);

  return loadProfile(userId);
}

/** Clears the avatar, falling the UI back to the generated monogram. */
export async function removeAvatar(userId: string): Promise<AccountProfile> {
  const previous = (await loadProfile(userId)).avatarUrl;

  if (previous) {
    await db.orm.auth.User.where((u) => u.id.eq(userId)).update({
      avatarUrl: null,
      updatedAt: Temporal.Now.instant(),
    });

    await discardUpload(userId, previous);
  }

  return loadProfile(userId);
}

/* Deletion --------------------------------------------------------------- */

/**
 * What a caller must send to close their account.
 *
 * `confirmUsername` is not security — anyone holding the session already
 * knows it — it is the friction that separates "I meant this" from a
 * mis-click on an irreversible button. The password is the security part; an
 * account without one confirms with Google instead.
 */
export interface AccountDeletion {
  confirmUsername: string;
  password?: string | undefined;
  googleIdToken?: string | undefined;
}

/**
 * Closes an account and removes what it left behind.
 *
 * **The policy is hard deletion, and it includes the person's stories.** That
 * is the promise the settings page has always made ("This removes your
 * profile, stories, comments and reading history"), and quietly keeping
 * published work under an "[deleted]" byline would make that a lie. It is the
 * harsher of the two reasonable choices: the alternative — anonymising
 * authorship so readers keep the story — is defensible, but it takes the
 * author's decision away from them and cannot be undone either.
 *
 * Two consequences worth stating plainly:
 *
 * - Other readers' shelves, ratings, comments and reading progress against
 *   those stories go with them. There is no story left for those rows to
 *   point at, so this is deletion, not a cascade we chose.
 * - Clubs and channels this person created are deleted along with their
 *   memberships and posts. Transfer of ownership is a feature those tasks
 *   can add; inventing one here would be guessing at it.
 *
 * The row removal runs in one transaction, so a failure part-way through
 * cannot leave an account half gone. The avatar file and the sessions are
 * cleaned up *after* it commits, because neither can be rolled back.
 */
export async function deleteAccount(
  userId: string,
  input: AccountDeletion,
): Promise<void> {
  const user = await db.orm.auth.User.select("id", "username", "passwordHash")
    .where((u) => u.id.eq(userId))
    .first();

  if (!user) throw HttpError.unauthorized("Your account no longer exists.");

  if (input.confirmUsername.trim().toLowerCase() !== user.username) {
    throw HttpError.badRequest("Some of the details need fixing.", {
      confirmUsername: `Type ${user.username} to confirm.`,
    });
  }

  await assertFreshGoogle(userId, input.googleIdToken);

  if (user.passwordHash !== null) {
    // An unreadable stored hash counts as a mismatch rather than a 500 — the
    // same rule `services/passwords.ts` applies, for the same reason.
    const valid =
      input.password !== undefined &&
      (await argon2
        .verify(user.passwordHash, input.password)
        .catch(() => false));

    if (!valid) {
      throw HttpError.badRequest("Some of the details need fixing.", {
        password: "That is not your password.",
      });
    }
  }

  /**
   * Settle any badge evaluation or notification fan-out still in flight before
   * the transaction opens.
   *
   * Both are fire-and-forget, so a comment posted a moment ago can still be
   * about to insert a `gamification.UserBadge` row or a
   * `notifications.Notification` one. Landing between the sweep of that table
   * below and the `auth.User` delete at the end, it breaches
   * `userBadge_userId_fkey` or `notification_userId_fkey` and fails the whole
   * deletion -- a 500 on the one request that must not need retrying. Draining
   * first is enough: nothing issues a new evaluation for an account that is
   * being deleted.
   *
   * The notification case is the wider of the two, because a fan-out writes
   * rows for *other* people: a reply this account posted a moment ago is about
   * to name it as the actor in somebody else's list, and that row breaches
   * `notification_actorId_fkey` instead. The sweep below therefore clears both
   * columns, and this drain is what stops one arriving after it.
   */
  await drainDeferredWrites();

  await db.transaction(async (tx) => {
    const stories = await tx.orm.content.Story.select("id")
      .where((story) => story.authorId.eq(userId))
      .all();

    /**
     * Their stories, with everything other readers left on them. The same
     * sweep `deleteStory` uses, so the two cannot drift apart again. Recaps of
     * their chapters go with it, which they would have to regardless: a recap
     * is written from a member's own unpublished prose, and erasing the prose
     * while keeping a model's paraphrase of it is not a deletion.
     */
    for (const { id: storyId } of stories) {
      await removeStory(tx, storyId);
    }

    /**
     * The AI cost records made on this person's behalf. They hold no text,
     * but a row per question with a timestamp is still a history of what one
     * person did, and it goes with them. One statement rather than the ORM's
     * one-row-per-call delete: an active reader has thousands. Conversations,
     * recaps, story-bible rows and continuity checks need no line here --
     * they cascade from the account or from the stories removed above.
     */
    await tx.query(
      db.raw.sql`DELETE FROM "ai"."usageEvent" WHERE "userId" = ${userId}`.affectedCount().build(),
    );

    /**
     * What this person left on other people's work.
     *
     * Likes first, in two directions, and both before the comments below.
     *
     * The ones they *gave* have to go because a like they left under a seeded
     * story is a row the per-story sweep above never visited, and
     * `commentLike_userId_fkey` would refuse the user delete at the end. The
     * ones they *received* have to go because a comment of theirs on somebody
     * else's story may have been liked by a third party, and
     * `commentLike_commentId_fkey` would refuse that comment's delete -- the
     * failure nobody would see until a real account with a popular comment
     * asked to leave.
     */
    await deleteAll(() =>
      tx.orm.engagement.CommentLike.where((like) => like.userId.eq(userId)),
    );
    // Taken off each liked story's `likeCount` as they go, as an unlike would.
    await tx.query(
      db.raw.sql`
        WITH removed AS (
          DELETE FROM "engagement"."chapterLike" WHERE "userId" = ${userId}
          RETURNING "chapterId"
        ),
        per_story AS (
          SELECT c."storyId", count(*)::int AS n
            FROM removed
            JOIN "content"."chapter" AS c ON c."id" = removed."chapterId"
           GROUP BY c."storyId"
        )
        UPDATE "content"."story" AS s
           SET "likeCount" = GREATEST(s."likeCount" - per_story.n, 0)
          FROM per_story
         WHERE s."id" = per_story."storyId"
      `.affectedCount().build(),
    );

    /**
     * Their comments on other people's stories, and the replies under them --
     * the same rule `deleteComment` applies when a thread is retracted. One
     * statement each, because the replies point back into the same table and
     * the ORM's row-at-a-time delete can take a thread before its replies (see
     * `services/removal.ts`). Likes on any of those rows go first.
     */
    // The bells quote these words, and are found through the rows, so they go
    // first. Locked, so that a fan-out still writing them finishes before that.
    await tx.query(
      db.raw.sql`SELECT "id" FROM "engagement"."comment" WHERE "userId" = ${userId} OR "parentId" IN (SELECT "id" FROM "engagement"."comment" WHERE "userId" = ${userId}) FOR UPDATE`.affectedCount().build(),
    );
    await tx.query(
      db.raw.sql`
        DELETE FROM "notifications"."notification"
         WHERE "sourceType" = 'COMMENT'
           AND "sourceId" IN (SELECT "id" FROM "engagement"."comment" WHERE "userId" = ${userId} OR "parentId" IN (SELECT "id" FROM "engagement"."comment" WHERE "userId" = ${userId}))
      `.affectedCount().build(),
    );
    await tx.query(
      db.raw.sql`
        DELETE FROM "engagement"."commentLike"
         WHERE "commentId" IN (
           SELECT "id" FROM "engagement"."comment"
            WHERE "userId" = ${userId}
               OR "parentId" IN (SELECT "id" FROM "engagement"."comment" WHERE "userId" = ${userId})
         )
      `.affectedCount().build(),
    );
    await tx.query(
      db.raw.sql`
        DELETE FROM "engagement"."comment"
         WHERE "userId" = ${userId}
            OR "parentId" IN (SELECT "id" FROM "engagement"."comment" WHERE "userId" = ${userId})
      `.affectedCount().build(),
    );
    await deleteAll(() =>
      tx.orm.engagement.Rating.where((row) => row.userId.eq(userId)),
    );
    await deleteAll(() =>
      tx.orm.engagement.ReadingHistory.where((row) => row.userId.eq(userId)),
    );
    /**
     * Every story they opened and every chapter they read, on somebody else's
     * work -- the per-story sweep above only reached their own.
     *
     * These are attributed events rather than content: what is lost is the
     * knowledge that *this account* was one of the visitors, which is exactly
     * what deleting the account is for. The story's lifetime `viewCount` is a
     * separate column and is deliberately left where it is: it counts what
     * happened, and it did happen.
     */
    await deleteAll(() =>
      tx.orm.engagement.ChapterRead.where((row) => row.userId.eq(userId)),
    );
    await deleteAll(() =>
      tx.orm.engagement.StoryView.where((row) => row.userId.eq(userId)),
    );
    /**
     * Both ends of the follow graph. One column names this account and the
     * other names somebody who stays, so sweeping only one of them leaves
     * rows that breach `follow_followingId_fkey` at the user delete below.
     */
    await deleteAll(() =>
      tx.orm.engagement.Follow.where((row) => row.followerId.eq(userId)),
    );
    await deleteAll(() =>
      tx.orm.engagement.Follow.where((row) => row.followingId.eq(userId)),
    );
    await deleteAll(() =>
      tx.orm.engagement.UserBlock.where((row) => row.blockerId.eq(userId)),
    );
    await deleteAll(() =>
      tx.orm.engagement.UserBlock.where((row) => row.blockedId.eq(userId)),
    );
    await deleteAll(() =>
      tx.orm.moderation.AiAnswer.where((row) => row.userId.eq(userId)),
    );
    await deleteAll(() =>
      tx.orm.library.LibraryEntry.where((row) => row.userId.eq(userId)),
    );
    await deleteAll(() =>
      tx.orm.challenges.ChallengeEntry.where((row) => row.userId.eq(userId)),
    );
    await deleteAll(() =>
      tx.orm.gamification.UserBadge.where((row) => row.userId.eq(userId)),
    );
    // The three preference tables, all of which key on `auth.User`.
    await deletePreferencesFor(tx, userId);
    // Addressed to them, and caused by them. See the drain above.
    await deleteAll(() =>
      tx.orm.notifications.Notification.where((row) => row.userId.eq(userId)),
    );
    await deleteAll(() =>
      tx.orm.notifications.Notification.where((row) => row.actorId.eq(userId)),
    );

    /**
     * Both ends of `moderation.Report`, and deliberately not the same way.
     *
     * The reports this account *filed* go with it: they are its own words
     * about somebody else, and a queue entry whose author no longer exists is
     * a complaint nobody can follow up.
     *
     * The reports it *resolved* stay, with the name dropped. They are the
     * record of a decision taken about a third party's content, and that
     * decision did not stop being true because the moderator left; deleting
     * them would quietly reopen nothing and lose the only trace of why a
     * comment is hidden. Null satisfies `report_resolvedById_fkey`, which is
     * what makes keeping them possible at all.
     */
    await deleteAll(() =>
      tx.orm.moderation.Report.where((row) => row.reporterId.eq(userId)),
    );

    // One update per row, the way the loops above are: `update()` changes one
    // row per call in this client, the same property `deleteAll` exists for.
    const resolved = await tx.orm.moderation.Report.select("id")
      .where((row) => row.resolvedById.eq(userId))
      .all();

    for (const { id } of resolved) {
      await tx.orm.moderation.Report.where((row) => row.id.eq(id)).update({
        resolvedById: null,
        updatedAt: Temporal.Now.instant(),
      });
    }
    /**
     * Clubs they alone own go, with everything in them. Ownership is the
     * membership row, never `creatorId` (see `services/clubs.ts`): a club they
     * started and handed over is somebody else's and stays, and one handed to
     * them is theirs to take with them, or it would be left with no owner.
     * Before the per-user sweeps below, which need the memberships.
     */
    const owned = await tx.orm.clubs.ClubMembership.select("clubId")
      .where((row) => row.userId.eq(userId))
      .where((row) => row.role.eq("OWNER"))
      .all();
    const created = await tx.orm.clubs.BookClub.select("id")
      .where((club) => club.creatorId.eq(userId))
      .all();

    for (const clubId of new Set([
      ...owned.map((row) => row.clubId),
      ...created.map((row) => row.id),
    ])) {
      const owners = await tx.orm.clubs.ClubMembership.select("userId")
        .where((row) => row.clubId.eq(clubId))
        .where((row) => row.role.eq("OWNER"))
        .all();
      const heir = owners.find((row) => row.userId !== userId);

      if (!heir) {
        await removeClub(tx, clubId);
      } else if (created.some((row) => row.id === clubId)) {
        // The column is a foreign key onto the account being deleted.
        await tx.orm.clubs.BookClub.where((club) => club.id.eq(clubId)).update({
          creatorId: heir.userId,
        });
      }
    }

    /** Channels they created, with everything in them. */
    const channels = await tx.orm.channels.BroadcastChannel.select("id")
      .where((channel) => channel.authorId.eq(userId))
      .all();

    for (const { id: channelId } of channels) {
      await removeChannel(tx, channelId);
    }

    // The bells quote these words, and are found through the rows, so they go
    // first. Locked, so that a fan-out still writing them finishes before that.
    await tx.query(
      db.raw.sql`SELECT "id" FROM "clubs"."clubDiscussion" WHERE "userId" = ${userId} OR "parentId" IN (SELECT "id" FROM "clubs"."clubDiscussion" WHERE "userId" = ${userId}) FOR UPDATE`.affectedCount().build(),
    );
    await tx.query(
      db.raw.sql`
        DELETE FROM "notifications"."notification"
         WHERE "sourceType" = 'CLUB_DISCUSSION'
           AND "sourceId" IN (SELECT "id" FROM "clubs"."clubDiscussion" WHERE "userId" = ${userId} OR "parentId" IN (SELECT "id" FROM "clubs"."clubDiscussion" WHERE "userId" = ${userId}))
      `.affectedCount().build(),
    );

    /**
     * What they posted in other people's clubs, and the replies under their
     * threads -- what `deleteDiscussion` does when a thread is retracted. One
     * statement, for the self-reference reason given above for comments.
     */
    await tx.query(
      db.raw.sql`
        DELETE FROM "clubs"."clubDiscussion"
         WHERE "userId" = ${userId}
            OR "parentId" IN (SELECT "id" FROM "clubs"."clubDiscussion" WHERE "userId" = ${userId})
      `.affectedCount().build(),
    );
    await deleteAll(() =>
      tx.orm.clubs.ClubMembership.where((row) => row.userId.eq(userId)),
    );
    await deleteAll(() =>
      tx.orm.channels.ChannelSubscriber.where((row) => row.userId.eq(userId)),
    );

    /**
     * Challenges they hosted (admins only), with everyone's entries. The
     * entries are places in a challenge that is going; the stories entered
     * stay, because they belong to their authors.
     */
    await tx.query(
      db.raw.sql`
        DELETE FROM "challenges"."challengeEntry"
         WHERE "challengeId" IN (SELECT "id" FROM "challenges"."writingChallenge" WHERE "hostId" = ${userId})
      `.affectedCount().build(),
    );
    await tx.query(
      db.raw.sql`DELETE FROM "challenges"."writingChallenge" WHERE "hostId" = ${userId}`.affectedCount().build(),
    );

    await tx.orm.auth.User.where((row) => row.id.eq(userId)).delete();
  });

  // Past the point of no return: neither of these can fail the deletion, and
  // both would be wrong to retry against an account that no longer exists.
  await revokeAllSessions(userId);
  // Every file they uploaded: avatar, covers, attachments, and anything
  // uploaded but never used.
  await discardUploadsOf(userId);
}
