/**
 * Site-wide figures for the landing page.
 *
 * Mirrors `SiteStats` in `apps/api/src/services/site-stats.ts`, which says
 * exactly what each one counts. "This month" is the last 30 days.
 */

export interface SiteStats {
  /** Listed stories written on Scribe; drafts and catalogue editions excluded. */
  stories: number
  /** Chapter reads in the last 30 days, one per reader per chapter per day. */
  chaptersReadThisMonth: number
  /** Clubs with a visible post in the last 30 days. */
  activeClubs: number
  /** Accounts, less suspended ones. */
  readers: number
}
