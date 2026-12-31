/**
 * Public profile and follow routes, mounted at `/api/users`.
 *
 * Reading a profile is open -- `/profile/:username` is a public page, and a
 * signed-in caller additionally learns whether they already follow the person
 * -- so this router is not placed behind `requireUser`. The two writes take
 * `requireUser` as route-level middleware instead.
 *
 * Distinct from `routes/account.ts`, which serves the caller *their own*
 * account at `/api/account` and carries fields no stranger may see. Nothing
 * here takes an id from the body: the person being looked at comes from the
 * path, and the person doing the looking from `requireUserId(res)`.
 */

import { blockUser, unblockUser } from "../services/blocks.js";
import { Router } from "express";
import { z } from "zod";
import { pageSchema, parseOrThrow } from "../lib/validate.js";
import { HttpError } from "../lib/http-error.js";
import { reserveAttempt } from "../lib/rate-limit.js";
import {
  getUserId,
  requireUser,
  requireUserId,
} from "../middleware/current-user.js";
import {
  MAX_PAGE_SIZE,
  followUser,
  getPublicProfile,
  listFollowers,
  listFollowing,
  listUserClubs,
  listUserStories,
  unfollowUser,
} from "../services/users.js";

const router = Router();

/**
 * Follows one caller may make per window. Keyed by *user* rather than by
 * address, for the reason `routes/clubs.ts` gives: following needs a session,
 * so there is a better subject than the IP, and one office behind a single
 * address should not share one budget.
 *
 * Higher than the comment limit because the honest burst is higher -- working
 * through a followers list and following back is a legitimate hundred clicks
 * in a sitting -- and it still stops a script farming a follower graph.
 */
const FOLLOW_LIMIT = 120;

const FOLLOW_WINDOW_SECONDS = 10 * 60;

function followKey(userId: string): string {
  return `rl:follow:${userId}`;
}

/** Blocks and unblocks one caller may make per window, counted together. */
const BLOCK_LIMIT = 120;

const BLOCK_WINDOW_SECONDS = 10 * 60;

/**
 * Charges one block or unblock. Unlike a follow, a refused request is not
 * given back: nothing honest fails here often, and the limit is there to
 * bound what a script can make the database do.
 */
async function chargeBlock(userId: string): Promise<void> {
  const attempt = await reserveAttempt(
    `rl:block:${userId}`,
    BLOCK_LIMIT,
    BLOCK_WINDOW_SECONDS,
  );
  if (attempt.limited) {
    throw HttpError.tooManyRequests(
      "You have blocked or unblocked a lot of people in a short time. Give it a moment and try again.",
      attempt.retryAfter || BLOCK_WINDOW_SECONDS,
    );
  }
}

/**
 * Deliberately *not* `usernameSchema` from `lib/auth-schemas.ts`: that one
 * encodes the rules for *creating* an account, and a lookup must not turn a
 * username it would refuse to mint into a 400. An unknown username is a 404
 * whatever its shape. The bound keeps a pathological URL from reaching the
 * database; the service lower-cases it.
 */
const usernameParamSchema = z.object({
  username: z.string().trim().min(1).max(200),
});

const pageQuerySchema = z.object({
  page: pageSchema,
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(24),
});

/* Profile ---------------------------------------------------------------- */

router.get("/:username", async (req, res, next) => {
  try {
    const { username } = parseOrThrow(usernameParamSchema, req.params);

    res.json({ profile: await getPublicProfile(username, getUserId(req)) });
  } catch (error) {
    next(error);
  }
});

router.get("/:username/stories", async (req, res, next) => {
  try {
    const { username } = parseOrThrow(usernameParamSchema, req.params);
    const query = parseOrThrow(pageQuerySchema, req.query);

    res.json(await listUserStories(username, query, getUserId(req)));
  } catch (error) {
    next(error);
  }
});

/**
 * The clubs this person is in.
 *
 * Public, like the profile it sits on -- see `listUserClubs` for the reasoning
 * and for what it changes. Paginated like the other profile lists rather than
 * capped: somebody in forty clubs has forty clubs.
 */
router.get("/:username/clubs", async (req, res, next) => {
  try {
    const { username } = parseOrThrow(usernameParamSchema, req.params);
    const query = parseOrThrow(pageQuerySchema, req.query);

    res.json(await listUserClubs(username, query, getUserId(req)));
  } catch (error) {
    next(error);
  }
});

/* Follow graph ----------------------------------------------------------- */

router.get("/:username/followers", async (req, res, next) => {
  try {
    const { username } = parseOrThrow(usernameParamSchema, req.params);
    const query = parseOrThrow(pageQuerySchema, req.query);

    res.json(await listFollowers(username, query, getUserId(req)));
  } catch (error) {
    next(error);
  }
});

router.get("/:username/following", async (req, res, next) => {
  try {
    const { username } = parseOrThrow(usernameParamSchema, req.params);
    const query = parseOrThrow(pageQuerySchema, req.query);

    res.json(await listFollowing(username, query, getUserId(req)));
  } catch (error) {
    next(error);
  }
});

router.post("/:username/block", requireUser, async (req, res, next) => {
  try {
    const { username } = parseOrThrow(usernameParamSchema, req.params);
    const userId = requireUserId(res);
    await chargeBlock(userId);
    await blockUser(userId, username);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.delete("/:username/block", requireUser, async (req, res, next) => {
  try {
    const { username } = parseOrThrow(usernameParamSchema, req.params);
    const userId = requireUserId(res);
    await chargeBlock(userId);
    await unblockUser(userId, username);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.post("/:username/follow", requireUser, async (req, res, next) => {
  try {
    const { username } = parseOrThrow(usernameParamSchema, req.params);
    const userId = requireUserId(res);

    const attempt = await reserveAttempt(
      followKey(userId),
      FOLLOW_LIMIT,
      FOLLOW_WINDOW_SECONDS,
    );
    if (attempt.limited) {
      throw HttpError.tooManyRequests(
        "You have followed a lot of people in a short time. Give it a moment and try again.",
        attempt.retryAfter || FOLLOW_WINDOW_SECONDS,
      );
    }

    // Charged only if it lands: a refused request gives the attempt back.
    const state = await followUser(userId, username).catch(attempt.refundAndRethrow);

    // 200 rather than 201: following is idempotent, so the response cannot
    // honestly claim to have created something on the second call.
    res.json(state);
  } catch (error) {
    next(error);
  }
});

router.delete("/:username/follow", requireUser, async (req, res, next) => {
  try {
    const { username } = parseOrThrow(usernameParamSchema, req.params);

    // The refreshed state rather than a 204: the button that just unfollowed
    // has to redraw the follower count either way, and this saves it a
    // follow-up request.
    res.json(await unfollowUser(requireUserId(res), username));
  } catch (error) {
    next(error);
  }
});

export default router;
