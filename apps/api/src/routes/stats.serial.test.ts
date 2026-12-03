import { Temporal } from "temporal-polyfill";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../prisma/db.js";
import type { SiteStats } from "../services/site-stats.js";
import { TestApi, databaseAvailable } from "../test/harness.js";

const api = new TestApi();
const available = await databaseAvailable();

beforeAll(async () => {
  if (available) await api.start();
});

afterAll(async () => {
  if (available) await api.stop();
});

async function readStats(): Promise<SiteStats> {
  const { status, body } = await api.request("/api/stats");
  expect(status).toBe(200);
  return body as SiteStats;
}

/** Everything a fixture changes, as one comparable object. */
function delta(before: SiteStats, after: SiteStats): SiteStats {
  return {
    stories: after.stories - before.stories,
    chaptersReadThisMonth:
      after.chaptersReadThisMonth - before.chaptersReadThisMonth,
    activeClubs: after.activeClubs - before.activeClubs,
    readers: after.readers - before.readers,
  };
}

/**
 * A fresh fixture user per call. The harness keeps only the first few
 * characters of a label, so labels are short and never repeat.
 */
let users = 0;
function user(): Promise<string> {
  users += 1;
  return api.createUser(`st${users}`);
}

const DAY_HOURS = 24;

async function backdateDiscussion(id: string, days: number): Promise<void> {
  await db.orm.clubs.ClubDiscussion.where((row) => row.id.eq(id)).update({
    createdAt: Temporal.Now.instant().subtract({ hours: days * DAY_HOURS }),
  });
}

async function hideDiscussion(id: string): Promise<void> {
  await db.orm.clubs.ClubDiscussion.where((row) => row.id.eq(id)).update({
    hiddenAt: Temporal.Now.instant(),
  });
}

async function hideClub(id: string): Promise<void> {
  await db.orm.clubs.BookClub.where((row) => row.id.eq(id)).update({
    hiddenAt: Temporal.Now.instant(),
  });
}

/*
 * The counts are site-wide, so only an exact delta proves a filter, and an
 * exact delta only holds while nothing else writes. That is why this file is
 * a `.serial.test.ts`: `vitest.config.ts` runs it after every other suite has
 * finished. Each test makes its own fixtures inside the measured window.
 */
describe.skipIf(!available)("GET /api/stats", () => {
  it("answers signed out with four whole numbers", async () => {
    const stats = await readStats();

    for (const key of [
      "stories",
      "chaptersReadThisMonth",
      "activeClubs",
      "readers",
    ] as const) {
      expect(Number.isInteger(stats[key])).toBe(true);
      expect(stats[key]).toBeGreaterThanOrEqual(0);
    }
  });

  it("counts a listed story, a read this month, a club with a fresh post and an account", async () => {
    const author = await user();
    const story = await api.createStory({ title: "Counted", authorId: author });
    const chapter = await api.createChapter({ storyId: story.id, number: 1 });
    const club = await api.createClub({ name: "Counted club", creatorId: author });

    const before = await readStats();

    await api.createStory({ title: "Counted too", authorId: author });
    await api.recordEvent({ storyId: story.id, chapterId: chapter, daysAgo: 29 });
    await api.createDiscussion({ clubId: club.id, userId: author });
    await user();

    expect(delta(before, await readStats())).toEqual({
      stories: 1,
      chaptersReadThisMonth: 1,
      activeClubs: 1,
      readers: 1,
    });
  });

  it("leaves out drafts, catalogue editions, old reads, quiet or hidden clubs and suspended accounts", async () => {
    const author = await user();
    const story = await api.createStory({ title: "Read long ago", authorId: author });
    const chapter = await api.createChapter({ storyId: story.id, number: 1 });
    const quiet = await api.createClub({ name: "Quiet club", creatorId: author });
    const muted = await api.createClub({ name: "Muted club", creatorId: author });
    const hidden = await api.createClub({ name: "Hidden club", creatorId: author });
    const suspended = await user();

    const before = await readStats();

    // A draft and a catalogue edition.
    await api.createStory({ title: "Draft", authorId: author, listed: false });
    await api.createBook({ title: "Catalogue edition", authorId: author });

    // A read one day outside the window.
    await api.recordEvent({ storyId: story.id, chapterId: chapter, daysAgo: 30 });

    // Last post 31 days ago; only post hidden; club itself hidden.
    await backdateDiscussion(
      await api.createDiscussion({ clubId: quiet.id, userId: author }),
      31,
    );
    await hideDiscussion(
      await api.createDiscussion({ clubId: muted.id, userId: author }),
    );
    await api.createDiscussion({ clubId: hidden.id, userId: author });
    await hideClub(hidden.id);

    await api.setSuspended(suspended);

    expect(delta(before, await readStats())).toEqual({
      stories: 0,
      chaptersReadThisMonth: 0,
      activeClubs: 0,
      readers: -1,
    });
  });
});
