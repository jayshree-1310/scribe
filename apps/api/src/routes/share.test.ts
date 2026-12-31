import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEV_USER_HEADER } from "../middleware/current-user.js";
import { db } from "../prisma/db.js";
import { previewOf } from "../services/share.js";
import { TestApi, databaseAvailable } from "../test/harness.js";

const api = new TestApi();
const available = await databaseAvailable();

let authorId: string;
let lanterns: { id: string; slug: string };
let draft: { id: string; slug: string };

beforeAll(async () => {
  if (!available) return;
  await api.start();

  authorId = await api.createUser("sharer", { displayName: `Ada "Quill" <b>` });
  lanterns = await api.createStory({
    title: `Lanterns & "Tides" </title><script>`,
    slug: "lanterns",
    authorId,
    description: `A keeper   counts the\nlights. ${"Every night one more goes dark. ".repeat(20)}`,
  });
  await api.createChapter({ storyId: lanterns.id, number: 1, title: "Chapter 1" });
  await api.createChapter({ storyId: lanterns.id, number: 2, title: "Harbour" });
  await api.createChapter({
    storyId: lanterns.id,
    number: 3,
    title: "SecretEnding",
    published: false,
  });
  draft = await api.createStory({ title: "UnseenDraft", authorId, listed: false });
}, 30_000);

afterAll(async () => {
  if (available) await api.stop();
});

async function open(path: string, as?: string) {
  const response = await fetch(`${api.baseUrl}${path}`, {
    redirect: "manual",
    headers: as ? { [DEV_USER_HEADER]: as } : {},
  });
  const html = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    html,
    tag: (name: string) =>
      html.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`))?.[1],
    refresh: html.match(/http-equiv="refresh" content="([^"]*)"/)?.[1],
  };
}

describe("the author's name", () => {
  const titleBy = (displayName: string | null, username = "amara_okonkwo") =>
    previewOf({
      slug: "tides",
      title: "Tides",
      description: null,
      coverUrl: null,
      author: { id: "a", username, displayName, avatarUrl: null },
    }).title;

  it("is the display name, or else the username as the app writes it", () => {
    expect(titleBy("Amara O.")).toBe("Tides by Amara O.");
    expect(titleBy(null)).toBe("Tides by Amara Okonkwo");
    expect(titleBy("  ", "j.r-hale")).toBe("Tides by J R Hale");
  });
});

describe.skipIf(!available)("GET /s/:slug", () => {
  it("previews a story and sends the reader on to it", async () => {
    const page = await open(`/s/${lanterns.slug}`);

    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(page.tag("og:title")).toBe(
      "Lanterns &amp; &quot;Tides&quot; &lt;/title&gt;&lt;script&gt; by Ada &quot;Quill&quot; &lt;b&gt;",
    );
    expect(page.tag("og:url")).toMatch(new RegExp(`^https?://.+/s/${lanterns.slug}$`));
    expect(page.refresh).toBe(`0;url=/story/${lanterns.slug}`);
    expect(page.html).not.toContain("<script");
  });

  it("puts the description on one line, cut at a word", async () => {
    const description = (await open(`/s/${lanterns.slug}`)).tag("og:description")!;

    expect(description).toMatch(/^A keeper counts the lights\. /);
    expect(description).toMatch(/\w…$/);
    expect(description.length).toBeLessThanOrEqual(201);
  });

  it("uses the cover as a full address, or the Scribe icon without one", async () => {
    expect((await open(`/s/${lanterns.slug}`)).tag("og:image")).toMatch(
      /^https?:\/\/.+\/icons\/icon-512\.png$/,
    );

    const setCover = (coverUrl: string | null) =>
      db.orm.content.Story.where((story) => story.id.eq(lanterns.id)).update({ coverUrl });
    await setCover("/uploads/covers/a.png");
    expect((await open(`/s/${lanterns.slug}`)).tag("og:image")).toMatch(
      /^https?:\/\/[^/]+\/uploads\/covers\/a\.png$/,
    );
    await setCover("https://files.example/a.png");
    expect((await open(`/s/${lanterns.slug}`)).tag("og:image")).toBe("https://files.example/a.png");
    await setCover(null);
  });

  it("names nothing for a draft, even to its author, exactly as for no story", async () => {
    expect((await api.request(`/api/stories/${draft.slug}`, { as: authorId })).status).toBe(200);
    const hidden = await open(`/s/${draft.slug}`, authorId);
    const missing = await open("/s/no-such-story");

    expect(hidden.status).toBe(404);
    expect(hidden.html).not.toContain("UnseenDraft");
    expect(hidden.tag("og:title")).toBeUndefined();
    // Still sent on: the author can open their own draft in the app.
    expect(hidden.refresh).toBe(`0;url=/story/${draft.slug}`);
    expect(hidden.html.replaceAll(draft.slug, "no-such-story")).toBe(missing.html);
  });

  it("cannot be made to send anyone off the site", async () => {
    for (const slug of ["%2F%2Fevil.example", "https:%2F%2Fevil.example", "%22%3E%3Cscript%3E"]) {
      const page = await open(`/s/${slug}`);
      expect(page.refresh).toMatch(/^0;url=\/story\/[^/<>]+$/);
      expect(page.html).not.toContain("<script");
    }
  });
});

describe.skipIf(!available)("GET /s/:slug/:chapter", () => {
  it("names the chapter, and keeps a shared passage", async () => {
    const page = await open(`/s/${lanterns.slug}/2?quote=The%20lamp&x="><script>`);

    expect(page.status).toBe(200);
    expect(page.tag("og:title")).toMatch(/^Chapter 2 · Harbour — Lanterns/);
    expect(page.tag("og:url")).toMatch(new RegExp(`/s/${lanterns.slug}/2$`));
    expect(page.refresh).toContain(`0;url=/read/${lanterns.slug}/2?quote=The%20lamp&amp;x=`);
    expect(page.html).not.toContain("<script");
  });

  it("does not repeat the number of an untitled chapter", async () => {
    expect((await open(`/s/${lanterns.slug}/1`)).tag("og:title")).toMatch(/^Chapter 1 — /);
  });

  it("names nothing for an unpublished or missing chapter", async () => {
    for (const chapter of ["3", "9", "abc"]) {
      const page = await open(`/s/${lanterns.slug}/${chapter}`);
      expect(page.status).toBe(404);
      expect(page.html).not.toContain("SecretEnding");
      expect(page.tag("og:title")).toBeUndefined();
      expect(page.refresh).toBe(`0;url=/read/${lanterns.slug}/${chapter}`);
    }
  });
});
