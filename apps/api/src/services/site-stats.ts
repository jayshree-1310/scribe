/**
 * The handful of site-wide figures the landing page shows.
 *
 * These replaced numbers that were typed into the page (91,400 stories, 1.2M
 * chapters a day, 8,600 clubs, 2.4M readers) and never changed. Every figure
 * here is counted from the tables at request time, so a young site shows
 * small, true numbers; the page leaves out any that is zero.
 *
 * "This month" means the last 30 days, ending now -- the reading every
 * "monthly active" figure uses -- not the calendar month, which would sink to
 * nothing on the first of each one.
 *
 * Nothing here depends on who is asking, so the route caches one answer for
 * everybody (`lib/read-cache.ts`).
 */

import { db } from "../prisma/db.js";

export interface SiteStats {
  /**
   * Stories a signed-out reader can find: listed (not a draft, not hidden by
   * a moderator) and written here. Catalogue editions are left out, as
   * `listStories` leaves them out -- nobody serialised them on Scribe.
   */
  stories: number;
  /**
   * Chapter reads over the last 30 UTC days, today included, at the grain
   * `engagement.ChapterRead` records them: one per reader per chapter per
   * day. Windowed by the row's `day`, as author analytics windows it, so the
   * two can never disagree about which day a read belongs to.
   */
  chaptersReadThisMonth: number;
  /**
   * Clubs, not hidden, with at least one visible thread or reply posted in
   * the last 30 days. A club nobody has said anything in for a month is not
   * active, however many members it has.
   */
  activeClubs: number;
  /** Accounts, less suspended ones. */
  readers: number;
}

/** The window "this month" covers, in days, today included. */
const MONTH_DAYS = 30;

export async function getSiteStats(): Promise<SiteStats> {
  const plan = db.raw.sql`
    SELECT (SELECT COUNT(*)
              FROM "content"."story" AS s
             WHERE s."listedAt" IS NOT NULL
               AND s."source" = 'SCRIBE')::int                    AS "stories",
           (SELECT COUNT(*)
              FROM "engagement"."chapterRead" AS r
             WHERE r."day" >= to_char((now() AT TIME ZONE 'UTC')::date
                                        - (${MONTH_DAYS}::int - 1),
                                      'YYYY-MM-DD'))::int        AS "chaptersReadThisMonth",
           (SELECT COUNT(*)
              FROM "clubs"."bookClub" AS c
             WHERE c."hiddenAt" IS NULL
               AND EXISTS (
                     SELECT 1
                       FROM "clubs"."clubDiscussion" AS d
                      WHERE d."clubId" = c."id"
                        AND d."hiddenAt" IS NULL
                        AND d."createdAt" >= now() - make_interval(days => ${MONTH_DAYS}::int)
                   ))::int                                        AS "activeClubs",
           (SELECT COUNT(*)
              FROM "auth"."user" AS u
             WHERE u."suspendedAt" IS NULL)::int                  AS "readers"
  `.returnsRow({
    stories: "pg/int4@1",
    chaptersReadThisMonth: "pg/int4@1",
    activeClubs: "pg/int4@1",
    readers: "pg/int4@1",
  }).build();

  const [row] = (await db.runtime().query(plan)) as SiteStats[];

  return row ?? { stories: 0, chaptersReadThisMonth: 0, activeClubs: 0, readers: 0 };
}
