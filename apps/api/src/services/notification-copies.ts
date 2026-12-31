/**
 * Notifications copy a story's title and description and a chapter's title.
 * These keep the copies in step when an author rewrites or deletes them.
 *
 * Callers pass their transaction, after the change for a rewrite and before it
 * for a deletion. The fan-outs lock the rows they quote, so a copy still being
 * written is finished, and reachable, by then.
 */
import { db } from "../prisma/db.js";
import { EXCERPT_LENGTH } from "./notifications.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * After a story's title or description changed. `oldTitle` finds the reading
 * list bells, whose source is the list: they are matched by what they quote.
 *
 * Only public words are copied. A suspended author may still edit a draft, so
 * a copy of an unlisted story or unpublished chapter is removed instead. Beta
 * bells are about drafts and stay: feedback goes to the author, who wrote the
 * words, and a reader's reply shows "A story" while the story is unlisted and
 * only the chapter's number while its title is not public.
 *
 * `oldTitle` is null when only the description changed.
 */
export async function syncStoryCopies(tx: Tx, storyId: string, oldTitle: string | null): Promise<void> {
  await tx.query(
    db.raw.sql`
      UPDATE "notifications"."notification" AS bell
         SET "title" = story."title",
             "excerpt" = left(story."description", ${EXCERPT_LENGTH})
        FROM "content"."story" AS story
       WHERE story."id" = ${storyId}
         AND story."listedAt" IS NOT NULL
         AND bell."sourceType" = 'STORY'
         AND bell."sourceId" = story."id"
    `.affectedCount().build(),
  );
  await tx.query(
    db.raw.sql`
      DELETE FROM "notifications"."notification" AS bell
       USING "content"."story" AS story
       WHERE story."id" = ${storyId}
         AND story."listedAt" IS NULL
         AND bell."sourceType" = 'STORY'
         AND bell."sourceId" = story."id"
    `.affectedCount().build(),
  );
  if (oldTitle === null) return;

  // What follows is about the title.
  await tx.query(
    db.raw.sql`
      UPDATE "notifications"."notification" AS bell
         SET "title" = CASE
               WHEN bell."type" = 'BETA_REPLY' AND story."listedAt" IS NULL THEN 'A story'
               ELSE story."title"
             END
        FROM "content"."story" AS story
        JOIN "content"."chapter" AS chapter ON chapter."storyId" = story."id"
       WHERE story."id" = ${storyId}
         AND (bell."type" IN ('BETA_FEEDBACK', 'BETA_REPLY')
              OR (story."listedAt" IS NOT NULL AND chapter."publishedAt" IS NOT NULL))
         AND bell."sourceType" = 'CHAPTER'
         AND bell."sourceId" = chapter."id"
    `.affectedCount().build(),
  );
  await tx.query(
    db.raw.sql`
      DELETE FROM "notifications"."notification" AS bell
       USING "content"."story" AS story, "content"."chapter" AS chapter
       WHERE story."id" = ${storyId}
         AND chapter."storyId" = story."id"
         AND (story."listedAt" IS NULL OR chapter."publishedAt" IS NULL)
         AND bell."sourceType" = 'CHAPTER'
         AND bell."sourceId" = chapter."id"
         AND bell."type" NOT IN ('BETA_FEEDBACK', 'BETA_REPLY')
    `.affectedCount().build(),
  );
  await tx.query(
    db.raw.sql`
      UPDATE "notifications"."notification" AS bell
         SET "title" = CASE WHEN story."listedAt" IS NULL THEN 'A story' ELSE story."title" END
        FROM "content"."story" AS story
        JOIN "engagement"."comment" AS comment ON comment."storyId" = story."id"
       WHERE story."id" = ${storyId}
         AND bell."sourceType" = 'COMMENT'
         AND bell."sourceId" = comment."id"
    `.affectedCount().build(),
  );
  // Removed, not rewritten: two stories on a list can share a title, and a
  // match on it must never put one author's words under the other's.
  await removeListCopies(tx, storyId, oldTitle);
}

/** The reading list bells that quote this title for a list holding the story. */
export async function removeListCopies(tx: Tx, storyId: string, title: string): Promise<void> {
  await tx.query(
    db.raw.sql`
      DELETE FROM "notifications"."notification" AS bell
       USING "lists"."listEntry" AS entry
       WHERE entry."storyId" = ${storyId}
         AND bell."sourceType" = 'READING_LIST'
         AND bell."sourceId" = entry."listId"
         AND bell."type" IN ('LIST_ADDITION', 'STORY_ADDED_TO_LIST')
         AND bell."excerpt" = left(
               CASE WHEN bell."type" = 'LIST_ADDITION' THEN 'Added ' ELSE '' END || ${title}::text,
               ${EXCERPT_LENGTH})
    `.affectedCount().build(),
  );
}

/** After a chapter's title changed. Public words only, as above. */
export async function syncChapterCopies(tx: Tx, chapterId: string): Promise<void> {
  await tx.query(
    db.raw.sql`
      UPDATE "notifications"."notification" AS bell
         SET "excerpt" = CASE
               WHEN bell."type" = 'BETA_REPLY'
                    AND (chapter."publishedAt" IS NULL OR story."listedAt" IS NULL)
               THEN 'Chapter ' || chapter."chapterNumber"
               ELSE left('Chapter ' || chapter."chapterNumber" || ': ' || chapter."title", ${EXCERPT_LENGTH})
             END
        FROM "content"."chapter" AS chapter
        JOIN "content"."story" AS story ON story."id" = chapter."storyId"
       WHERE chapter."id" = ${chapterId}
         AND (bell."type" IN ('BETA_FEEDBACK', 'BETA_REPLY')
              OR (chapter."publishedAt" IS NOT NULL AND story."listedAt" IS NOT NULL))
         AND bell."sourceType" = 'CHAPTER'
         AND bell."sourceId" = chapter."id"
    `.affectedCount().build(),
  );
  await tx.query(
    db.raw.sql`
      DELETE FROM "notifications"."notification" AS bell
       USING "content"."chapter" AS chapter, "content"."story" AS story
       WHERE chapter."id" = ${chapterId}
         AND story."id" = chapter."storyId"
         AND (chapter."publishedAt" IS NULL OR story."listedAt" IS NULL)
         AND bell."type" NOT IN ('BETA_FEEDBACK', 'BETA_REPLY')
         AND bell."sourceType" = 'CHAPTER'
         AND bell."sourceId" = chapter."id"
    `.affectedCount().build(),
  );
}

/** Before a chapter is deleted. */
export async function removeChapterCopies(tx: Tx, chapterId: string): Promise<void> {
  await tx.query(
    db.raw.sql`
      SELECT "id" FROM "content"."chapter"
       WHERE "storyId" = (SELECT "storyId" FROM "content"."chapter" WHERE "id" = ${chapterId})
         FOR NO KEY UPDATE
    `.affectedCount().build(),
  );
  await tx.query(
    db.raw.sql`
      DELETE FROM "notifications"."notification"
       WHERE "sourceType" = 'CHAPTER' AND "sourceId" = ${chapterId}
    `.affectedCount().build(),
  );
}

/**
 * Before a story is deleted, while its chapters and list entries still say
 * which bells quote it. Comment bells are removed with the comments.
 */
export async function removeStoryCopies(tx: Tx, storyId: string): Promise<void> {
  // Chapters before the story, the order a chapter save takes them in.
  await tx.query(
    db.raw.sql`SELECT "id" FROM "content"."chapter" WHERE "storyId" = ${storyId} FOR NO KEY UPDATE`.affectedCount().build(),
  );
  await tx.query(
    db.raw.sql`SELECT "id" FROM "content"."story" WHERE "id" = ${storyId} FOR NO KEY UPDATE`.affectedCount().build(),
  );
  await tx.query(
    db.raw.sql`
      DELETE FROM "notifications"."notification"
       WHERE ("sourceType" = 'STORY' AND "sourceId" = ${storyId})
          OR ("sourceType" = 'CHAPTER'
              AND "sourceId" IN (SELECT "id" FROM "content"."chapter" WHERE "storyId" = ${storyId}))
    `.affectedCount().build(),
  );
  const story = await tx.orm.content.Story.select("title")
    .where((row) => row.id.eq(storyId))
    .first();
  if (story) await removeListCopies(tx, storyId, story.title);
}
