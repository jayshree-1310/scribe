import { afterEach, describe, expect, it } from 'vitest'
import {
  BIRTHDAY_SEASON,
  SEASONS,
  SEASON_PREVIEW_KEY,
  addSeasonTold,
  birthdayGreeting,
  birthdayIn,
  birthdayName,
  birthdayRunOn,
  clearSeasonPreview,
  decoratesPath,
  formatSeasonPick,
  localDateKey,
  nextSeason,
  offeredRun,
  parseSeasonPick,
  parseSeasonTold,
  readSeasonPreview,
  resolveSeason,
  runKey,
  seasonToTell,
  seasonsOffered,
  type CalendarSeason,
  type SeasonChoices,
  type SeasonId,
  type SeasonPick,
} from './seasons'

/** A local date at noon, so no test depends on the time of day. */
const on = (year: number, month: number, date: number) => new Date(year, month - 1, date, 12)
const ymd = (date: Date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
const offered = (now: Date) => seasonsOffered(now).map(({ season }) => season.id)

describe('seasonsOffered', () => {
  it('offers Christmas from 20 December through Boxing Day', () => {
    expect(offered(on(2026, 12, 19))).toEqual([])
    expect(offered(on(2026, 12, 20))).toEqual(['christmas'])
    expect(offered(on(2026, 12, 24))).toEqual(['christmas'])
    expect(offered(on(2026, 12, 27))).not.toContain('christmas')
  })

  it('offers New Year from Christmas Day to 2 January', () => {
    expect(offered(on(2026, 12, 24))).not.toContain('newyear')
    expect(offered(on(2026, 12, 25))).toContain('newyear')
    expect(offered(on(2027, 1, 2))).toEqual(['newyear'])
    expect(offered(on(2027, 1, 3))).toEqual([])
  })

  it('offers both on 25 and 26 December, the one ending sooner first', () => {
    expect(offered(on(2026, 12, 25))).toEqual(['christmas', 'newyear'])
    expect(offered(on(2026, 12, 26))).toEqual(['christmas', 'newyear'])
  })

  it('offers nothing for most of the year, and nothing in early December', () => {
    expect(offered(on(2026, 7, 7))).toEqual([])
    expect(offered(on(2026, 12, 7))).toEqual([])
  })

  it('names the run it found', () => {
    const run = offeredRun(on(2026, 12, 21), 'christmas')
    expect(run && ymd(run.start)).toEqual([2026, 12, 20])
    expect(run && ymd(run.peak)).toEqual([2026, 12, 25])
    expect(run && ymd(run.end)).toEqual([2026, 12, 26])
  })

  it('gives the New Year run the year it welcomes', () => {
    const run = offeredRun(on(2026, 12, 31), 'newyear')
    expect(run && ymd(run.start)).toEqual([2026, 12, 25])
    expect(run && ymd(run.peak)).toEqual([2027, 1, 1])
    expect(run && runKey({ id: 'newyear' }, run)).toBe('newyear:2027')
  })

  it('counts the whole first and last day, whatever the hour', () => {
    expect(offered(new Date(2026, 11, 20, 0, 0, 1))).toContain('christmas')
    expect(offered(new Date(2026, 11, 26, 23, 59, 59))).toContain('christmas')
  })

  it('takes made-up festivals too', () => {
    const festival: CalendarSeason = {
      id: 'a' as SeasonId,
      name: 'a',
      greeting: 'a',
      themeColor: '#000000',
      runs: (year) => [
        { start: new Date(year, 2, 5), peak: new Date(year, 2, 10), end: new Date(year, 2, 15) },
      ],
    }
    expect(seasonsOffered(on(2027, 3, 4), [festival])).toEqual([])
    expect(seasonsOffered(on(2027, 3, 15), [festival]).map(({ season }) => season.id)).toEqual(['a'])
  })
})

describe('nextSeason', () => {
  it('finds Christmas from early December', () => {
    const next = nextSeason(on(2026, 12, 9))
    expect(next?.season.id).toBe('christmas')
    expect(next && ymd(next.run.start)).toEqual([2026, 12, 20])
  })

  it('finds Lunar New Year once New Year is over', () => {
    const next = nextSeason(on(2027, 1, 3))
    expect(next?.season.id).toBe('lunarnewyear')
    expect(next && ymd(next.run.start)).toEqual([2027, 2, 3])
  })

  it("finds next year's Christmas once Diwali is over", () => {
    const next = nextSeason(on(2027, 11, 2))
    expect(next?.season.id).toBe('christmas')
    expect(next && ymd(next.run.start)).toEqual([2027, 12, 20])
  })
})

describe('the other festivals', () => {
  it('offers Halloween from 25 October through 1 November', () => {
    expect(offered(on(2026, 10, 24))).toEqual([])
    expect(offered(on(2026, 10, 25))).toEqual(['halloween'])
    expect(offered(on(2026, 11, 1))).toEqual(['halloween'])
    expect(offered(on(2026, 11, 2))).not.toContain('halloween')
  })

  it('offers Diwali from four days before Lakshmi Puja through Bhai Dooj', () => {
    // 2026: 8 November.
    expect(offered(on(2026, 11, 3))).toEqual([])
    expect(offered(on(2026, 11, 4))).toEqual(['diwali'])
    expect(offered(on(2026, 11, 10))).toEqual(['diwali'])
    expect(offered(on(2026, 11, 11))).toEqual([])
  })

  it('offers Halloween and Diwali together when they meet', () => {
    // 2027: Diwali on 29 October, offered 25 to 31 October.
    expect(offered(on(2027, 10, 26))).toEqual(['diwali', 'halloween'])
    expect(offered(on(2027, 11, 1))).toEqual(['halloween'])
  })

  it('offers Lunar New Year from three days before through the first week', () => {
    // 2027: 6 February.
    expect(offered(on(2027, 2, 2))).toEqual([])
    expect(offered(on(2027, 2, 3))).toEqual(['lunarnewyear'])
    expect(offered(on(2027, 2, 12))).toEqual(['lunarnewyear'])
    expect(offered(on(2027, 2, 13))).toEqual([])
  })

  it('offers Eid around Eid al-Fitr, named by its Hijri year', () => {
    // 2027: 9 March, 1 Shawwal 1448.
    expect(offered(on(2027, 3, 6))).toEqual([])
    expect(offered(on(2027, 3, 7))).toEqual(['eid'])
    expect(offered(on(2027, 3, 11))).toEqual(['eid'])
    expect(offered(on(2027, 3, 12))).toEqual([])
    const run = offeredRun(on(2027, 3, 9), 'eid')
    expect(run && runKey({ id: 'eid' }, run)).toBe('eid:1448')
  })

  it('gives each of the two Eid al-Fitrs in 2033 its own name', () => {
    const eid = SEASONS.find((season) => season.id === 'eid')!
    const fitr = eid.runs(2033).filter((run) => !run.part)
    expect(fitr.map((run) => runKey(eid, run))).toEqual(['eid:1454', 'eid:1455'])
  })

  it('offers Eid again around Eid al-Adha, named apart from the Fitr of its Hijri year', () => {
    // 2027: 17 May, 10 Dhul Hijjah 1448 — the same Hijri year as the March Eid.
    expect(offered(on(2027, 5, 14))).toEqual([])
    expect(offered(on(2027, 5, 15))).toEqual(['eid'])
    expect(offered(on(2027, 5, 20))).toEqual(['eid'])
    expect(offered(on(2027, 5, 21))).toEqual([])
    const run = offeredRun(on(2027, 5, 17), 'eid')
    expect(run && runKey({ id: 'eid' }, run)).toBe('eid:1448-adha')
  })

  it('reads a pick or a told list that names an Adha run', () => {
    expect(parseSeasonPick('eid:1448-adha|2027-05-16')).toEqual({
      id: 'eid',
      run: 'eid:1448-adha',
      since: '2027-05-16',
    })
    expect(parseSeasonTold('eid:1448 eid:1448-adha')).toEqual(['eid:1448', 'eid:1448-adha'])
  })

  it('keeps every Diwali and Lunar New Year inside its usual weeks', () => {
    for (const year of [2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033, 2034, 2035]) {
      for (const id of ['diwali', 'lunarnewyear']) {
        const season = SEASONS.find((entry) => entry.id === id)!
        const [run] = season.runs(year)
        const [month, date] = [run.peak.getMonth() + 1, run.peak.getDate()]
        const doy = month * 100 + date
        if (id === 'diwali') expect(doy >= 1015 && doy <= 1115, `${id} ${year}`).toBe(true)
        else expect(doy >= 121 && doy <= 220, `${id} ${year}`).toBe(true)
      }
    }
  })
})

describe('the calendar', () => {
  // Festivals whose date moves (Diwali, Lunar New Year, Eid) come from a table
  // of dates. This fails a year before a table runs out, as a reminder.
  it('has dates for every season next year', () => {
    const nextYear = new Date().getFullYear() + 1
    for (const season of SEASONS) {
      expect(season.runs(nextYear), season.id).not.toHaveLength(0)
    }
  })

  it('names every run of a season differently', () => {
    for (const season of SEASONS) {
      const keys = [2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033, 2034, 2035].flatMap((year) =>
        season.runs(year).map((run) => runKey(season, run)),
      )
      expect(new Set(keys).size, season.id).toBe(keys.length)
    }
  })

  it('has every run start on or before its main day, and end on or after it', () => {
    for (const season of SEASONS) {
      for (const year of [2026, 2027, 2028, 2029, 2030]) {
        for (const run of season.runs(year)) {
          expect(run.start <= run.peak && run.peak <= run.end, `${season.id} ${year}`).toBe(true)
        }
      }
    }
  })
})

describe('the birthday week', () => {
  const march10 = { month: 3, day: 10 }

  it('runs from seven days before the birthday through the day itself', () => {
    expect(birthdayRunOn(on(2027, 3, 2), march10)).toBeNull()
    const run = birthdayRunOn(on(2027, 3, 3), march10)
    expect(run && ymd(run.start)).toEqual([2027, 3, 3])
    expect(run && ymd(run.end)).toEqual([2027, 3, 10])
    expect(birthdayRunOn(on(2027, 3, 10), march10)).not.toBeNull()
    expect(birthdayRunOn(on(2027, 3, 11), march10)).toBeNull()
  })

  it('starts in December for a birthday early in January', () => {
    const run = birthdayRunOn(on(2026, 12, 30), { month: 1, day: 3 })
    expect(run && ymd(run.start)).toEqual([2026, 12, 27])
    expect(run && ymd(run.peak)).toEqual([2027, 1, 3])
    expect(run && runKey({ id: 'birthday' }, run)).toBe('birthday:2027')
  })

  it('keeps 29 February on 28 February in other years', () => {
    const leap = { month: 2, day: 29 }
    expect(ymd(birthdayIn(2028, leap))).toEqual([2028, 2, 29])
    expect(ymd(birthdayIn(2027, leap))).toEqual([2027, 2, 28])
    expect(birthdayRunOn(on(2027, 3, 1), leap)).toBeNull()
    expect(birthdayRunOn(on(2027, 2, 28), leap)).not.toBeNull()
    expect(ymd(birthdayIn(2100, leap))).toEqual([2100, 2, 28])
  })

  it('says it is coming up, then happy birthday on the day', () => {
    const run = birthdayRunOn(on(2027, 3, 5), march10)
    expect(birthdayGreeting(on(2027, 3, 5), run, 'Asha')).toBe('Your birthday is coming up')
    expect(birthdayGreeting(on(2027, 3, 10), run, 'Asha')).toBe('Happy birthday, Asha')
    expect(birthdayGreeting(on(2027, 3, 10), run, null)).toBe('Happy birthday')
    expect(birthdayGreeting(on(2027, 3, 10), null, 'Asha')).toBe('Your birthday is coming up')
  })

  it('greets by the first word of the display name, or the username', () => {
    expect(birthdayName({ displayName: 'Asha Rao', username: 'asha' })).toBe('Asha')
    expect(birthdayName({ displayName: null, username: 'asha' })).toBe('asha')
    expect(birthdayName({ displayName: '  ', username: 'asha' })).toBe('asha')
    expect(birthdayName(null)).toBeNull()
  })
})

describe('a picked season, as stored', () => {
  it('reads back what it wrote', () => {
    const pick: SeasonPick = { id: 'christmas', run: 'christmas:2026', since: '2026-12-21' }
    expect(formatSeasonPick(pick)).toBe('christmas:2026|2026-12-21')
    expect(parseSeasonPick(formatSeasonPick(pick))).toEqual(pick)
  })

  it('reads a season named by another calendar year', () => {
    expect(parseSeasonPick('eid:1448|2027-03-08')).toEqual({ id: 'eid', run: 'eid:1448', since: '2027-03-08' })
  })

  it('ignores the old format, a birthday and anything else', () => {
    expect(parseSeasonPick('christmas')).toBeNull()
    expect(parseSeasonPick('birthday:2027|2027-03-04')).toBeNull()
    expect(parseSeasonPick('midsummer:2026|2026-06-20')).toBeNull()
    expect(parseSeasonPick(null)).toBeNull()
  })
})

describe('preview', () => {
  afterEach(() => sessionStorage.clear())

  it('shows a season from a link, and keeps it for the tab', () => {
    expect(readSeasonPreview('?season=christmas')).toBe('christmas')
    expect(sessionStorage.getItem(SEASON_PREVIEW_KEY)).toBe('christmas')
    expect(readSeasonPreview('')).toBe('christmas')
  })

  it('can show no season at all', () => {
    expect(readSeasonPreview('?season=none')).toBe('none')
    expect(readSeasonPreview('')).toBe('none')
  })

  it('goes back to the calendar on auto', () => {
    readSeasonPreview('?season=christmas')
    expect(readSeasonPreview('?season=auto')).toBeNull()
    expect(readSeasonPreview('')).toBeNull()
  })

  it('ignores a season it does not know', () => {
    expect(readSeasonPreview('?season=midsummer')).toBeNull()
    readSeasonPreview('?season=christmas')
    expect(readSeasonPreview('?season=midsummer')).toBe('christmas')
  })

  it('ends when cleared', () => {
    readSeasonPreview('?season=christmas')
    clearSeasonPreview()
    expect(readSeasonPreview('')).toBeNull()
  })
})

describe('resolveSeason', () => {
  const none: SeasonChoices = { preview: null, pick: null, birthday: null, birthdaySkip: null }
  const shown = (now: Date, choices: Partial<SeasonChoices>) => {
    const result = resolveSeason(now, { ...none, ...choices })
    return result && `${result.season.id} (${result.source})`
  }
  const pick = (id: SeasonId, run: string, since: string): SeasonPick => ({ id, run, since })
  const christmas = pick('christmas', 'christmas:2026', '2026-12-21')

  it('shows nothing by itself, even on a festival', () => {
    expect(shown(on(2026, 12, 25), {})).toBeNull()
    expect(shown(on(2026, 7, 7), {})).toBeNull()
  })

  it('shows a picked festival until its last day, then nothing', () => {
    expect(shown(on(2026, 12, 21), { pick: christmas })).toBe('christmas (picked)')
    expect(shown(on(2026, 12, 26), { pick: christmas })).toBe('christmas (picked)')
    expect(shown(on(2026, 12, 27), { pick: christmas })).toBeNull()
    expect(resolveSeason(on(2026, 12, 21), { ...none, pick: christmas })?.run?.end).toEqual(
      new Date(2026, 11, 26),
    )
  })

  it("does not carry a pick into next year's run", () => {
    expect(shown(on(2027, 12, 21), { pick: christmas })).toBeNull()
  })

  it('shows the birthday week by itself', () => {
    const birthday = { month: 3, day: 10 }
    expect(shown(on(2027, 3, 3), { birthday })).toBe('birthday (birthday)')
    expect(shown(on(2027, 3, 11), { birthday })).toBeNull()
  })

  it("skips only the year's birthday the reader swapped out", () => {
    const birthday = { month: 3, day: 10 }
    expect(shown(on(2027, 3, 5), { birthday, birthdaySkip: 'birthday:2027' })).toBeNull()
    expect(shown(on(2028, 3, 5), { birthday, birthdaySkip: 'birthday:2027' })).toBe(
      'birthday (birthday)',
    )
  })

  it('lets a festival picked during the birthday week win, and one picked before give way', () => {
    // Birthday 26 December: its week starts on the 19th.
    const birthday = { month: 12, day: 26 }
    const before = pick('christmas', 'christmas:2026', '2026-12-18')
    const during = pick('christmas', 'christmas:2026', '2026-12-21')
    expect(shown(on(2026, 12, 22), { birthday, pick: before })).toBe('birthday (birthday)')
    expect(shown(on(2026, 12, 22), { birthday, pick: during })).toBe('christmas (picked)')
  })

  it('shows a picked festival when the birthday is skipped', () => {
    const birthday = { month: 12, day: 26 }
    const before = pick('christmas', 'christmas:2026', '2026-12-18')
    expect(
      shown(on(2026, 12, 22), { birthday, pick: before, birthdaySkip: 'birthday:2026' }),
    ).toBe('christmas (picked)')
  })

  it('lets a preview win over everything', () => {
    expect(shown(on(2026, 7, 7), { preview: 'christmas' })).toBe('christmas (preview)')
    expect(shown(on(2026, 7, 7), { preview: 'birthday' })).toBe('birthday (preview)')
    expect(shown(on(2026, 12, 21), { preview: 'none', pick: christmas })).toBeNull()
    expect(shown(on(2026, 12, 21), { preview: 'newyear', pick: christmas })).toBe(
      'newyear (preview)',
    )
  })
})

describe('the notice when a theme is ready', () => {
  const christmasRun = offeredRun(on(2026, 12, 21), 'christmas')!
  const christmas = { season: SEASONS.find((season) => season.id === 'christmas')!, run: christmasRun }
  const newYear = {
    season: SEASONS.find((season) => season.id === 'newyear')!,
    run: offeredRun(on(2026, 12, 25), 'newyear')!,
  }
  const birthdayRun = birthdayRunOn(on(2027, 3, 5), { month: 3, day: 10 })!
  const birthday = { season: BIRTHDAY_SEASON, run: birthdayRun }
  const tell = (...args: Parameters<typeof seasonToTell>) => seasonToTell(...args)?.season.id ?? null

  it('tells of a festival on offer, once per run', () => {
    expect(tell([christmas], null, [])).toBe('christmas')
    expect(tell([christmas], null, ['christmas:2026'])).toBeNull()
    expect(tell([christmas], null, ['christmas:2025'])).toBe('christmas')
  })

  it('says nothing of a festival already on', () => {
    expect(tell([christmas], { season: christmas.season, source: 'picked' }, [])).toBeNull()
  })

  it('tells of the next festival once the first is answered', () => {
    expect(tell([christmas, newYear], null, [])).toBe('christmas')
    expect(tell([christmas, newYear], null, ['christmas:2026'])).toBe('newyear')
    expect(tell([christmas, newYear], { season: christmas.season, source: 'picked' }, [])).toBe(
      'newyear',
    )
  })

  it('tells of the birthday theme only while it is on', () => {
    expect(tell([birthday], { season: BIRTHDAY_SEASON, source: 'birthday' }, [])).toBe('birthday')
    expect(tell([birthday], null, [])).toBeNull()
    expect(tell([birthday], { season: BIRTHDAY_SEASON, source: 'birthday' }, ['birthday:2027'])).toBeNull()
  })

  it('says nothing during a preview', () => {
    expect(tell([christmas], { season: newYear.season, source: 'preview' }, [])).toBeNull()
  })

  it('keeps what it has told, newest last, and only so many', () => {
    expect(parseSeasonTold('christmas:2026 eid:1448 junk')).toEqual(['christmas:2026', 'eid:1448'])
    expect(parseSeasonTold(null)).toEqual([])
    expect(addSeasonTold(['a:2026', 'b:2026'], 'a:2026')).toEqual(['b:2026', 'a:2026'])
    const many = Array.from({ length: 20 }, (_, index) => `x:${2000 + index}`)
    const kept = many.reduce<string[]>((told, key) => addSeasonTold(told, key), [])
    expect(kept).toHaveLength(16)
    expect(kept.at(-1)).toBe('x:2019')
  })
})

describe('localDateKey', () => {
  it('writes a local date that sorts as text', () => {
    expect(localDateKey(on(2026, 12, 7))).toBe('2026-12-07')
    expect(localDateKey(on(2027, 1, 2)) > localDateKey(on(2026, 12, 31))).toBe(true)
  })
})

describe('decoratesPath', () => {
  it('decorates the app frame', () => {
    for (const path of ['/', '/home', '/discover', '/library', '/settings', '/u/someone']) {
      expect(decoratesPath(path), path).toBe(true)
    }
  })

  it('never decorates the reader, the editor, moderation or admin', () => {
    for (const path of ['/read/abc/1', '/author', '/author/stories/1', '/moderation', '/admin/users', '/ai-lab']) {
      expect(decoratesPath(path), path).toBe(false)
    }
  })

  it('matches whole path segments only', () => {
    expect(decoratesPath('/authors')).toBe(true)
    expect(decoratesPath('/reading-lists')).toBe(true)
  })
})
