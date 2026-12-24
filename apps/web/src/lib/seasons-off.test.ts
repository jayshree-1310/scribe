import { afterEach, describe, expect, it } from 'vitest'
import { nextSeason, offeredRun, seasonsOffered } from './seasons'
import { setSeasonsOff } from './seasons-off'

afterEach(() => setSeasonsOff([]))

describe('seasons switched off', () => {
  const halloween = new Date(2026, 9, 30)

  it('leaves a switched-off festival out of what is offered', () => {
    expect(seasonsOffered(halloween).map(({ season }) => season.id)).toEqual(['halloween'])
    setSeasonsOff(['halloween'])
    expect(seasonsOffered(halloween)).toEqual([])
    expect(offeredRun(halloween, 'halloween')).toBeNull()
  })

  it('does not count it as the next festival either', () => {
    const before = nextSeason(new Date(2026, 9, 1))
    expect(before?.season.id).toBe('halloween')
    setSeasonsOff(['halloween'])
    expect(nextSeason(new Date(2026, 9, 1))?.season.id).toBe('diwali')
  })

  it('brings it back when it is switched on', () => {
    setSeasonsOff(['halloween'])
    setSeasonsOff([])
    expect(offeredRun(halloween, 'halloween')).not.toBeNull()
  })
})
