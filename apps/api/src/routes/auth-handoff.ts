/**
 * Handing a signed-in browser session to the desktop app.
 *
 * Google refuses to sign anyone in inside an Electron window, so the app sends
 * the person to their own browser, and this is how the session comes back:
 *
 * 1. The browser, signed in, asks for a **handoff code** (`POST /handoff`),
 *    naming the `state` the app made.
 * 2. The browser opens `scribe://auth?code=…&state=…`, and the operating
 *    system passes that to the app.
 * 3. The app redeems it (`POST /handoff/redeem`) with the code *and* its own
 *    state. That starts a new session in the app's own cookie jar.
 *
 * The code is never a token. It is random, single use, lives for a minute, is
 * hashed at rest (`lib/one-time-token.ts`), and is bound to the `state`, so a
 * code lifted off the link is useless without the value only the app holds.
 */

import { Router } from "express";
import { z } from "zod";
import { db } from "../prisma/db.js";
import { HttpError } from "../lib/http-error.js";
import { parseOrThrow } from "../lib/validate.js";
import { reserveLimit, reserveRateLimit } from "../lib/auth-rate-limit.js";
import {
  consumeOneTimeToken,
  issueOneTimeToken,
} from "../lib/one-time-token.js";
import { hasLiveSession, startSession } from "../lib/sessions.js";
import { requireUser, requireUserId } from "../middleware/current-user.js";

const router = Router();

const NAMESPACE = "handoff";

/** How long the code lives: long enough to switch windows, no longer. */
export const HANDOFF_TTL_SECONDS = 60;

/** The app's random value, base64url. Opaque; only its shape is checked. */
const stateSchema = z
  .string()
  .min(16)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);

const issueSchema = z.object({ state: stateSchema });

const redeemSchema = z.object({
  code: z.string().trim().min(20).max(256),
  state: stateSchema,
});

router.post("/handoff", requireUser, async (req, res) => {
  const userId = requireUserId(res);

  await reserveLimit("handoff", userId, 10);

  const { state } = parseOrThrow(issueSchema, req.body);

  const issuedAt = Date.now();

  // An access token lives fifteen minutes; on its own it must not be
  // exchangeable for a new month-long session.
  if (!(await hasLiveSession(req, userId))) {
    throw HttpError.unauthorized("Please sign in again to open the app.");
  }

  const code = await issueOneTimeToken(
    NAMESPACE,
    userId,
    { state, issuedAt: String(issuedAt) },
    HANDOFF_TTL_SECONDS,
  );

  res.status(200).json({ code, expiresIn: HANDOFF_TTL_SECONDS });
});

router.post("/handoff/redeem", async (req, res) => {
  await reserveRateLimit(req, "handoff", 20);

  const { code, state } = parseOrThrow(redeemSchema, req.body);

  const consumed = await consumeOneTimeToken(NAMESPACE, code);

  // Spending the code first is deliberate: a wrong `state` burns it, so
  // guessing states against a stolen code gets exactly one try.
  if (!consumed || consumed.payload.state !== state) {
    throw HttpError.unauthorized(
      "That sign-in link has expired. Please try again.",
    );
  }

  const user = await db.orm.auth.User.where((u) =>
    u.id.eq(consumed.userId),
  ).first();

  if (!user) {
    throw HttpError.unauthorized(
      "That sign-in link has expired. Please try again.",
    );
  }

  const accessToken = await startSession(
    res,
    user.id,
    true,
    Number(consumed.payload.issuedAt),
  );

  res.status(200).json({
    message: "Login successful",
    accessToken,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
    },
  });
});

export default router;
