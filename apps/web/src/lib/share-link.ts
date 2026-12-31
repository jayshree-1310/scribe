/**
 * The address to hand out for a story or one of its chapters.
 *
 * Not the page's own address: chat apps build a preview from the HTML they
 * fetch, and every page here is the same empty `index.html` to them. The API
 * answers `/s/...` with the story's title, cover and description, and sends
 * people on to the page (`apps/api/src/services/share.ts`). Where the host
 * does not pass `/s/` to the API, `ShareRedirect` does the sending.
 */
export function shareLink(origin: string, slug: string, chapterNumber?: number): string {
  const story = `${origin}/s/${encodeURIComponent(slug)}`
  return chapterNumber === undefined ? story : `${story}/${chapterNumber}`
}
