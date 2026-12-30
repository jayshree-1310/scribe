/**
 * The desktop sign-in handoff, end to end against the development Postgres.
 * Someone signs in (here through the stubbed Google seam), asks for a code,
 * and the "app" redeems it with no cookies of its own.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const verifyGoogleIdToken = vi.fn();

vi.mock("../lib/google.js", () => ({ verifyGoogleIdToken }));

const { default: app } = await import("../app.js");
const { db } = await import("../prisma/db.js");
const { redis, connectRedis } = await import("../lib/redis.js");
const { revokeAllSessions, userSessionsKey } = await import("../lib/sessions.js");
const { databaseAvailable } = await import("../test/harness.js");

const available = await databaseAvailable();

let server: Server;
let baseUrl = "";
const createdUserIds = new Set<string>();

const STATE = "k3J9xQ2mZpVw8rTnLb5Yc7Ad";

async function post(path: string, body: unknown, bearer?: string, cookie?: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (bearer) headers["Authorization"] = `Bearer ${bearer}`;
  if (cookie) headers["Cookie"] = cookie.split(";")[0]!;
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    body: (await response.json()) as any,
    setCookie: (response.headers.getSetCookie?.() ?? []).find((c) =>
      c.startsWith("refreshToken="),
    ),
  };
}

/** A signed-in browser: returns its access token and user id. */
async function signedIn() {
  verifyGoogleIdToken.mockResolvedValueOnce({
    googleId: `g-${Math.random().toString(36).slice(2)}`,
    email: `handoff_${Math.random().toString(36).slice(2)}@fixtures.invalid`,
    emailVerified: true,
    name: "Ada Lovelace",
    picture: null,
  });
  const response = await post("/api/auth/google", { idToken: "stub" });
  createdUserIds.add(response.body.user.id);
  return {
    token: response.body.accessToken as string,
    userId: response.body.user.id as string,
    cookie: response.setCookie!,
  };
}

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

describe.skipIf(!available)("desktop sign-in handoff", () => {
  it("turns a signed-in browser into a session for the app", async () => {
    const { token, userId, cookie } = await signedIn();

    const issued = await post("/api/auth/handoff", { state: STATE }, token, cookie);
    expect(issued.status).toBe(200);
    expect(issued.body.code).toBeTypeOf("string");

    const redeemed = await post("/api/auth/handoff/redeem", {
      code: issued.body.code,
      state: STATE,
    });
    expect(redeemed.status).toBe(200);
    expect(redeemed.body.user.id).toBe(userId);
    expect(redeemed.body.accessToken).toBeTypeOf("string");
    expect(redeemed.setCookie).toContain("HttpOnly");
    expect(JSON.stringify(redeemed.body)).not.toContain("refreshToken");
  });

  it("will not trade an access token alone for a session", async () => {
    const { token } = await signedIn();

    expect((await post("/api/auth/handoff", { state: STATE }, token)).status).toBe(401);
  });

  it("drops a code when every session is revoked", async () => {
    const { token, userId, cookie } = await signedIn();
    const { body } = await post("/api/auth/handoff", { state: STATE }, token, cookie);

    await revokeAllSessions(userId);

    const redeemed = await post("/api/auth/handoff/redeem", { code: body.code, state: STATE });
    expect(redeemed.status).toBe(401);
    expect(await redis.zCard(userSessionsKey(userId))).toBe(0);
  });

  it("needs a signed-in caller to issue a code", async () => {
    const issued = await post("/api/auth/handoff", { state: STATE });
    expect(issued.status).toBe(401);
  });

  it("rejects a malformed state", async () => {
    const { token, cookie } = await signedIn();
    const issued = await post("/api/auth/handoff", { state: "short" }, token, cookie);
    expect(issued.status).toBe(400);
  });

  it("spends a code once", async () => {
    const { token, cookie } = await signedIn();
    const { body } = await post("/api/auth/handoff", { state: STATE }, token, cookie);

    const first = await post("/api/auth/handoff/redeem", { code: body.code, state: STATE });
    const second = await post("/api/auth/handoff/redeem", { code: body.code, state: STATE });
    expect(first.status).toBe(200);
    expect(second.status).toBe(401);
    expect(second.setCookie).toBeUndefined();
  });

  it("refuses a code redeemed with a different state, and burns it", async () => {
    const { token, cookie } = await signedIn();
    const { body } = await post("/api/auth/handoff", { state: STATE }, token, cookie);

    const wrong = await post("/api/auth/handoff/redeem", {
      code: body.code,
      state: "Z".repeat(24),
    });
    expect(wrong.status).toBe(401);

    const right = await post("/api/auth/handoff/redeem", { code: body.code, state: STATE });
    expect(right.status).toBe(401);
  });

  it("refuses a code nobody issued", async () => {
    const response = await post("/api/auth/handoff/redeem", {
      code: "x".repeat(43),
      state: STATE,
    });
    expect(response.status).toBe(401);
  });

  it("keeps only the latest code per person", async () => {
    const { token, cookie } = await signedIn();
    const a = await post("/api/auth/handoff", { state: STATE }, token, cookie);
    const b = await post("/api/auth/handoff", { state: STATE }, token, cookie);

    expect((await post("/api/auth/handoff/redeem", { code: a.body.code, state: STATE })).status).toBe(401);
    expect((await post("/api/auth/handoff/redeem", { code: b.body.code, state: STATE })).status).toBe(200);
  });
});
