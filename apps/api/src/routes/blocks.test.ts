import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectRedis, redis } from "../lib/redis.js";
import { drainDeferredWrites } from "../services/deferred.js";
import { TestApi, databaseAvailable } from "../test/harness.js";

const api = new TestApi();
const available = await databaseAvailable();

let writer: string;
let reader: string;
let admin: string;
let story: { id: string; slug: string };
let club: { id: string; slug: string };
let channel: { id: string; slug: string };

beforeAll(async () => {
  if (!available) return;
  await api.start();

  writer = await api.createUser("bkwriter", { isAuthor: true });
  reader = await api.createUser("bkreader");
  admin = await api.createUser("bkstaff");
  await api.setAdmin(admin);

  story = await api.createStory({ title: "Blocking Story", authorId: writer });
  club = await api.createClub({ name: "Blocking Club", creatorId: writer });
  channel = await api.createChannel({
    name: "Blocking Channel",
    authorId: writer,
  });
}, 30_000);

afterAll(async () => {
  if (available) await api.stop();
});

const username = (id: string) => api.usernameOf(id);

const block = (as: string, target: string, method = "POST") =>
  api.request(`/api/users/${username(target)}/block`, { method, as });

const follow = (as: string, target: string) =>
  api.request(`/api/users/${username(target)}/follow`, { method: "POST", as });

const comment = (as: string) =>
  api.request(`/api/stories/${story.id}/comments`, {
    method: "POST",
    as,
    body: { content: "Hello." },
  });

async function commentIds(as?: string): Promise<string[]> {
  const response = await api.request<{ items: { id: string }[] }>(
    `/api/stories/${story.id}/comments`,
    as ? { as } : {},
  );
  expect(response.status).toBe(200);
  return response.body.items.map((item) => item.id);
}

/** Notifications the fixture reader caused. System ones have no actor. */
async function fromReader(as: string): Promise<number> {
  const response = await api.request<{
    items: { actor: { username: string } | null }[];
  }>("/api/notifications", { as });
  expect(response.status).toBe(200);
  return response.body.items.filter(
    (item) => item.actor?.username === username(reader),
  ).length;
}

describe.skipIf(!available)("blocking a user", () => {
  it("refuses blocking yourself", async () => {
    expect((await block(writer, writer)).status).toBe(400);
  });

  it("hides the blocked person's words and notifications, and stops them", async () => {
    expect((await follow(reader, writer)).status).toBeLessThan(300);
    const posted = await api.createComment({
      storyId: story.id,
      userId: reader,
    });
    expect((await comment(reader)).status).toBeLessThan(300);
    await drainDeferredWrites();
    expect(await fromReader(writer)).toBeGreaterThan(0);

    expect((await block(writer, reader)).status).toBe(204);
    // Blocking twice is not an error.
    expect((await block(writer, reader)).status).toBe(204);

    expect(await commentIds(writer)).not.toContain(posted);
    // Everyone else still sees it.
    expect(await commentIds()).toContain(posted);
    expect(await fromReader(writer)).toBe(0);

    expect((await comment(reader)).status).toBe(403);
    expect((await follow(reader, writer)).status).toBe(403);
    expect((await follow(writer, reader)).status).toBe(400);

    const profile = await api.request<{
      profile: { isBlocked: boolean };
    }>(`/api/users/${username(reader)}`, { as: writer });
    expect(profile.body.profile.isBlocked).toBe(true);

    const list = await api.request<{ items: { username: string }[] }>(
      "/api/account/blocks",
      { as: writer },
    );
    expect(list.body.items.map((item) => item.username)).toEqual([
      username(reader),
    ]);
  });

  it("gives it all back on unblock, except the follow it removed", async () => {
    // The profile page opens on any capitals, so this has to as well.
    const shouted = await api.request(
      `/api/users/${username(reader).toUpperCase()}/block`,
      { method: "DELETE", as: writer },
    );
    expect(shouted.status).toBe(204);
    expect(await fromReader(writer)).toBeGreaterThan(0);
    expect((await comment(reader)).status).toBeLessThan(300);

    const profile = await api.request<{
      profile: { isFollowing: boolean };
    }>(`/api/users/${username(writer)}`, { as: reader });
    expect(profile.body.profile.isFollowing).toBe(false);
  });

  it("hides a blocked owner's channel posts and a blocked member's threads", async () => {
    await api.createChannelPost({ channelId: channel.id });
    await api.addClubMember({ clubId: club.id, userId: reader });
    const started = await api.request(`/api/clubs/${club.id}/discussions`, {
      method: "POST",
      as: reader,
      body: { body: "A thread." },
    });
    expect(started.status).toBeLessThan(300);

    const count = async (path: string, as: string) =>
      (await api.request<{ items: unknown[] }>(path, { as })).body.items.length;
    const posts = `/api/channels/${channel.slug}/posts`;
    const threads = `/api/clubs/${club.slug}/discussions`;

    expect((await block(reader, writer)).status).toBe(204);
    expect((await block(writer, reader)).status).toBe(204);
    expect(await count(posts, reader)).toBe(0);
    expect(await count(threads, writer)).toBe(0);
    expect(await count(threads, reader)).toBe(1);
  });
});

describe.skipIf(!available)("a block and what was already there", () => {
  let author: string;
  let beta: string;
  let other: string;

  beforeAll(async () => {
    author = await api.createUser("bkauthor", { isAuthor: true });
    beta = await api.createUser("bkbeta");
    other = await api.createUser("bkother");
  }, 30_000);

  it("stops old beta feedback being rewritten or answered, either way", async () => {
    const draft = await api.createStory({ title: "Blocking Beta", authorId: author });
    const chapterId = await api.createChapter({ storyId: draft.id, number: 1 });
    const link = await api.request<{ link: { token: string } }>(
      `/api/beta/stories/${draft.id}/link`,
      { method: "POST", as: author },
    );
    await api.request(`/api/beta/invites/${link.body.link.token}/join`, {
      method: "POST",
      as: beta,
    });
    const note = await api.request<{ feedback: { id: string } }>("/api/beta/feedback", {
      method: "POST",
      as: beta,
      body: { chapterId, body: "A kind note." },
    });
    expect(note.status).toBe(201);

    const path = `/api/beta/feedback/${note.body.feedback.id}`;
    const edit = () =>
      api.request(path, { method: "PATCH", as: beta, body: { body: "Rewritten." } });
    const reply = () =>
      api.request(`${path}/reply`, { method: "PUT", as: author, body: { body: "Answer." } });

    expect((await block(author, beta)).status).toBe(204);
    expect((await edit()).status).toBe(403);
    // One-way: the author may still answer the note.
    expect((await reply()).status).toBe(200);
    expect((await block(author, beta, "DELETE")).status).toBe(204);
    expect((await edit()).status).toBe(200);

    expect((await block(beta, author)).status).toBe(204);
    expect((await reply()).status).toBe(403);
    expect((await block(beta, author, "DELETE")).status).toBe(204);
  });

  it("limits blocks and unblocks together, per person", async () => {
    const key = `rl:block:${other}`;
    await connectRedis();
    await redis.set(key, "118", { EX: 600 });
    try {
      expect((await block(other, beta)).status).toBe(204);
      expect((await block(other, beta, "DELETE")).status).toBe(204);

      expect((await block(other, beta)).status).toBe(429);
      expect((await block(other, beta, "DELETE")).status).toBe(429);

      // Somebody else's budget is their own.
      expect((await block(author, beta)).status).toBe(204);
      expect((await block(author, beta, "DELETE")).status).toBe(204);
    } finally {
      await redis.del(key);
    }
  });

  it("leaves no follow behind when a follow and a block race", async () => {
    for (let round = 0; round < 10; round += 1) {
      const [, blocked] = await Promise.all([follow(beta, author), block(author, beta)]);
      expect(blocked.status).toBe(204);
      const profile = await api.request<{ profile: { isFollowing: boolean } }>(
        `/api/users/${username(author)}`,
        { as: beta },
      );
      expect(profile.body.profile.isFollowing).toBe(false);
      expect((await block(author, beta, "DELETE")).status).toBe(204);
    }
  });

  it("leaves a blocked person out of a paragraph's count and its thread", async () => {
    const published = await api.createStory({ title: "Blocking Paragraph", authorId: author });
    const chapterId = await api.createChapter({
      storyId: published.id,
      number: 1,
      content: "A first line.",
    });
    const post = async (as: string, body: Record<string, unknown>) => {
      const response = await api.request<{ comment: { id: string } }>(
        `/api/stories/${published.id}/comments`,
        { method: "POST", as, body },
      );
      expect(response.status).toBe(201);
      return response.body.comment.id;
    };
    const thread = await post(other, { content: "Mine.", chapterId, paragraph: 0 });
    await post(beta, { content: "A reply.", parentId: thread });
    await post(beta, { content: "A thread.", chapterId, paragraph: 0 });

    const seen = async () => {
      const counts = await api.request<{ paragraphs: { count: number }[] }>(
        `/api/chapters/${chapterId}/paragraph-comments`,
        { as: author },
      );
      const list = await api.request<{ items: { id: string; replyCount: number }[] }>(
        `/api/stories/${published.id}/comments?chapterId=${chapterId}&paragraph=0`,
        { as: author },
      );
      return {
        count: counts.body.paragraphs[0]?.count,
        threads: list.body.items.length,
        replies: list.body.items.find((item) => item.id === thread)?.replyCount,
      };
    };

    expect(await seen()).toEqual({ count: 3, threads: 2, replies: 1 });
    expect((await block(author, beta)).status).toBe(204);
    expect(await seen()).toEqual({ count: 1, threads: 1, replies: 0 });
    expect((await block(author, beta, "DELETE")).status).toBe(204);
  });

  it("does not let a blocked follower silence a list's later ones", async () => {
    const list = await api.request<{ list: { id: string } }>("/api/lists", {
      method: "POST",
      as: author,
      body: { name: "Blocking list", isPublic: true },
    });
    expect(list.status).toBe(201);
    const followList = (as: string) =>
      api.request(`/api/lists/${list.body.list.id}/follow`, { method: "POST", as });
    const followers = async () => {
      await drainDeferredWrites();
      const response = await api.request<{
        items: { type: string; actor: { username: string } | null }[];
      }>("/api/notifications", { as: author });
      return response.body.items
        .filter((item) => item.type === "LIST_FOLLOW")
        .map((item) => item.actor?.username);
    };

    expect((await block(author, beta)).status).toBe(204);
    expect((await followList(beta)).status).toBe(200);
    expect(await followers()).toEqual([]);
    expect((await followList(other)).status).toBe(200);
    expect(await followers()).toEqual([username(other)]);
  });
});

describe.skipIf(!available)("reporting an AI answer", () => {
  const report = (as: string, answer = "Something alarming.") =>
    api.request<{ report: { id: string; targetType: string } }>(
      "/api/reports/ai-answer",
      {
        method: "POST",
        as,
        body: { surface: "ASK_BOOK", question: "Who is it?", answer, reason: "OTHER" },
      },
    );

  it("queues the answer, which can only be closed", async () => {
    // Long enough that an excerpt would have cut the end off.
    const filed = await report(reader, `${"x".repeat(1000)} Something alarming.`);
    expect(filed.status).toBe(201);
    expect(filed.body.report.targetType).toBe("AI_ANSWER");

    const queue = await api.request<{
      items: { id: string; target: { excerpt?: string } }[];
    }>("/api/moderation/reports?targetType=AI_ANSWER", { as: admin });
    const mine = queue.body.items.find(
      (item) => item.id === filed.body.report.id,
    );
    expect(mine?.target.excerpt).toContain("Question: Who is it?");
    expect(mine?.target.excerpt).toContain("Something alarming.");

    const resolve = (action: string) =>
      api.request(
        `/api/moderation/reports/${filed.body.report.id}/resolve`,
        { method: "POST", as: admin, body: { action } },
      );
    expect((await resolve("HIDE")).status).toBe(400);
    expect((await resolve("DISMISS")).status).toBe(200);

    await drainDeferredWrites();
    const told = await api.request<{ items: { title: string }[] }>("/api/notifications", {
      as: reader,
    });
    expect(told.body.items.map((item) => item.title)).toContain(
      "Your report on an AI answer was reviewed",
    );
  });

  it("refuses an empty answer and the generic report route", async () => {
    expect((await report(reader, "")).status).toBe(400);

    const generic = await api.request("/api/reports", {
      method: "POST",
      as: reader,
      body: { targetType: "AI_ANSWER", targetId: story.id, reason: "OTHER" },
    });
    expect(generic.status).toBe(400);
  });
});
