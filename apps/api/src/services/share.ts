/**
 * The page behind a share link (`/s/:slug`, `/s/:slug/:chapter`).
 *
 * Chat apps and social sites build a link's preview from the `og:` tags in
 * the HTML they fetch, and they do not run scripts. The web app is one static
 * `index.html` for every address, so it has nothing story-specific to show
 * them. This page does: it carries the tags, and sends a person straight on
 * to the story.
 *
 * Its own address, rather than the story's: a static host can only route by
 * path, so tags on `/story/:slug` would put this API in front of every
 * reader's page load, and make each wait for it to wake up.
 */

import { webLink } from "../lib/mailer.js";
import type { ChapterSummary, Story } from "./stories.js";

/** Longer descriptions are cut by every app that shows them. */
const MAX_DESCRIPTION = 200;

const SITE_DESCRIPTION =
  "Scribe is where stories are read chapter by chapter and written in public.";

/** What a preview shows. Text is plain here; `renderSharePage` escapes it. */
export interface SharePreview {
  title: string;
  description: string;
  imageUrl: string;
  /**
   * The share link itself, never the story's own page: Facebook fetches this
   * address and uses the tags it finds there instead.
   */
  url: string;
}

export function sharePath(slug: string, chapter?: string | number): string {
  const base = `/s/${encodeURIComponent(slug)}`;
  return chapter === undefined ? base : `${base}/${encodeURIComponent(chapter)}`;
}

/** The page a share link stands for. Always a path on the site itself. */
export function shareTarget(slug: string, chapter?: string): string {
  return chapter === undefined
    ? `/story/${encodeURIComponent(slug)}`
    : `/read/${encodeURIComponent(slug)}/${encodeURIComponent(chapter)}`;
}

export function previewOf(
  story: Pick<Story, "slug" | "title" | "description" | "coverUrl" | "author">,
  chapter?: Pick<ChapterSummary, "number" | "title">,
): SharePreview {
  const author = authorName(story.author);
  const byline = `${story.title} by ${author}`;

  return {
    title: chapter ? `${chapterLabel(chapter)} — ${byline}` : byline,
    description: summarise(story.description) || `A story by ${author}, on Scribe.`,
    // Uploads on the local backend are root-relative, and a preview needs a
    // full address.
    imageUrl: story.coverUrl
      ? new URL(story.coverUrl, webLink("/")).href
      : webLink("/icons/icon-512.png"),
    url: webLink(sharePath(story.slug, chapter?.number)),
  };
}

/**
 * The name the app shows for this author (`storyAuthorName` in the web app):
 * password accounts are never asked for a display name, so the username is
 * title-cased as a stand-in.
 */
function authorName({ displayName, username }: Story["author"]): string {
  const titled = username
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
  return displayName?.trim() || titled || username;
}

/** "Chapter 3 · The Lantern", without repeating an untitled chapter's number. */
function chapterLabel({ number, title }: Pick<ChapterSummary, "number" | "title">): string {
  const trimmed = title.trim();
  return trimmed === "" || /^chapter\s+\w+$/i.test(trimmed)
    ? `Chapter ${number}`
    : `Chapter ${number} · ${trimmed}`;
}

/** One line, cut at a word. */
function summarise(text: string | null): string {
  const line = (text ?? "").replace(/\s+/g, " ").trim();
  if (line.length <= MAX_DESCRIPTION) return line;

  const cut = line.slice(0, MAX_DESCRIPTION);
  const lastSpace = cut.lastIndexOf(" ");
  // Not "home.…", nor half a character where a long word had to be cut.
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[\s.,;:!?\uD800-\uDBFF]+$/, "")}…`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * The page. With no `preview` it names nothing, which is the one answer for a
 * draft, a story taken down and one that never existed.
 *
 * The move is a `<meta>` refresh and not an HTTP redirect, because a preview
 * bot follows a redirect and would read the app's empty page instead.
 */
export function renderSharePage(target: string, preview: SharePreview | null): string {
  const title = escapeHtml(preview?.title ?? "Scribe");
  const description = escapeHtml(preview?.description ?? SITE_DESCRIPTION);
  const href = escapeHtml(target);

  const tags = preview
    ? `
    <meta property="og:site_name" content="Scribe" />
    <meta property="og:type" content="article" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:image" content="${escapeHtml(preview.imageUrl)}" />
    <meta property="og:url" content="${escapeHtml(preview.url)}" />
    <meta name="twitter:card" content="summary" />`
    : "";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light dark" />
    <title>${title}</title>
    <meta name="description" content="${description}" />${tags}
    <meta http-equiv="refresh" content="0;url=${href}" />
  </head>
  <body>
    <p><a href="${href}">Continue to Scribe</a></p>
  </body>
</html>
`;
}
