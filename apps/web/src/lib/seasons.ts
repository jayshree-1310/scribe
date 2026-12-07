/**
 * Seasonal themes: the festival calendar.
 *
 * For a few days around a festival Scribe changes colour and puts a few small
 * decorations in the app's frame. This file says which festivals there are and
 * when they run; the colours are in `styles/themes.css` (under
 * `data-season`), and each season's decorations are one lazily loaded module
 * in `components/seasons/`.
 *
 * Seasons follow the viewer's own local date, since that is when the festival
 * happens for them. Everyone sees the same calendar, and anyone can turn it
 * off in Settings -> Appearance.
 */

export const SEASON_IDS = ['christmas'] as const
export type SeasonId = (typeof SEASON_IDS)[number]

export interface Season {
  id: SeasonId
  name: string
  /** Shown when the reader taps the season's mark on the logo. */
  greeting: string
  /** The installed app's title bar while the season runs. */
  themeColor: string
  /**
   * Every run of the season whose main day falls in `year`. Most festivals
   * have one; a run may start in the year before (New Year's Eve).
   */
  runs: (year: number) => SeasonRun[]
}

/** One run of a season, as local dates. `end` is the last day it shows. */
export interface SeasonRun {
  start: Date
  peak: Date
  end: Date
}

/** Local midnight on a calendar day. `month` is 1-12. */
function day(year: number, month: number, date: number): Date {
  return new Date(year, month - 1, date)
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

/** A festival on the same date every year, shown from `before` days ahead to `after` days after. */
function fixed(month: number, date: number, before: number, after: number) {
  return (year: number): SeasonRun[] => {
    const peak = day(year, month, date)
    return [{ start: addDays(peak, -before), peak, end: addDays(peak, after) }]
  }
}

export const SEASONS: readonly Season[] = [
  {
    id: 'christmas',
    name: 'Christmas',
    greeting: 'Merry Christmas from Scribe',
    themeColor: '#b42318',
    // December, through Boxing Day.
    runs: fixed(12, 25, 24, 1),
  },
]

export function findSeason(id: string | null | undefined): Season | null {
  return SEASONS.find((season) => season.id === id) ?? null
}

/** Today at local midnight. */
export function startOfDay(now: Date): Date {
  return day(now.getFullYear(), now.getMonth() + 1, now.getDate())
}

/** Every run that could touch `today`: last year's, this year's and next year's. */
function runsAround(today: Date, seasons: readonly Season[]) {
  const year = today.getFullYear()
  return seasons.flatMap((season) =>
    [year - 1, year, year + 1].flatMap((y) => season.runs(y).map((run) => ({ season, run }))),
  )
}

const DAY_MS = 86_400_000

/**
 * The season showing on `now`'s local date, if any.
 *
 * Festivals whose dates move can land on top of each other (Diwali and
 * Halloween in some years). The one whose main day is nearer wins; on a tie,
 * the one still to come.
 */
export function seasonOn(
  now: Date,
  seasons: readonly Season[] = SEASONS,
): { season: Season; run: SeasonRun } | null {
  const today = startOfDay(now).getTime()
  const live = runsAround(startOfDay(now), seasons).filter(
    ({ run }) => run.start.getTime() <= today && today <= run.end.getTime(),
  )

  live.sort((a, b) => {
    const distance = (run: SeasonRun) => Math.round(Math.abs(run.peak.getTime() - today) / DAY_MS)
    const byDistance = distance(a.run) - distance(b.run)
    if (byDistance !== 0) return byDistance
    return b.run.peak.getTime() - a.run.peak.getTime()
  })

  return live[0] ?? null
}

/** The next season to start after `now`'s local date. */
export function nextSeason(
  now: Date,
  seasons: readonly Season[] = SEASONS,
): { season: Season; run: SeasonRun } | null {
  const today = startOfDay(now).getTime()
  const upcoming = runsAround(startOfDay(now), seasons)
    .filter(({ run }) => run.start.getTime() > today)
    .sort((a, b) => a.run.start.getTime() - b.run.start.getTime())
  return upcoming[0] ?? null
}

/** The next local midnight after `now`, when the season may change. */
export function nextMidnight(now: Date): Date {
  return addDays(startOfDay(now), 1)
}

/* Reader settings ---------------------------------------------------------- */

/** "on" or "off"; anything else (including nothing) means on. */
export const SEASONS_STORAGE_KEY = 'scribe:seasons'

export function readSeasonsEnabled(): boolean {
  try {
    return localStorage.getItem(SEASONS_STORAGE_KEY) !== 'off'
  } catch {
    return true
  }
}

/**
 * Preview: `?season=christmas` shows that season whatever the date (and
 * whatever the off switch says), `?season=none` shows none, and
 * `?season=auto` goes back to the calendar. It lasts for the tab, so a page
 * can be designed and tested in July. Not a reader feature.
 */
export const SEASON_PREVIEW_KEY = 'scribe:season-preview'

export type SeasonPreview = SeasonId | 'none' | null

export function readSeasonPreview(search: string): SeasonPreview {
  const requested = new URLSearchParams(search).get('season')
  try {
    if (requested === 'auto') {
      sessionStorage.removeItem(SEASON_PREVIEW_KEY)
      return null
    }
    if (requested === 'none' || findSeason(requested)) {
      sessionStorage.setItem(SEASON_PREVIEW_KEY, requested as string)
      return requested as SeasonPreview
    }
    const stored = sessionStorage.getItem(SEASON_PREVIEW_KEY)
    if (stored === 'none') return 'none'
    return findSeason(stored)?.id ?? null
  } catch {
    // Storage blocked: the preview still works for this page load.
    if (requested === 'none') return 'none'
    return findSeason(requested)?.id ?? null
  }
}

/** Ends a preview, so the calendar and the off switch decide again. */
export function clearSeasonPreview(): void {
  try {
    sessionStorage.removeItem(SEASON_PREVIEW_KEY)
  } catch {
    // Nothing was stored.
  }
}

/** What shows: the preview if there is one, otherwise the calendar unless turned off. */
export function resolveSeason(
  now: Date,
  enabled: boolean,
  preview: SeasonPreview,
): Season | null {
  if (preview === 'none') return null
  if (preview) return findSeason(preview)
  return enabled ? (seasonOn(now)?.season ?? null) : null
}

/* Where decorations may appear --------------------------------------------- */

/**
 * Decorations belong to the app's frame: Home, Discover, Library, profiles,
 * clubs. Never the author studio (the editor), moderation or admin pages, and
 * never the reader, which is outside the app shell altogether.
 */
const UNDECORATED = ['/author', '/moderation', '/admin', '/ai-lab', '/read']

export function decoratesPath(pathname: string): boolean {
  return !UNDECORATED.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

/** "26 December" in the reader's language. */
export function formatSeasonDay(date: Date): string {
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })
}
