/**
 * Share links: `/s/:slug` and `/s/:slug/:chapter`, the only pages this API
 * serves. The web host passes `/s/*` through to here (`render.yaml`,
 * `nginx.conf`, `vite.config.ts`); without that rule the web app answers the
 * address itself and redirects, so a link works either way and only its
 * preview is lost. See `services/share.ts`.
 *
 * Always answered as an anonymous reader sees the story: whoever pasted the
 * link, the preview is read by everybody in the chat.
 */

import { Router } from "express";
import { HttpError } from "../lib/http-error.js";
import { readThrough } from "../lib/read-cache.js";
import {
  previewOf,
  renderSharePage,
  shareTarget,
  type SharePreview,
} from "../services/share.js";
import { getStory, listChapters } from "../services/stories.js";

const router = Router();

/** Null when there is nothing the public may see at that address. */
async function loadPreview(slug: string, chapter?: string): Promise<SharePreview | null> {
  if (slug.length > 200) return null;

  try {
    // The keys `routes/stories.ts` uses for the same anonymous reads.
    const story = await readThrough(`stories:one:${slug}`, () => getStory(slug, null));
    if (chapter === undefined) return previewOf(story);

    const chapters = await readThrough(`stories:chapters:${slug}`, () =>
      listChapters(slug, null),
    );
    const found = chapters.find(({ number }) => String(number) === chapter);
    return found ? previewOf(story, found) : null;
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}

router.get(["/:slug", "/:slug/:chapter"], async (req, res) => {
  const { slug, chapter } = req.params as { slug: string; chapter?: string };
  // A shared quote carries its passage in the query (`quoteCardLink`).
  const queryAt = req.originalUrl.indexOf("?");
  const target = shareTarget(slug, chapter) + (queryAt < 0 ? "" : req.originalUrl.slice(queryAt));

  let preview: SharePreview | null = null;
  let status = 200;
  try {
    preview = await loadPreview(slug, chapter);
    if (!preview) status = 404;
  } catch (error) {
    // The person still gets to the app, which has its own error page.
    req.log.error({ err: error }, "Share preview failed");
    status = 500;
  }

  res
    .status(status)
    .set({
      "Cache-Control": preview ? "public, max-age=60" : "no-store",
      "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    })
    .type("html")
    .send(renderSharePage(target, preview));
});

export default router;
