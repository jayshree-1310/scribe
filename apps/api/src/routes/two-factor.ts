/**
 * Two-factor sign-in. Mounted at `/api/auth` with the other sign-in routes;
 * the rules are in `services/two-factor.ts`.
 */

import { assertFreshGoogle } from "../services/google-reauth.js";
import { Router } from "express";
import { z } from "zod";
import { parseOrThrow } from "../lib/validate.js";
import {
  reserveRateLimit,
} from "../lib/auth-rate-limit.js";
import { requireUser, requireUserId } from "../middleware/current-user.js";
import { revokeAllSessions, startSession } from "../lib/sessions.js";
import {
  beginSetup,
  disableTwoFactor,
  enableTwoFactor,
  regenerateRecoveryCodes,
  twoFactorStatus,
  verifyChallenge,
} from "../services/two-factor.js";

const router = Router();

/** Six digits, or a recovery code with whatever spacing it was pasted with. */
const code = z.string().trim().min(6).max(32);
const password = z.string().max(128).optional();

const verifySchema = z.object({
  challenge: z.string().min(20).max(256),
  code,
});
const setupSchema = z.object({
  password,
  googleIdToken: z.string().min(1).optional(),
});
const codeSchema = z.object({ code });
const disableSchema = z.object({ code, password });

/** The second half of a sign-in; reachable without a session. */
router.post("/2fa/verify", async (req, res) => {
  await reserveRateLimit(req, "twofactor", 30);

  const body = parseOrThrow(verifySchema, req.body);
  const provenAt = Date.now();
  const { user, rememberMe } = await verifyChallenge(body.challenge, body.code);
  const accessToken = await startSession(res, user.id, rememberMe, provenAt);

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

router.get("/2fa", requireUser, async (_req, res) => {
  res.status(200).json(await twoFactorStatus(requireUserId(res)));
});

router.post("/2fa/setup", requireUser, async (req, res) => {
  const body = parseOrThrow(setupSchema, req.body);

  const userId = requireUserId(res);
  await assertFreshGoogle(userId, body.googleIdToken);

  res.status(200).json(await beginSetup(userId, body.password));
});

/**
 * Turning it on signs every other device out: a session opened before it
 * never passed a second factor.
 */
router.post("/2fa/enable", requireUser, async (req, res) => {
  const userId = requireUserId(res);
  const body = parseOrThrow(codeSchema, req.body);
  const recoveryCodes = await enableTwoFactor(userId, body.code);

  await revokeAllSessions(userId);

  res.status(200).json({
    recoveryCodes,
    accessToken: await startSession(res, userId),
  });
});

router.post("/2fa/disable", requireUser, async (req, res) => {
  const body = parseOrThrow(disableSchema, req.body);

  await disableTwoFactor(requireUserId(res), body);

  res.status(200).json({ message: "Two-factor sign-in is off." });
});

router.post("/2fa/recovery-codes", requireUser, async (req, res) => {
  const body = parseOrThrow(codeSchema, req.body);

  res.status(200).json({
    recoveryCodes: await regenerateRecoveryCodes(
      requireUserId(res),
      body.code,
    ),
  });
});

export default router;
