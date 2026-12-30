/**
 * Two-factor sign-in end to end against the development Postgres: turning it
 * on, signing in with a code and with a recovery code, and what cancels it.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const verifyGoogleIdToken = vi.fn();

vi.mock("../lib/google.js", () => ({ verifyGoogleIdToken }));

const { default: app } = await import("../app.js");
const { db } = await import("../prisma/db.js");
const { redis, connectRedis } = await import("../lib/redis.js");
const { currentStep, totpCode } = await import("../lib/totp.js");
const { databaseAvailable } = await import("../test/harness.js");

const available = await databaseAvailable();

let server: Server;
let baseUrl = "";
const createdUserIds = new Set<string>();
const PASSWORD = "Str0ng!passw0rd";

async function call(path: string, body?: unknown, bearer?: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (bearer) headers["Authorization"] = `Bearer ${bearer}`;
  const response = await fetch(`${baseUrl}/api/auth${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: (await response.json()) as any };
}

async function account() {
  const name = `tfa_${Math.random().toString(36).slice(2, 10)}`;
  const email = `${name}@fixtures.invalid`;
  const created = await call("/signup", { username: name, email, password: PASSWORD });
  createdUserIds.add(created.body.user.id);
  await db.orm.auth.User.where((u) => u.id.eq(created.body.user.id)).update({
    emailVerified: true,
  });
  const login = await call("/login", { email, password: PASSWORD });
  return { email, userId: created.body.user.id as string, token: login.body.accessToken as string };
}

/** An account with two-factor on. `next()` is a code not yet spent. */
async function protectedAccount() {
  const user = await account();
  const setup = await call("/2fa/setup", { password: PASSWORD }, user.token);
  const secret = setup.body.secret as string;
  const step = currentStep() - 1;
  const enabled = await call("/2fa/enable", { code: totpCode(secret, step) }, user.token);
  expect(enabled.status).toBe(200);
  let used = step;

  return {
    ...user,
    secret,
    token: enabled.body.accessToken as string,
    recoveryCodes: enabled.body.recoveryCodes as string[],
    next: () => totpCode(secret, ++used),
  };
}

const signIn = (email: string, password = PASSWORD) => call("/login", { email, password });

beforeAll(async () => {
  if (!available) return;
  process.env.GOOGLE_CLIENT_ID ??= "test-client-id.apps.googleusercontent.com";
  await connectRedis();
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  if (!available) return;
  for (const id of createdUserIds) {
    for (const key of await redis.keys(`auth:*${id}*`)) await redis.del(key);
    await db.orm.auth.User.where((u) => u.id.eq(id)).delete();
  }
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

beforeEach(async () => {
  if (!available) return;
  verifyGoogleIdToken.mockReset();
  for (const key of await redis.keys("auth:ratelimit:*")) await redis.del(key);
});

describe.skipIf(!available)("turning it on", () => {
  it("is off until a code proves the app has the secret", async () => {
    const user = await account();

    expect((await call("/2fa/setup", { password: "wrong" }, user.token)).status).toBe(400);
    const setup = await call("/2fa/setup", { password: PASSWORD }, user.token);
    expect(setup.body.otpauthUri).toContain(`secret=${setup.body.secret}`);

    expect((await call("/2fa/enable", { code: "000000x" }, user.token)).status).toBe(400);
    expect((await call("/2fa", undefined, user.token)).body.enabled).toBe(false);
    expect((await signIn(user.email)).body.accessToken).toBeDefined();

    const row = await db.orm.auth.TwoFactor.where((r) => r.userId.eq(user.userId)).first();
    expect(row?.secret).not.toContain(setup.body.secret);
  });

  it("waits for a confirmed email address", async () => {
    const user = await account();
    await db.orm.auth.User.where((u) => u.id.eq(user.userId)).update({
      emailVerified: false,
    });

    expect((await call("/2fa/setup", { password: PASSWORD }, user.token)).status).toBe(403);
  });

  it("gives ten recovery codes", async () => {
    const user = await protectedAccount();

    expect(user.recoveryCodes).toHaveLength(10);
    expect((await call("/2fa", undefined, user.token)).body).toEqual({
      enabled: true,
      recoveryCodesRemaining: 10,
    });
  });
});

describe.skipIf(!available)("signing in", () => {
  it("asks for a code, and takes each code once", async () => {
    const user = await protectedAccount();

    const first = await signIn(user.email);
    expect(first.body.twoFactorRequired).toBe(true);
    expect(first.body.accessToken).toBeUndefined();

    const code = user.next();
    const done = await call("/2fa/verify", { challenge: first.body.challenge, code });
    expect(done.body.user.id).toBe(user.userId);

    // Neither the challenge nor the code works a second time.
    expect((await call("/2fa/verify", { challenge: first.body.challenge, code })).status).toBe(401);
    const second = await signIn(user.email);
    expect((await call("/2fa/verify", { challenge: second.body.challenge, code })).status).toBe(400);
  });

  it("takes a recovery code once, however it was typed", async () => {
    const user = await protectedAccount();
    const code = user.recoveryCodes[0]!.toLowerCase().replace("-", " ");

    const first = await signIn(user.email);
    expect((await call("/2fa/verify", { challenge: first.body.challenge, code })).status).toBe(200);

    const second = await signIn(user.email);
    expect((await call("/2fa/verify", { challenge: second.body.challenge, code })).status).toBe(400);
  });

  it("ends a challenge after five wrong codes", async () => {
    const user = await protectedAccount();
    const { body } = await signIn(user.email);

    for (let i = 0; i < 5; i += 1) {
      await call("/2fa/verify", { challenge: body.challenge, code: "AAAAA-AAAAA" });
    }

    const late = await call("/2fa/verify", { challenge: body.challenge, code: user.next() });
    expect(late.status).toBe(401);
  });

  it("asks a Google sign-in for the code too", async () => {
    const user = await protectedAccount();
    await db.orm.auth.User.where((u) => u.id.eq(user.userId)).update({ emailVerified: true });
    verifyGoogleIdToken.mockResolvedValueOnce({
      googleId: `g-${user.userId}`,
      email: user.email,
      emailVerified: true,
      hostedDomain: "fixtures.invalid",
      name: "Ada",
      picture: null,
    });

    const google = await call("/google", { idToken: "stub" });
    expect(google.body.twoFactorRequired).toBe(true);
    expect(google.body.accessToken).toBeUndefined();
  });

  it("drops a second factor set up on an address its owner had not verified", async () => {
    const user = await protectedAccount();
    // Possible for accounts that turned it on before confirmation was required.
    await db.orm.auth.User.where((u) => u.id.eq(user.userId)).update({
      emailVerified: false,
    });
    verifyGoogleIdToken.mockResolvedValueOnce({
      googleId: `g-${user.userId}`,
      email: user.email,
      emailVerified: true,
      hostedDomain: "fixtures.invalid",
      name: "Ada",
      picture: null,
    });

    const owner = await call("/google", { idToken: "stub" });
    expect(owner.body.accessToken).toBeDefined();
  });
});

describe.skipIf(!available)("managing it", () => {
  it("replaces the recovery codes", async () => {
    const user = await protectedAccount();
    const fresh = await call("/2fa/recovery-codes", { code: user.next() }, user.token);

    expect(fresh.body.recoveryCodes).toHaveLength(10);
    expect(fresh.body.recoveryCodes).not.toContain(user.recoveryCodes[0]);
  });

  it("needs the password and a code to turn off", async () => {
    const user = await protectedAccount();

    expect((await call("/2fa/disable", { code: user.next() }, user.token)).status).toBe(400);
    const off = await call(
      "/2fa/disable",
      { code: user.next(), password: PASSWORD },
      user.token,
    );
    expect(off.status).toBe(200);
    expect((await signIn(user.email)).body.accessToken).toBeDefined();
  });

  it("signs out the devices that were already in", async () => {
    const user = await account();
    const before = user.token;
    const setup = await call("/2fa/setup", { password: PASSWORD }, before);
    await call("/2fa/enable", { code: totpCode(setup.body.secret, currentStep()) }, before);

    expect((await call("/2fa", undefined, before)).status).toBe(401);
  });
});
