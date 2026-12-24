import { describe, expect, it } from 'vitest'
import { SEASON_SHELVES, shelfOn } from './season-shelves'
import { SEASONS } from './seasons'

describe('season shelves', () => {
  it('has a shelf for every festival', () => {
    for (const season of SEASONS) expect(SEASON_SHELVES[season.id], season.id).toBeDefined()
  })

  it('shows the shelf of the festival on that day, and none between festivals', () => {
    expect(shelfOn(new Date(2026, 9, 30))?.id).toBe('halloween')
    expect(shelfOn(new Date(2027, 5, 15))).toBeNull()
  })

  it('takes the festival ending soonest when two overlap', () => {
    // 26 December: Christmas (to the 26th) and New Year both run.
    expect(shelfOn(new Date(2026, 11, 26))?.id).toBe('christmas')
  })
})
