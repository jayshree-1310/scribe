import { afterEach, describe, expect, it } from 'vitest'
import {
  SEASONS,
  SEASON_PREVIEW_KEY,
  clearSeasonPreview,
  decoratesPath,
  localDateKey,
  nextSeason,
  readSeasonPreview,
  resolveSeason,
  runKey,
  seasonOn,
  type Season,
  type SeasonChoices,
  type SeasonId,
} from './seasons'

/** A local date at noon, so no test depends on the time of day. */
const on = (year: number, month: number, date: number) => new Date(year, month - 1, date, 12)
const ymd = (date: Date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()]

describe('seasonOn', () => {
  it('shows Christmas from 1 December through Boxing Day', () => {
    expect(seasonOn(on(2026, 11, 30))).toBeNull()
    expect(seasonOn(on(2026, 12, 1))?.season.id).toBe('christmas')
    expect(seasonOn(on(2026, 12, 25))?.season.id).toBe('christmas')
    expect(seasonOn(on(2026, 12, 26))?.season.id).toBe('christmas')
    expect(seasonOn(on(2026, 12, 27))).toBeNull()
  })

  it('names the run it found', () => {
    const run = seasonOn(on(2026, 12, 7))?.run
    expect(run && ymd(run.start)).toEqual([2026, 12, 1])
    expect(run && ymd(run.peak)).toEqual([2026, 12, 25])
    expect(run && ymd(run.end)).toEqual([2026, 12, 26])
  })

  it("shows New Year from New Year's Eve to 2 January", () => {
    expect(seasonOn(on(2026, 12, 30))).toBeNull()
    expect(seasonOn(on(2026, 12, 31))?.season.id).toBe('newyear')
    expect(seasonOn(on(2027, 1, 1))?.season.id).toBe('newyear')
    expect(seasonOn(on(2027, 1, 2))?.season.id).toBe('newyear')
    expect(seasonOn(on(2027, 1, 3))).toBeNull()
  })

  it('gives the New Year run the year it welcomes', () => {
    const live = seasonOn(on(2026, 12, 31))
    expect(live && ymd(live.run.start)).toEqual([2026, 12, 31])
    expect(live && ymd(live.run.peak)).toEqual([2027, 1, 1])
    expect(live && runKey(live.season, live.run)).toBe('newyear:2027')
  })

  it('counts the whole first and last day, whatever the hour', () => {
    expect(seasonOn(new Date(2026, 11, 1, 0, 0, 1))?.season.id).toBe('christmas')
    expect(seasonOn(new Date(2026, 11, 26, 23, 59, 59))?.season.id).toBe('christmas')
  })

  describe('when two seasons overlap', () => {
    // Two made-up festivals: A peaks on the 10th, B on the 14th, and each
    // shows for five days either side.
    const festival = (id: string, peakDate: number): Season => ({
      id: id as SeasonId,
      name: id,
      greeting: id,
      themeColor: '#000000',
      runs: (year) => [
        {
          start: new Date(year, 2, peakDate - 5),
          peak: new Date(year, 2, peakDate),
          end: new Date(year, 2, peakDate + 5),
        },
      ],
    })
    const both = [festival('a', 10), festival('b', 14)]

    it('shows the one whose main day is nearer', () => {
      expect(seasonOn(on(2027, 3, 11), both)?.season.id).toBe('a')
      expect(seasonOn(on(2027, 3, 13), both)?.season.id).toBe('b')
    })

    it('shows the one still to come on a tie', () => {
      expect(seasonOn(on(2027, 3, 12), both)?.season.id).toBe('b')
    })

    it('shows the only one running at either end', () => {
      expect(seasonOn(on(2027, 3, 6), both)?.season.id).toBe('a')
      expect(seasonOn(on(2027, 3, 19), both)?.season.id).toBe('b')
    })
  })
})

describe('nextSeason', () => {
  it('finds New Year once Christmas is over', () => {
    const next = nextSeason(on(2026, 12, 27))
    expect(next?.season.id).toBe('newyear')
    expect(next && ymd(next.run.start)).toEqual([2026, 12, 31])
  })

  it("finds next year's Christmas once New Year is over", () => {
    const next = nextSeason(on(2027, 1, 3))
    expect(next?.season.id).toBe('christmas')
    expect(next && ymd(next.run.start)).toEqual([2027, 12, 1])
  })

  it('skips the season that is already on', () => {
    const next = nextSeason(on(2026, 12, 7))
    expect(next && next.run.start > on(2026, 12, 7)).toBe(true)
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
  const inSeason = on(2026, 12, 7)
  const outOfSeason = on(2026, 7, 7)
  const auto: SeasonChoices = { enabled: true, preview: null, pick: null, skip: null }
  const shown = (now: Date, choices: Partial<SeasonChoices>) => {
    const result = resolveSeason(now, { ...auto, ...choices })
    return result && `${result.season.id} (${result.source})`
  }

  it('follows the calendar', () => {
    expect(shown(inSeason, {})).toBe('christmas (calendar)')
    expect(shown(outOfSeason, {})).toBeNull()
  })

  it('shows nothing on its dates when turned off', () => {
    expect(shown(inSeason, { enabled: false })).toBeNull()
  })

  it('skips only the run the reader swapped out', () => {
    expect(shown(inSeason, { skip: 'christmas:2026' })).toBeNull()
    expect(shown(on(2026, 12, 31), { skip: 'christmas:2026' })).toBe('newyear (calendar)')
    expect(shown(on(2027, 12, 7), { skip: 'christmas:2026' })).toBe('christmas (calendar)')
  })

  it('shows a picked season all year, switch or no switch', () => {
    expect(shown(outOfSeason, { pick: 'newyear' })).toBe('newyear (picked)')
    expect(shown(outOfSeason, { pick: 'christmas', enabled: false })).toBe('christmas (picked)')
    expect(shown(inSeason, { pick: 'newyear' })).toBe('newyear (picked)')
  })

  it('lets a preview win over everything', () => {
    expect(shown(outOfSeason, { enabled: false, preview: 'christmas' })).toBe('christmas (preview)')
    expect(shown(inSeason, { preview: 'none' })).toBeNull()
    expect(shown(inSeason, { preview: 'none', pick: 'newyear' })).toBeNull()
    expect(shown(inSeason, { preview: 'newyear', pick: 'christmas' })).toBe('newyear (preview)')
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
