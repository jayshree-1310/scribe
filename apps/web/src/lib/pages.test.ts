import { describe, expect, it } from 'vitest'
import {
  columnCount,
  fractionOf,
  leftOfPage,
  neighbourPage,
  offsetOf,
  pageAt,
  pageCount,
  pageGeometry,
  pageLabel,
  swipeDirection,
  tapZone,
} from './pages'

const GAP = 48

describe('pageGeometry', () => {
  it('is one column on a phone, no wider than the room', () => {
    const g = pageGeometry(360, 608, GAP)
    expect(g).toMatchObject({ perPage: 1, columnWidth: 360, pageWidth: 360, stride: 408 })
  })

  it('keeps to the reading width when there is more room', () => {
    expect(pageGeometry(900, 608, GAP).columnWidth).toBe(608)
  })

  it('is a spread on a wide screen, the stride one page and a gap', () => {
    const g = pageGeometry(1400, 608, GAP)
    expect(g.perPage).toBe(2)
    expect(g.columnWidth).toBe(608)
    expect(g.pageWidth).toBe(608 * 2 + GAP)
    expect(g.stride).toBe(g.pageWidth + GAP)
  })

  it('shrinks the columns to fit a spread that is only just wide enough', () => {
    const g = pageGeometry(1000, 736, GAP)
    expect(g.pageWidth).toBeLessThanOrEqual(1000)
    expect(g.columnWidth).toBe(476)
  })
})

describe('pageCount', () => {
  const single = pageGeometry(400, 400, GAP)
  const spread = pageGeometry(1400, 608, GAP)

  it('counts the columns the text ran into', () => {
    // Three columns: 3 widths and 2 gaps.
    expect(pageCount(3 * 400 + 2 * GAP, single, GAP)).toBe(3)
  })

  it('is at least one page', () => {
    expect(pageCount(0, single, GAP)).toBe(1)
  })

  it('counts a spread as two columns, rounding up an odd last one', () => {
    const columns = 5
    const width = columns * spread.columnWidth + (columns - 1) * GAP
    expect(columnCount(width, spread, GAP)).toBe(5)
    expect(pageCount(width, spread, GAP)).toBe(3)
  })
})

describe('pages and positions', () => {
  it('finds the page holding a position, clamped to the chapter', () => {
    expect(pageAt(0, 408, 5)).toBe(0)
    expect(pageAt(405, 408, 5)).toBe(0)
    // A first character a hair short of the boundary is on the next page.
    expect(pageAt(407.5, 408, 5)).toBe(1)
    expect(pageAt(408, 408, 5)).toBe(1)
    expect(pageAt(99999, 408, 5)).toBe(4)
    expect(pageAt(-50, 408, 5)).toBe(0)
  })

  it('gives the scroll position of a page', () => {
    expect(leftOfPage(3, 408)).toBe(1224)
  })

  it('turns a place in the text into a fraction and back', () => {
    expect(fractionOf(250, 1000)).toBe(0.25)
    expect(offsetOf(0.25, 1000)).toBe(250)
    expect(offsetOf(1, 1000)).toBe(999)
    // Every offset survives the trip through a fraction.
    for (const length of [7, 10, 333, 1234]) {
      for (let offset = 0; offset < length; offset += 1) {
        expect(offsetOf(fractionOf(offset, length), length)).toBe(offset)
      }
    }
    expect(fractionOf(5, 0)).toBe(0)
  })

  it('stays inside the chapter when turning', () => {
    expect(neighbourPage(0, -1, 4)).toBeNull()
    expect(neighbourPage(3, 1, 4)).toBeNull()
    expect(neighbourPage(1, 1, 4)).toBe(2)
  })
})

describe('pageLabel', () => {
  it('numbers a page by its column', () => {
    expect(pageLabel(11, 1, 30)).toBe('12 of 30')
  })

  it('shows both columns of a spread, and a lone last one', () => {
    expect(pageLabel(1, 2, 5)).toBe('3–4 of 5')
    expect(pageLabel(2, 2, 5)).toBe('5 of 5')
  })
})

describe('input', () => {
  it('turns on the outer thirds only', () => {
    expect(tapZone(10, 900)).toBe('back')
    expect(tapZone(450, 900)).toBe('none')
    expect(tapZone(890, 900)).toBe('forward')
  })

  it('reads a long, mostly horizontal drag as a swipe', () => {
    expect(swipeDirection(-120, 10)).toBe('forward')
    expect(swipeDirection(120, 10)).toBe('back')
  })

  it('ignores a short drag and a vertical one', () => {
    expect(swipeDirection(-20, 0)).toBeNull()
    expect(swipeDirection(-80, 80)).toBeNull()
  })
})
