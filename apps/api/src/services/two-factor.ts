/**
 * Optional two-factor sign-in with an authenticator app.
 *
 * Turning it on is two requests: `beginSetup` hands out a secret, and
 * `enable` switches it on only once a code proves the app holds it. From then
 * on a password or Google sign-in earns a **challenge** instead of a session,
 * and `verifyChallenge` exchanges the challenge and a code for one.
 *
 * A "code" is either six digits from the app or one of the recovery codes,
 * each of which works once.
 */

import { createHash, randomBytes } from "node:crypto";
import { Temporal } from "temporal-polyfill";
import { db } from "../prisma/db.js";
import { deleteAll } from "../prisma/delete-all.js";
import { HttpError } from "../lib/http-error.js";
import { reserveLimit } from "../lib/auth-rate-limit.js";
import { connectRedis, redis } from "../lib/redis.js";
import { open, seal } from "../lib/secret-box.js";
import {
  base32Encode,
  matchTotp,
  newTotpSecret,
  otpauthUri,
} from "../lib/totp.js";
import { passwordMatches } from "./passwords.js";

const CHALLENGE_TTL_SECONDS = 5 * 60;
const CHALLENGE_ATTEMPTS = 5;
/** Wrong codes or passwords per account per window, across all challenges. */
const FAILURE_LIMIT = 10;
export const RECOVERY_CODE_COUNT = 10;

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const challengeKey = (challenge: string) =>
  `auth:2fa:challenge:${sha256(challenge)}`;

/** Case, spaces and dashes are how a code was copied, not part of it. */
const normaliseRecoveryCode = (code: string) =>
  code.toUpperCase().replace(/[^A-Z2-7]/g, "");

async function findTwoFactor(userId: string) {
  return db.orm.auth.TwoFactor.where((row) => row.userId.eq(userId)).first();
}

export async function twoFactorStatus(userId: string) {
  const row = await findTwoFactor(userId);

  if (!row?.enabledAt) return { enabled: false, recoveryCodesRemaining: 0 };

  const codes = await db.orm.auth.TwoFactorRecoveryCode.select("codeHash")
    .where((code) => code.userId.eq(userId))
    .all();

  return { enabled: true, recoveryCodesRemaining: codes.length };
}

async function removeRecoveryCodes(userId: string): Promise<void> {
  await deleteAll(() =>
    db.orm.auth.TwoFactorRecoveryCode.where((row) => row.userId.eq(userId)),
  );
}

/** Takes two-factor off with no questions asked. Callers do the asking. */
export async function removeTwoFactor(userId: string): Promise<void> {
  await removeRecoveryCodes(userId);
  await db.orm.auth.TwoFactor.where((row) => row.userId.eq(userId)).delete();
}

/** Returns the new codes in the clear: the only time they exist that way. */
async function replaceRecoveryCodes(userId: string): Promise<string[]> {
  await removeRecoveryCodes(userId);

  const codes: string[] = [];

  for (let index = 0; index < RECOVERY_CODE_COUNT; index += 1) {
    // 10 base32 characters: 50 bits.
    const raw = base32Encode(randomBytes(7)).slice(0, 10);
    await db.orm.auth.TwoFactorRecoveryCode.create({
      userId,
      codeHash: sha256(raw),
    });
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }

  return codes;
}

/**
 * Spends a code. False for a wrong one, and for an app code that has already
 * been used.
 */
async function spendCode(userId: string, code: string): Promise<boolean> {
  const digits = code.replace(/\s/g, "");

  if (!/^\d{6}$/.test(digits)) {
    const spent = await db.orm.auth.TwoFactorRecoveryCode.where((row) =>
      row.userId.eq(userId),
    )
      .where((row) => row.codeHash.eq(sha256(normaliseRecoveryCode(code))))
      .delete();

    return spent !== null;
  }

  const row = await findTwoFactor(userId);
  if (!row) return false;

  const step = matchTotp(open(row.secret), digits);
  if (step === null) return false;

  // Compare-and-set, so two requests with one code cannot both win.
  const claimed = await db.orm.auth.TwoFactor.where((r) => r.userId.eq(userId))
    .where((r) => r.lastUsedStep.lt(step))
    .update({ lastUsedStep: step });

  return claimed !== null;
}

/** Throws unless `code` is good, and counts a wrong one against the account. */
async function requireCode(userId: string, code: string): Promise<void> {
  const attempt = await reserveLimit("twofactor", userId, FAILURE_LIMIT);

  if (!(await spendCode(userId, code))) {
    throw HttpError.badRequest("That code is not right.", {
      code: "That code is wrong or has already been used.",
    });
  }

  await attempt.refund();
}

/**
 * Turning two-factor on or off asks for the password again, so that a session
 * left open on a shared computer is not enough. A Google-only account has no
 * password to ask for.
 */
async function requirePassword(
  userId: string,
  password: string | undefined,
): Promise<{ email: string }> {
  const user = await db.orm.auth.User.select("email", "passwordHash")
    .where((u) => u.id.eq(userId))
    .first();

  if (!user) throw HttpError.unauthorized("Your account no longer exists.");

  if (user.passwordHash !== null) {
    const attempt = await reserveLimit("twofactor", userId, FAILURE_LIMIT);

    if (!password || !(await passwordMatches(user.passwordHash, password))) {
      throw HttpError.badRequest("Some of the details need fixing.", {
        password: "That is not your password.",
      });
    }

    await attempt.refund();
  }

  return { email: user.email };
}

/**
 * For a change that could hand the account to whoever holds the session, such
 * as a new email address: the password, and a code when two-factor is on.
 */
export async function confirmIdentity(
  userId: string,
  password: string | undefined,
  code: string | undefined,
): Promise<void> {
  await requirePassword(userId, password);

  if (!(await findTwoFactor(userId))?.enabledAt) return;

  if (!code) {
    throw HttpError.badRequest("Some of the details need fixing.", {
      code: "Enter a code from your authenticator app.",
    });
  }

  await requireCode(userId, code);
}

const alreadyOn = () =>
  HttpError.conflict("Two-factor sign-in is already on.");

/**
 * A password reset on an unconfirmed address removes the second factor, so one
 * set up before confirming would not protect against a stolen inbox.
 */
async function requireConfirmedEmail(userId: string): Promise<void> {
  const owner = await db.orm.auth.User.select("emailVerified")
    .where((u) => u.id.eq(userId))
    .first();
  if (!owner?.emailVerified) {
    throw HttpError.forbidden(
      "Confirm your email address before turning on two-step sign-in.",
    );
  }
}

export async function beginSetup(userId: string, password?: string) {
  const { email } = await requirePassword(userId, password);
  const existing = await findTwoFactor(userId);

  if (existing?.enabledAt) throw alreadyOn();

  await requireConfirmedEmail(userId);

  const secret = newTotpSecret();

  if (existing) {
    await db.orm.auth.TwoFactor.where((row) => row.userId.eq(userId)).update({
      secret: seal(secret),
    });
  } else {
    await db.orm.auth.TwoFactor.create({ userId, secret: seal(secret) });
  }

  return { secret, otpauthUri: otpauthUri(secret, email) };
}

export async function enableTwoFactor(
  userId: string,
  code: string,
): Promise<string[]> {
  const row = await findTwoFactor(userId);

  if (!row) throw HttpError.conflict("Start the setup again.");
  if (row.enabledAt) throw alreadyOn();
  // The address may have changed since setup began.
  await requireConfirmedEmail(userId);

  await requireCode(userId, code);

  const recoveryCodes = await replaceRecoveryCodes(userId);

  await db.orm.auth.TwoFactor.where((r) => r.userId.eq(userId)).update({
    enabledAt: Temporal.Now.instant(),
  });

  return recoveryCodes;
}

async function requireEnabled(userId: string): Promise<void> {
  if (!(await findTwoFactor(userId))?.enabledAt) {
    throw HttpError.conflict("Two-factor sign-in is not on.");
  }
}

export async function disableTwoFactor(
  userId: string,
  input: { code: string; password?: string | undefined },
): Promise<void> {
  await requireEnabled(userId);
  await requirePassword(userId, input.password);
  await requireCode(userId, input.code);
  await removeTwoFactor(userId);
}

export async function regenerateRecoveryCodes(
  userId: string,
  code: string,
): Promise<string[]> {
  await requireEnabled(userId);
  await requireCode(userId, code);
  return replaceRecoveryCodes(userId);
}

/**
 * Called after the first factor has passed. Null when the account has no
 * second one, and the caller should start the session itself.
 *
 * The challenge remembers which password it was issued under, so changing or
 * resetting the password cancels it.
 */
export async function challengeIfEnabled(
  user: { id: string; passwordHash: string | null },
  rememberMe: boolean,
): Promise<string | null> {
  if (!(await findTwoFactor(user.id))?.enabledAt) return null;

  await connectRedis();

  const challenge = randomBytes(32).toString("base64url");

  await redis.set(
    challengeKey(challenge),
    JSON.stringify({
      userId: user.id,
      rememberMe,
      password: sha256(user.passwordHash ?? ""),
    }),
    { EX: CHALLENGE_TTL_SECONDS },
  );

  return challenge;
}

export async function verifyChallenge(challenge: string, code: string) {
  await connectRedis();

  const key = challengeKey(challenge);
  const attemptsKey = `${key}:attempts`;
  const expired = () =>
    HttpError.unauthorized("That sign-in took too long. Please sign in again.");

  const raw = await redis.get(key);
  if (!raw) throw expired();

  const pending = JSON.parse(raw) as {
    userId: string;
    rememberMe: boolean;
    password: string;
  };

  // Counted before the code is looked at, so parallel guesses all count.
  const attempts = await redis.incr(attemptsKey);
  await redis.expire(attemptsKey, CHALLENGE_TTL_SECONDS);

  if (attempts > CHALLENGE_ATTEMPTS) {
    await redis.del(key);
    throw expired();
  }

  const user = await db.orm.auth.User.where((u) =>
    u.id.eq(pending.userId),
  ).first();

  if (!user || sha256(user.passwordHash ?? "") !== pending.password) {
    throw expired();
  }

  await requireCode(user.id, code);

  // One challenge, one session.
  if ((await redis.del(key)) === 0) throw expired();

  return { user, rememberMe: pending.rememberMe };
}
