import { Temporal } from "temporal-polyfill";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestApi, databaseAvailable } from "../test/harness.js";
import { db } from "../prisma/db.js";

const api = new TestApi();
const available = await databaseAvailable();

let authorId: string;
let intruderId: string;

/** Long enough that removing it counts as cutting a passage. */
const PASSAGE = "The harbour lamps went out one by one. ".repeat(10);

async function newChapter(content: string, as = authorId): Promise<string> {
  const story = await api.request("/api/author/stories", {
    method: "POST",
    as,
    body: { title: `History ${api.runId}` },
  });
  expect(story.status).toBe(201);

  const chapter = await api.request(
    `/api/author/stories/${story.body.story.id}/chapters`,
    { method: "POST", as, body: { title: "One", content } },
  );
  expect(chapter.status).toBe(201);
  return chapter.body.chapter.id;
}

async function edit(chapterId: string, body: Record<string, unknown>) {
  const response = await api.request(`/api/author/chapters/${chapterId}`, {
    method: "PATCH",
    as: authorId,
    body,
  });
  expect(response.status).toBe(200);
}

async function versions(chapterId: string): Promise<any[]> {
  const { status, body } = await api.request(
    `/api/author/chapters/${chapterId}/revisions`,
    { as: authorId },
  );
  expect(status).toBe(200);
  return body.revisions;
}

function read(chapterId: string, revisionId: string, as = authorId) {
  return api.request(
    `/api/author/chapters/${chapterId}/revisions/${revisionId}`,
    { as },
  );
}

function restore(chapterId: string, revisionId: string, as = authorId) {
  return api.request(
    `/api/author/chapters/${chapterId}/revisions/${revisionId}/restore`,
    { method: "POST", as },
  );
}

const countRows = async (chapterId: string) =>
  (
    await db.orm.content.ChapterRevision.select("id")
      .where((row) => row.chapterId.eq(chapterId))
      .all()
  ).length;

beforeAll(async () => {
  if (!available) return;
  await api.start();
  authorId = await api.createUser("historian");
  intruderId = await api.createUser("snooper");
}, 30_000);

afterAll(async () => {
  if (!available) return;
  await api.stop();
}, 30_000);

describe.skipIf(!available)("chapter version history", () => {
  it("keeps the text the first save of a session replaces, and not every save", async () => {
    const chapter = await newChapter("First words.");
    expect(await versions(chapter)).toEqual([]);

    await edit(chapter, { content: "First words, better." });
    await edit(chapter, { content: "First words, better still." });

    const kept = await versions(chapter);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ title: "One", wordCount: 2 });
    expect(kept[0]).not.toHaveProperty("content");

    const { body } = await read(chapter, kept[0].id);
    expect(body.revision.content).toBe("First words.");
  });

  it("keeps another once the last one is ten minutes old", async () => {
    const chapter = await newChapter("Morning.");
    await edit(chapter, { content: "Noon." });

    await db.orm.content.ChapterRevision.where((row) =>
      row.chapterId.eq(chapter),
    ).update({ replacedAt: Temporal.Now.instant().subtract({ minutes: 11 }) });
    await edit(chapter, { content: "Evening." });

    const kept = await versions(chapter);
    expect(kept).toHaveLength(2);
    // Newest first.
    expect((await read(chapter, kept[0].id)).body.revision.content).toBe("Noon.");
  });

  it("keeps the text whenever a save cuts a passage", async () => {
    const chapter = await newChapter("Start.");
    await edit(chapter, { content: `Start. ${PASSAGE}End.` });
    await edit(chapter, { content: "Start. End." });

    const kept = await versions(chapter);
    expect(kept).toHaveLength(2);
    expect((await read(chapter, kept[0].id)).body.revision.content).toContain(
      "harbour lamps",
    );
  });

  it("keeps nothing for a save that changes nothing, or for a blank chapter", async () => {
    const same = await newChapter("Unchanged.");
    await edit(same, { title: "One", content: "Unchanged." });
    expect(await versions(same)).toEqual([]);

    const blank = await newChapter("");
    await edit(blank, { content: "Now there are words." });
    expect(await versions(blank)).toEqual([]);
  });

  it("keeps the newest fifty", async () => {
    const chapter = await newChapter("Latest.");
    const start = Temporal.Now.instant().subtract({ hours: 48 });
    for (let index = 0; index < 50; index += 1) {
      await db.orm.content.ChapterRevision.create({
        chapterId: chapter,
        title: `Version ${index}`,
        content: "Old.",
        wordCount: 1,
        replacedAt: start.add({ minutes: index }),
      });
    }

    await edit(chapter, { content: "Later than latest." });

    const kept = await versions(chapter);
    expect(kept).toHaveLength(50);
    expect(kept[0].title).toBe("One");
    expect(kept.at(-1).title).toBe("Version 1");
  });

  it("restores a version, and keeps the text it replaced", async () => {
    const chapter = await newChapter("The original.");
    await edit(chapter, { title: "Renamed", content: "The rewrite." });
    const [original] = await versions(chapter);

    const { status, body } = await restore(chapter, original.id);
    expect(status).toBe(200);
    expect(body.chapter).toMatchObject({
      title: "One",
      content: "The original.",
      wordCount: 2,
    });

    // Kept although the last version is seconds old: a restore can be undone.
    const kept = await versions(chapter);
    expect(kept).toHaveLength(2);
    expect((await read(chapter, kept[0].id)).body.revision).toMatchObject({
      title: "Renamed",
      content: "The rewrite.",
    });
  });

  it("loses no text when several saves land at once", async () => {
    const texts = Array.from({ length: 8 }, (_, index) =>
      `Draft ${index}. `.repeat(40).trim(),
    );
    const chapter = await newChapter(texts[0]!);
    await Promise.all(texts.slice(1).map((content) => edit(chapter, { content })));

    const { body } = await api.request(`/api/author/chapters/${chapter}/revisions`, {
      as: authorId,
    });
    const kept = await Promise.all(
      body.revisions.map(async (version: { id: string }) =>
        (await read(chapter, version.id)).body.revision.content,
      ),
    );
    const now = await db.orm.content.Chapter.select("content")
      .where((row) => row.id.eq(chapter))
      .first();

    // Each text exactly once: in the chapter, or in its history.
    expect([...kept, now!.content].sort()).toEqual([...texts].sort());
  });

  it("does not deadlock with a like on the same chapter", async () => {
    const chapter = await newChapter("Liked while it is being edited.");

    let saving: Promise<void> | undefined;
    await db.transaction(async (tx) => {
      // The order a like takes its locks in: the story, then the chapter it
      // points at. The save, started in between, holds the chapter and waits
      // for the story.
      await tx.query(
        db.raw.sql`
          UPDATE "content"."story" SET "likeCount" = "likeCount" + 1
           WHERE "id" = (SELECT "storyId" FROM "content"."chapter" WHERE "id" = ${chapter})
        `.affectedCount().build(),
      );
      saving = edit(chapter, { content: "Edited while it is being liked." });
      saving.catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 300));

      await tx.query(
        db.raw.sql`
          INSERT INTO "engagement"."chapterLike" ("userId", "chapterId", "createdAt")
          VALUES (${intruderId}, ${chapter}, now())
        `.affectedCount().build(),
      );
    });

    await saving;
  });

  it("restores without the tags of attachments removed since", async () => {
    const chapter = await newChapter("Before.");
    const added = await api.request(`/api/author/chapters/${chapter}/multimedia`, {
      method: "POST",
      as: authorId,
      body: { type: "LINK", url: "https://example.com/map", caption: "Map" },
    });
    expect(added.status).toBe(201);
    const kept = `[media:${added.body.multimedia.id}]`;
    const gone = `[media:${crypto.randomUUID()}]`;

    const version = await db.orm.content.ChapterRevision.select("id").create({
      chapterId: chapter,
      title: "One",
      content: `Start.\n\n${gone}\n\nMiddle.\n\n${kept}\n\nEnd.\n\n${gone}`,
      wordCount: 5,
      replacedAt: Temporal.Now.instant(),
    });

    const expected = `Start.\n\nMiddle.\n\n${kept}\n\nEnd.`;

    // What the author is shown before restoring is what they then get.
    expect((await read(chapter, version.id)).body.revision.content).toBe(expected);
    const { status, body } = await restore(chapter, version.id);
    expect(status).toBe(200);
    expect(body.chapter.content).toBe(expected);
  });

  it("404s anybody but the author, and a version of a different chapter", async () => {
    const chapter = await newChapter("Private.");
    await edit(chapter, { content: "Still private." });
    const [version] = await versions(chapter);

    const list = await api.request(`/api/author/chapters/${chapter}/revisions`, {
      as: intruderId,
    });
    expect(list.status).toBe(404);
    expect((await read(chapter, version.id, intruderId)).status).toBe(404);
    expect((await restore(chapter, version.id, intruderId)).status).toBe(404);

    const other = await newChapter("Elsewhere.");
    expect((await read(other, version.id)).status).toBe(404);
    expect((await restore(other, version.id)).status).toBe(404);

    // The intruder's own chapter is no way in either.
    const theirs = await newChapter("Theirs.", intruderId);
    expect((await read(theirs, version.id, intruderId)).status).toBe(404);
    expect((await restore(theirs, version.id, intruderId)).status).toBe(404);

    const anonymous = await api.request(`/api/author/chapters/${chapter}/revisions`);
    expect(anonymous.status).toBe(401);
  });

  it("does not let a suspended author restore over public text", async () => {
    const suspended = await api.createUser("silenced");
    const story = await api.createStory({
      title: `Public ${api.runId}`,
      authorId: suspended,
    });
    const chapter = await api.createChapter({ storyId: story.id, number: 1 });
    const version = await db.orm.content.ChapterRevision.select("id").create({
      chapterId: chapter,
      title: "Before",
      content: "Before.",
      wordCount: 1,
      replacedAt: Temporal.Now.instant(),
    });

    await api.setSuspended(suspended);
    expect((await restore(chapter, version.id, suspended)).status).toBe(403);
  });

  it("goes with its chapter", async () => {
    const chapter = await newChapter("Doomed.");
    await edit(chapter, { content: "Doomed again." });
    expect(await countRows(chapter)).toBe(1);

    const { status } = await api.request(`/api/author/chapters/${chapter}`, {
      method: "DELETE",
      as: authorId,
    });
    expect(status).toBe(200);
    expect(await countRows(chapter)).toBe(0);
  });
});
