/**
 * The arithmetic behind Pages mode (`hooks/usePagedLayout.ts`).
 *
 * The chapter is laid out in CSS columns inside a box as tall as one page, so
 * text that does not fit runs on into further columns to the right. A page is
 * one column, or two side by side on a wide screen (a spread). The viewer is
 * moved sideways, one `stride` at a time: a page's width plus the gap, which
 * is also the gap between columns, so the next page starts exactly one stride
 * on whether a page is one column or two.
 */

export interface PageGeometry {
  /** Columns shown at once: 1, or 2 for a spread. */
  perPage: 1 | 2
  /** Width of one column. */
  columnWidth: number
  /** Width of a page: one column, or both columns and the gap between them. */
  pageWidth: number
  /** Distance from one page's left edge to the next page's. */
  stride: number
}

/** Below this much room a page is one column; at or above it, a spread. */
export const SPREAD_MIN_WIDTH = 1000

/**
 * The geometry for `available` pixels of room, a preferred column width
 * (`measure`, the reader's width setting) and a gap.
 */
export function pageGeometry(available: number, measure: number, gap: number): PageGeometry {
  const room = Math.max(1, Math.floor(available))
  if (room >= SPREAD_MIN_WIDTH) {
    const columnWidth = Math.floor(Math.min(measure, (room - gap) / 2))
    const pageWidth = columnWidth * 2 + gap
    return { perPage: 2, columnWidth, pageWidth, stride: pageWidth + gap }
  }
  const columnWidth = Math.floor(Math.min(measure, room))
  return { perPage: 1, columnWidth, pageWidth: columnWidth, stride: columnWidth + gap }
}

/**
 * How many pages a laid-out chapter has, from the width of everything the
 * columns took (`scrollWidth`). At least one: an empty chapter is a page.
 */
export function pageCount(scrollWidth: number, geometry: PageGeometry, gap: number): number {
  const columns = Math.round((scrollWidth + gap) / (geometry.columnWidth + gap))
  return Math.max(1, Math.ceil(columns / geometry.perPage))
}

/** The page whose span holds the horizontal position `x` (from the first page's left edge). */
export function pageAt(x: number, stride: number, count: number): number {
  return Math.min(count - 1, Math.max(0, Math.floor((x + 2) / stride)))
}

/** The scroll position that shows `page`. */
export function leftOfPage(page: number, stride: number): number {
  return page * stride
}

/** "12 of 30", or "12–13 of 30" for a spread. */
export function pageLabel(page: number, perPage: 1 | 2, columns: number): string {
  const first = page * perPage + 1
  const last = Math.min(columns, first + perPage - 1)
  return first === last ? `${first} of ${columns}` : `${first}–${last} of ${columns}`
}

/** How many columns a chapter has, for `pageLabel`'s total. */
export function columnCount(scrollWidth: number, geometry: PageGeometry, gap: number): number {
  return Math.max(1, Math.round((scrollWidth + gap) / (geometry.columnWidth + gap)))
}

/**
 * Where reading the text from `offset` to `length` lies as a fraction, and
 * back. The saved place is a fraction of the chapter's text so it survives a
 * change of font size, width or layout; a page is turned to the one that holds
 * that character.
 */
export function fractionOf(offset: number, length: number): number {
  return length <= 0 ? 0 : Math.min(1, Math.max(0, offset / length))
}

/** The nudge keeps `fractionOf` then `offsetOf` a round trip: 0.7 * 10 is 6.999..., not 7. */
export function offsetOf(fraction: number, length: number): number {
  return Math.min(Math.max(0, length - 1), Math.max(0, Math.floor(fraction * length + 1e-6)))
}

/** The page after / before `page`, kept inside the chapter; null past either end. */
export function neighbourPage(page: number, delta: 1 | -1, count: number): number | null {
  const next = page + delta
  return next < 0 || next >= count ? null : next
}

/**
 * What a tap or click at `x` (within a viewer `width` wide) does: the outer
 * third on the left goes back, on the right goes forward, the middle nothing.
 */
export function tapZone(x: number, width: number): 'back' | 'forward' | 'none' {
  if (width <= 0) return 'none'
  const fraction = x / width
  if (fraction < 1 / 3) return 'back'
  if (fraction > 2 / 3) return 'forward'
  return 'none'
}

/** Whether a horizontal drag of this size is a swipe, and which way it turns. */
export function swipeDirection(dx: number, dy: number, minimum = 48): 'back' | 'forward' | null {
  if (Math.abs(dx) < minimum || Math.abs(dx) < Math.abs(dy) * 1.5) return null
  // Dragging left brings the next page.
  return dx < 0 ? 'forward' : 'back'
}
