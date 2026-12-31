/**
 * Blocking. One-way and silent: the blocked person is not told.
 *
 * A block hides the blocked person's comments, club posts, replies, channel
 * posts and notifications from the blocker, and stops them following the
 * blocker or commenting on (or sending beta feedback about) the blocker's
 * stories. Read paths filter with `blockedIds`; write paths refuse with
 * `assertNotBlockedBy`. A new surface that shows one reader another's words
 * has to call the first.
 */

import { db } from "../prisma/db.js";
import { HttpError } from "../lib/http-error.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface BlockedUser {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

/** Everybody this viewer has blocked. Empty for a signed-out viewer. */
export async function blockedIds(viewerId: string | null): Promise<string[]> {
  if (viewerId === null) return [];

  const rows = await db.orm.engagement.UserBlock.select("blockedId")
    .where((row) => row.blockerId.eq(viewerId))
    .all();

  return rows.map((row) => row.blockedId);
}

/**
 * Makes a follow and a block between the same two people take turns until the
 * transaction ends, so a follow cannot pass the block check and then be written
 * after the block has removed the follows.
 */
export async function lockPair(tx: Tx, a: string, b: string): Promise<void> {
  const pair = `follow:${[a, b].sort().join(":")}`;
  await tx.query(
    db.raw.sql`SELECT pg_advisory_xact_lock(hashtextextended(${pair}, 0))`.affectedCount().build(),
  );
}

export async function isBlocked(
  blockerId: string,
  blockedId: string,
  handle: Pick<Tx, "orm"> = db,
): Promise<boolean> {
  const row = await handle.orm.engagement.UserBlock.select("blockedId")
    .where((block) => block.blockerId.eq(blockerId))
    .where((block) => block.blockedId.eq(blockedId))
    .first();

  return row !== null && row !== undefined;
}

/** Refuses a write aimed at somebody who has blocked the writer. */
export async function assertNotBlockedBy(
  ownerId: string,
  userId: string,
  handle: Pick<Tx, "orm"> = db,
): Promise<void> {
  if (await isBlocked(ownerId, userId, handle)) {
    throw HttpError.forbidden("You cannot do that: this person is not accepting it from you.");
  }
}

async function idOf(username: string): Promise<string> {
  const row = await db.orm.auth.User.select("id")
    .where((user) => user.username.eq(username.trim().toLowerCase()))
    .first();

  if (!row) throw HttpError.notFound("That profile could not be found.");
  return row.id;
}

/** Blocks somebody and ends any follow between the two. Idempotent. */
export async function blockUser(blockerId: string, username: string): Promise<void> {
  const blockedId = await idOf(username);
  if (blockedId === blockerId) throw HttpError.badRequest("You cannot block yourself.");

  await db.transaction(async (tx) => {
    await lockPair(tx, blockerId, blockedId);
    await tx.query(
      db.raw.sql`
        INSERT INTO "engagement"."userBlock" ("blockerId", "blockedId", "createdAt")
        VALUES (${blockerId}, ${blockedId}, now())
        ON CONFLICT DO NOTHING
      `.affectedCount().build(),
    );
    await tx.query(
      db.raw.sql`
        DELETE FROM "engagement"."follow"
         WHERE ("followerId" = ${blockerId} AND "followingId" = ${blockedId})
            OR ("followerId" = ${blockedId} AND "followingId" = ${blockerId})
      `.affectedCount().build(),
    );
  });
}

export async function unblockUser(blockerId: string, username: string): Promise<void> {
  const blockedId = await idOf(username);

  await db.orm.engagement.UserBlock.where((row) => row.blockerId.eq(blockerId))
    .where((row) => row.blockedId.eq(blockedId))
    .delete();
}

/** The blocker's list, newest first. */
export async function listBlocked(blockerId: string): Promise<BlockedUser[]> {
  const blocks = await db.orm.engagement.UserBlock.select("blockedId", "createdAt")
    .where((row) => row.blockerId.eq(blockerId))
    .orderBy((row) => row.createdAt.desc())
    .all();
  if (blocks.length === 0) return [];

  const users = await db.orm.auth.User.select("id", "username", "displayName", "avatarUrl")
    .where((user) => user.id.in(blocks.map((block) => block.blockedId)))
    .all();
  const byId = new Map(users.map((user) => [user.id, user]));

  return blocks.flatMap((block) => {
    const user = byId.get(block.blockedId);
    return user
      ? [{ id: user.id, username: user.username, displayName: user.displayName, avatarUrl: user.avatarUrl }]
      : [];
  });
}
