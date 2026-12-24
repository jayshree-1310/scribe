import { seasonsOffered, type SeasonId } from './seasons'

/**
 * The shelf Discover shows while a festival is offered: stories of one genre,
 * picked by hand here (the festival has no data of its own to pick from). A
 * genre with no public story yet shows no shelf. The birthday has none.
 */
export interface SeasonShelf {
  title: string
  description: string
  /** A genre's name, as the catalogue spells it. */
  genre: string
}

export const SEASON_SHELVES: Partial<Record<SeasonId, SeasonShelf>> = {
  halloween: {
    title: 'Spooky reads',
    description: 'Written on Scribe, for the nights that draw in.',
    genre: 'Horror',
  },
  diwali: {
    title: 'Stories of light',
    description: 'Fantasy written on Scribe, for the festival of lights.',
    genre: 'Fantasy',
  },
  christmas: {
    title: 'Cosy winter reads',
    description: 'Romance written on Scribe, for a blanket and a long evening.',
    genre: 'Romance',
  },
  newyear: {
    title: 'A fresh start',
    description: 'Adventures written on Scribe, for the first pages of the year.',
    genre: 'Adventure',
  },
  lunarnewyear: {
    title: 'Tales to begin the year',
    description: 'Fantasy written on Scribe, for the new moon.',
    genre: 'Fantasy',
  },
  eid: {
    title: 'Stories from other times',
    description: 'Historical fiction written on Scribe, for a long festive weekend.',
    genre: 'Historical Fiction',
  },
}

/** Where the shelf is on Discover. */
export const SEASON_SHELF_ID = 'season-shelf'
export const SEASON_SHELF_PATH = `/discover#${SEASON_SHELF_ID}`

/** The shelf for the festival offered on `now`'s local date, if one has a shelf. */
export function shelfOn(now: Date): { id: SeasonId; shelf: SeasonShelf } | null {
  for (const { season } of seasonsOffered(now)) {
    const shelf = SEASON_SHELVES[season.id]
    if (shelf) return { id: season.id, shelf }
  }
  return null
}
