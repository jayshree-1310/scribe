/**
 * Seasonal themes: the festival calendar, and the reader's birthday.
 *
 * For a few days around a festival Scribe offers a theme for it: its own
 * colours for the whole app, and decorations in the app's frame. This file
 * says which festivals there are and when they are offered; the colours are
 * in `styles/themes.css` (under `data-season`), and each season's decorations
 * are one lazily loaded module in `components/seasons/`.
 *
 * What shows is decided by `resolveSeason`:
 * - A festival never comes on by itself. While it is offered, it is listed in
 *   Settings beside the colours, and a reader who picks it keeps it until its
 *   last day; then their own colour comes back.
 * - The birthday theme is the one exception. For the week up to a signed-in
 *   reader's birthday it comes on by itself, unless they pick another colour
 *   (which ends it for that year).
 *
 * Seasons follow the viewer's own local date, since that is when the festival
 * happens for them. Everyone sees the same calendar.
 */
import { seasonsOff } from './seasons-off'


export const SEASON_IDS = [
  'halloween',
  'diwali',
  'christmas',
  'newyear',
  'lunarnewyear',
  'eid',
  'birthday',
] as const
export type SeasonId = (typeof SEASON_IDS)[number]

export interface Season {
  id: SeasonId
  name: string
  /** Shown when the reader taps the season's mark on the logo. */
  greeting: string
  /** The installed app's title bar while the season shows. */
  themeColor: string
}

/** A festival, offered on the same dates for everyone. */
export interface CalendarSeason extends Season {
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
  /**
   * The year that names the run in `runKey`, when the peak's year cannot:
   * Eid follows the Hijri year, and in 2033 it falls twice (2 January and
   * 23 December), so it is named `eid:1454` and `eid:1455`.
   */
  year?: number
  /**
   * Tells apart two runs of one season that share a year: Eid al-Adha falls
   * in the same Hijri year as the Eid al-Fitr before it, so it is named
   * `eid:1448-adha` beside `eid:1448`.
   */
  part?: string
}

/** Local midnight on a calendar day. `month` is 1-12. */
function day(year: number, month: number, date: number): Date {
  return new Date(year, month - 1, date)
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

/** A festival on the same date every year, offered from `before` days ahead to `after` days after. */
function fixed(month: number, date: number, before: number, after: number) {
  return (year: number): SeasonRun[] => {
    const peak = day(year, month, date)
    return [{ start: addDays(peak, -before), peak, end: addDays(peak, after) }]
  }
}

/**
 * A festival whose date moves, from a table of main days (`2027-10-29`),
 * offered from `before` days ahead to `after` days after. Each entry may name
 * its run's year (see `SeasonRun.year`).
 */
function listed(
  dates: readonly (string | readonly [string, number])[],
  before: number,
  after: number,
  part?: string,
) {
  return (year: number): SeasonRun[] =>
    dates.flatMap((entry) => {
      const [date, named] = typeof entry === 'string' ? [entry, undefined] : entry
      const [y, m, d] = date.split('-').map(Number)
      if (y !== year) return []
      const peak = day(y, m, d)
      const run: SeasonRun = { start: addDays(peak, -before), peak, end: addDays(peak, after) }
      const named_ = named ? { ...run, year: named } : run
      return [part ? { ...named_, part } : named_]
    })
}

/*
 * The festivals whose date moves, from published calendars. They can differ
 * by a day from place to place (Diwali by the panchang followed, Eid by the
 * sighting of the moon), which the few days around each one cover. The test
 * "has dates for every season next year" fails a year before a table runs
 * out, so it gets extended rather than silently stopping.
 */

/** Diwali: the day of Lakshmi Puja. */
const DIWALI = [
  '2026-11-08',
  '2027-10-29',
  '2028-10-17',
  '2029-11-05',
  '2030-10-26',
  '2031-11-14',
  '2032-11-02',
  '2033-10-22',
  '2034-11-10',
  '2035-10-30',
] as const

/** Lunar New Year: the first day of the first lunar month. */
const LUNAR_NEW_YEAR = [
  '2026-02-17',
  '2027-02-06',
  '2028-01-26',
  '2029-02-13',
  '2030-02-03',
  '2031-01-23',
  '2032-02-11',
  '2033-01-31',
  '2034-02-19',
  '2035-02-08',
] as const

/** Eid al-Fitr (1 Shawwal), expected dates, with the Hijri year of each. */
const EID_AL_FITR = [
  ['2026-03-20', 1447],
  ['2027-03-09', 1448],
  ['2028-02-27', 1449],
  ['2029-02-14', 1450],
  ['2030-02-04', 1451],
  ['2031-01-24', 1452],
  ['2032-01-14', 1453],
  ['2033-01-02', 1454],
  ['2033-12-23', 1455],
  ['2034-12-12', 1456],
  ['2035-12-01', 1457],
] as const

/** Eid al-Adha (10 Dhul Hijjah), expected dates, with the Hijri year of each. */
const EID_AL_ADHA = [
  ['2026-05-27', 1447],
  ['2027-05-17', 1448],
  ['2028-05-05', 1449],
  ['2029-04-24', 1450],
  ['2030-04-13', 1451],
  ['2031-04-02', 1452],
  ['2032-03-22', 1453],
  ['2033-03-11', 1454],
  ['2034-03-01', 1455],
  ['2035-02-18', 1456],
] as const

const eidAlFitr = listed(EID_AL_FITR, 2, 2)
const eidAlAdha = listed(EID_AL_ADHA, 2, 3, 'adha')

/** The festivals, in the order they come in a year. */
export const SEASONS: readonly CalendarSeason[] = [
  {
    id: 'lunarnewyear',
    name: 'Lunar New Year',
    greeting: 'Happy Lunar New Year from Scribe',
    themeColor: '#b01c17',
    // Three days before through the first week of the new year.
    runs: listed(LUNAR_NEW_YEAR, 3, 6),
  },
  {
    id: 'eid',
    name: 'Eid',
    greeting: 'Eid Mubarak from Scribe',
    themeColor: '#0b6b4f',
    // Eid al-Fitr: from the last days of Ramadan through the three days of Eid.
    // Eid al-Adha: from the day before Arafah through the days of sacrifice.
    runs: (year) => [...eidAlFitr(year), ...eidAlAdha(year)],
  },
  {
    id: 'halloween',
    name: 'Halloween',
    greeting: 'Happy Halloween from Scribe',
    themeColor: '#5b2a86',
    // 25 October through 1 November.
    runs: fixed(10, 31, 6, 1),
  },
  {
    id: 'diwali',
    name: 'Diwali',
    greeting: 'Happy Diwali from Scribe',
    themeColor: '#a84a00',
    // Dhanteras, a couple of days before, through Bhai Dooj.
    runs: listed(DIWALI, 4, 2),
  },
  {
    id: 'christmas',
    name: 'Christmas',
    greeting: 'Merry Christmas from Scribe',
    themeColor: '#b91c2c',
    // 20 December through Boxing Day.
    runs: fixed(12, 25, 5, 1),
  },
  {
    id: 'newyear',
    name: 'New Year',
    greeting: 'Happy New Year from Scribe',
    themeColor: '#080f20',
    // Christmas Day to 2 January. The run for `year` starts the year before.
    runs: fixed(1, 1, 7, 1),
  },
]

/** The reader's own birthday week. Its dates come from `birthdayRunOn`. */
export const BIRTHDAY_SEASON: Season = {
  id: 'birthday',
  name: 'Birthday',
  greeting: 'Your birthday is coming up',
  themeColor: '#a3125f',
}

export function findSeason(id: string | null | undefined): Season | null {
  if (id === BIRTHDAY_SEASON.id) return BIRTHDAY_SEASON
  return SEASONS.find((season) => season.id === id) ?? null
}

/** Today at local midnight. */
export function startOfDay(now: Date): Date {
  return day(now.getFullYear(), now.getMonth() + 1, now.getDate())
}

/** Every run that could touch `today`: last year's, this year's and next year's. */
function runsAround(today: Date, seasons: readonly CalendarSeason[]) {
  const year = today.getFullYear()
  return seasons.flatMap((season) =>
    [year - 1, year, year + 1].flatMap((y) => season.runs(y).map((run) => ({ season, run }))),
  )
}

/** The festivals not switched off by an administrator (`lib/seasons-off.ts`). */
function activeSeasons(): readonly CalendarSeason[] {
  const off = seasonsOff()
  return off.length === 0 ? SEASONS : SEASONS.filter((season) => !off.includes(season.id))
}

const covers = (run: SeasonRun, today: number) =>
  run.start.getTime() <= today && today <= run.end.getTime()

/**
 * Every festival offered on `now`'s local date, soonest-ending first. Runs
 * can overlap: on 25 and 26 December both Christmas and New Year are offered.
 */
export function seasonsOffered(
  now: Date,
  seasons: readonly CalendarSeason[] = activeSeasons(),
): { season: CalendarSeason; run: SeasonRun }[] {
  const today = startOfDay(now).getTime()
  return runsAround(startOfDay(now), seasons)
    .filter(({ run }) => covers(run, today))
    .sort((a, b) => a.run.end.getTime() - b.run.end.getTime())
}

/** The run of one festival offered on `now`'s local date, if it is offered. */
export function offeredRun(now: Date, id: SeasonId): SeasonRun | null {
  return seasonsOffered(now).find(({ season }) => season.id === id)?.run ?? null
}

/** The next festival to be offered after `now`'s local date. */
export function nextSeason(
  now: Date,
  seasons: readonly CalendarSeason[] = activeSeasons(),
): { season: CalendarSeason; run: SeasonRun } | null {
  const today = startOfDay(now).getTime()
  const upcoming = runsAround(startOfDay(now), seasons)
    .filter(({ run }) => run.start.getTime() > today)
    .sort((a, b) => a.run.start.getTime() - b.run.start.getTime())
  return upcoming[0] ?? null
}

/** Names one run of one season: `christmas:2026`, `birthday:2027`, `eid:1448`. */
export function runKey(season: Pick<Season, 'id'>, run: SeasonRun): string {
  return `${season.id}:${run.year ?? run.peak.getFullYear()}${run.part ? `-${run.part}` : ''}`
}

/** The next local midnight after `now`, when the season may change. */
export function nextMidnight(now: Date): Date {
  return addDays(startOfDay(now), 1)
}

/* The birthday ------------------------------------------------------------- */

/** As the account stores it: no year. `month` is 1-12. */
export interface Birthday {
  month: number
  day: number
}

/** How many days before the birthday its theme comes on. */
export const BIRTHDAY_LEAD_DAYS = 7

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

/** The birthday in `year`. 29 February is kept on 28 February in other years. */
export function birthdayIn(year: number, { month, day: date }: Birthday): Date {
  if (month === 2 && date === 29 && !isLeapYear(year)) return day(year, 2, 28)
  return day(year, month, date)
}

/**
 * The birthday week touching `now`'s local date, if any: the seven days
 * before the birthday and the day itself.
 */
export function birthdayRunOn(now: Date, birthday: Birthday): SeasonRun | null {
  const today = startOfDay(now)
  // A birthday early in January has its week start in the December before.
  for (const year of [today.getFullYear(), today.getFullYear() + 1]) {
    const peak = birthdayIn(year, birthday)
    const run = { start: addDays(peak, -BIRTHDAY_LEAD_DAYS), peak, end: peak }
    if (covers(run, today.getTime())) return run
  }
  return null
}

/** Whether `now` is the birthday itself, rather than the week before it. */
export function isPeakDay(now: Date, run: SeasonRun): boolean {
  return startOfDay(now).getTime() === run.peak.getTime()
}

/**
 * What the birthday theme says: "Your birthday is coming up" in the week
 * before, and "Happy birthday, Asha" on the day (or without a name).
 */
export function birthdayGreeting(now: Date, run: SeasonRun | null, name: string | null): string {
  if (!run || !isPeakDay(now, run)) return BIRTHDAY_SEASON.greeting
  return name ? `Happy birthday, ${name}` : 'Happy birthday'
}

/** The name a birthday greeting uses: the display name's first word, or the username. */
export function birthdayName(
  user: { displayName: string | null; username: string } | null,
): string | null {
  if (!user) return null
  return user.displayName?.trim().split(/\s+/)[0] || user.username
}

/* Reader settings ---------------------------------------------------------- */

/**
 * Keys from before seasons became the reader's choice (I-76): the "seasonal
 * themes on their dates" switch and the calendar run a reader skipped. They
 * are cleared once, so an old value does nothing.
 */
export const RETIRED_SEASON_KEYS = ['scribe:seasons', 'scribe:season-skip'] as const

/**
 * A festival the reader picked in Settings, as `runKey|day picked`
 * (`christmas:2026|2026-12-21`). It shows only while that run is offered.
 */
export const SEASON_PICK_KEY = 'scribe:season-pick'

export interface SeasonPick {
  id: SeasonId
  /** The run it was picked for (`runKey`). */
  run: string
  /** The local day it was picked (`localDateKey`). */
  since: string
}

export function parseSeasonPick(value: string | null): SeasonPick | null {
  const match = /^([a-z]+):(\d{4}(?:-[a-z]+)?)\|(\d{4}-\d{2}-\d{2})$/.exec(value ?? '')
  if (!match) return null
  const season = SEASONS.find((entry) => entry.id === match[1])
  if (!season) return null
  return { id: season.id, run: `${match[1]}:${match[2]}`, since: match[3] }
}

export function formatSeasonPick(pick: SeasonPick): string {
  return `${pick.run}|${pick.since}`
}

export function readSeasonPick(): SeasonPick | null {
  try {
    return parseSeasonPick(localStorage.getItem(SEASON_PICK_KEY))
  } catch {
    return null
  }
}

/**
 * The birthday run the reader swapped for another colour (a `runKey`), so
 * that year's birthday theme stays off. Next year's comes back.
 */
export const BIRTHDAY_SKIP_KEY = 'scribe:birthday-skip'

export function readBirthdaySkip(): string | null {
  try {
    return localStorage.getItem(BIRTHDAY_SKIP_KEY)
  } catch {
    return null
  }
}

/**
 * The season showing when the reader was last here, as `id|last day`
 * (`christmas|2026-12-26`). The script in `public/theme-init.js` reads it so the
 * page paints in the season's colours before React starts, and ignores it
 * after the last day. Only a hint: the provider decides again.
 */
export const SEASON_SHOWN_KEY = 'scribe:season-now'

/** `2026-12-26`: a local date that sorts as text. */
export function localDateKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * Preview: `?season=christmas` shows that season whatever the date,
 * `?season=none` shows none, and `?season=auto` goes back to what the reader
 * chose. It lasts for the tab, so a page can be designed and tested in July.
 * Not a reader feature.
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

/** Ends a preview, so the reader's own choices decide again. */
export function clearSeasonPreview(): void {
  try {
    sessionStorage.removeItem(SEASON_PREVIEW_KEY)
  } catch {
    // Nothing was stored.
  }
}

export interface SeasonChoices {
  preview: SeasonPreview
  /** A festival picked like any colour. */
  pick: SeasonPick | null
  /** The signed-in reader's birthday; null when unset or signed out. */
  birthday: Birthday | null
  /** A birthday run the reader swapped out for another colour (`runKey`). */
  birthdaySkip: string | null
}

export type SeasonSource = 'preview' | 'picked' | 'birthday'

export interface ShownSeason {
  season: Season
  source: SeasonSource
  /** The run it shows for; null for a preview. */
  run: SeasonRun | null
}

/**
 * What shows, and why: a preview first; then a picked festival, while its run
 * is offered; then the birthday week, unless skipped. A festival picked
 * during the birthday week wins over it; one picked before the week began
 * gives way to it.
 */
export function resolveSeason(
  now: Date,
  { preview, pick, birthday, birthdaySkip }: SeasonChoices,
): ShownSeason | null {
  if (preview === 'none') return null
  const previewed = findSeason(preview)
  if (previewed) return { season: previewed, source: 'preview', run: null }

  const pickedRun = pick ? offeredRun(now, pick.id) : null
  const picked =
    pick && pickedRun && runKey(pick, pickedRun) === pick.run ? pickedRun : null

  const birthdayRun = birthday ? birthdayRunOn(now, birthday) : null
  const birthdayOn =
    birthdayRun && runKey(BIRTHDAY_SEASON, birthdayRun) !== birthdaySkip ? birthdayRun : null

  if (pick && picked && (!birthdayOn || pick.since >= localDateKey(birthdayOn.start))) {
    return { season: findSeason(pick.id)!, source: 'picked', run: picked }
  }
  if (birthdayOn) return { season: BIRTHDAY_SEASON, source: 'birthday', run: birthdayOn }
  return null
}

/* The notice when a theme is ready ------------------------------------------ */

/**
 * The runs the reader has been told about (`runKey`s, space-separated), so
 * each theme's notice shows once per run per browser, whichever button they
 * press. A run the reader picks in Settings counts as told.
 */
export const SEASON_TOLD_KEY = 'scribe:season-told'

/** How many told runs are kept; older ones have long ended. */
const TOLD_KEPT = 16

export function parseSeasonTold(value: string | null): string[] {
  return (value ?? '').split(' ').filter((key) => /^[a-z]+:\d{4}(?:-[a-z]+)?$/.test(key))
}

export function readSeasonTold(): string[] {
  try {
    return parseSeasonTold(localStorage.getItem(SEASON_TOLD_KEY))
  } catch {
    return []
  }
}

/** `told` with `key` added at the end, keeping only the most recent few. */
export function addSeasonTold(told: readonly string[], key: string): string[] {
  return [...told.filter((entry) => entry !== key), key].slice(-TOLD_KEPT)
}

/**
 * The theme to tell the reader about now, if any: the first offered run they
 * have not been told about. A festival already showing needs no notice. The
 * birthday theme is different, since it comes on by itself: its notice is
 * the one that says so, and shows only while it is on. Nothing during a
 * `?season=` preview.
 */
export function seasonToTell(
  offered: readonly { season: Season; run: SeasonRun }[],
  shown: Pick<ShownSeason, 'season' | 'source'> | null,
  told: readonly string[],
): { season: Season; run: SeasonRun } | null {
  if (shown?.source === 'preview') return null
  for (const entry of offered) {
    if (told.includes(runKey(entry.season, entry.run))) continue
    if (entry.season.id === BIRTHDAY_SEASON.id) {
      if (shown?.source === 'birthday') return entry
      continue
    }
    if (shown?.season.id === entry.season.id) continue
    return entry
  }
  return null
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
