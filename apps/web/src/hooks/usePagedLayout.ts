import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { indexText, rangeForOffsets } from '../lib/highlight-ranges'
import { transitionPage, type TurnDirection } from '../lib/motion'
import {
  columnCount,
  fractionOf,
  leftOfPage,
  offsetOf,
  pageAt,
  pageCount,
  pageGeometry,
  pageLabel,
  type PageGeometry,
} from '../lib/pages'

/** The gap between columns: also the spine of a spread. */
export const PAGE_GAP_PX = 48

interface PagedLayoutInput {
  enabled: boolean
  /** The chapter on screen, or null while it loads; a new one starts a new layout. */
  chapterKey: string | null
  /** The chapter's prose element, for finding a place in its text. */
  proseRef: RefObject<HTMLElement | null>
  /**
   * Whatever changes the size of the text without changing the size of the
   * room -- the font size, the reading width -- so the pages are laid out again.
   */
  relayoutKey: string
}

export interface PagedLayout {
  /** The box the pages are centred in; its size is the room there is. */
  stageRef: RefObject<HTMLDivElement | null>
  /** The page window: exactly one page (or spread) wide and high, clipped. */
  viewerRef: RefObject<HTMLDivElement | null>
  /** Zero-based; the first page holds the title. */
  page: number
  pages: number
  columns: number
  perPage: 1 | 2
  label: string
  /** Turns by one page, with the flip. False at either end of the chapter. */
  turn: (delta: 1 | -1) => boolean
  goTo: (page: number, animate?: boolean) => void
  /** The page an element, or the start of a range, is on. */
  pageOf: (target: Element | Range, edge?: 'start' | 'end') => number | null
  /** Brings an element's page into view. */
  reveal: (target: Element | Range, animate?: boolean) => void
  /** Where the page being shown starts in the chapter's text, 0 to 1. */
  anchor: number
  goToFraction: (fraction: number) => void
  /** Turns to the last page. */
  goToEnd: () => void
}

/** `--read-measure` is in rem; the layout works in pixels. */
function measureInPixels(element: Element): number {
  const raw = getComputedStyle(element).getPropertyValue('--read-measure').trim()
  const value = Number.parseFloat(raw)
  if (!Number.isFinite(value)) return 608
  if (raw.endsWith('rem')) {
    return value * Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  }
  return value
}

/**
 * Lays a chapter out as pages (Pages mode) and turns them.
 *
 * The chapter's article is a CSS multi-column box as tall as a page, so what
 * does not fit runs on into columns to its right. `viewerRef` clips that to
 * one page and is moved sideways with `scrollLeft`. Moving it that way, rather
 * than with a transform, is deliberate: the browser itself then brings an
 * element into view -- keyboard focus on a link, `scrollIntoView` -- by turning
 * to its page, and the `scroll` listener below keeps the state in step.
 *
 * The place being read is kept as a fraction of the chapter's text, so a change
 * of font size, width, panel or a late-loading picture re-lays the pages out
 * and returns to the page that holds the same words.
 */
export function usePagedLayout({ enabled, chapterKey, proseRef, relayoutKey }: PagedLayoutInput): PagedLayout {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const viewerRef = useRef<HTMLDivElement | null>(null)

  const [state, setState] = useState({ page: 0, pages: 1, columns: 1, perPage: 1 as 1 | 2, anchor: 0 })
  const geometryRef = useRef<PageGeometry | null>(null)
  const pageRef = useRef(0)
  const pagesRef = useRef(1)
  /** The text fraction at the top of the page, which survives a re-layout. */
  const anchorRef = useRef(0)
  const wantsEndRef = useRef(false)
  const wantsEndTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const setAnchor = useCallback((fraction: number) => {
    anchorRef.current = fraction
    setState((current) => (current.anchor === fraction ? current : { ...current, anchor: fraction }))
  }, [])

  /** The horizontal position of a rect within the whole laid-out chapter. */
  const xOf = useCallback((rect: DOMRect): number => {
    const viewer = viewerRef.current
    if (!viewer) return 0
    return rect.left - viewer.getBoundingClientRect().left + viewer.scrollLeft
  }, [])

  const rectOfOffset = useCallback(
    (index: ReturnType<typeof indexText>, offset: number): DOMRect | null => {
      const range = rangeForOffsets(index, offset, offset + 1)
      if (!range) return null
      return range.getClientRects()[0] ?? null
    },
    [],
  )

  const pageOfFraction = useCallback(
    (fraction: number): number => {
      const geometry = geometryRef.current
      const prose = proseRef.current
      if (!geometry || !prose || fraction <= 0) return 0
      const index = indexText(prose)
      const rect = rectOfOffset(index, offsetOf(fraction, index.text.length))
      return rect ? pageAt(xOf(rect), geometry.stride, pagesRef.current) : pageRef.current
    },
    [proseRef, rectOfOffset, xOf],
  )

  /** The first character that starts on or after the page's left edge, as a fraction. */
  const fractionOfPage = useCallback(
    (page: number): number => {
      const geometry = geometryRef.current
      const prose = proseRef.current
      if (!geometry || !prose || page <= 0) return 0
      const index = indexText(prose)
      const length = index.text.length
      const edge = leftOfPage(page, geometry.stride) - 2
      let low = 0
      let high = length
      while (low < high) {
        const mid = (low + high) >> 1
        const rect = rectOfOffset(index, mid)
        // A character with no box (a line break) is judged by the next one.
        if (rect === null ? false : xOf(rect) >= edge) high = mid
        else low = mid + 1
      }
      return fractionOf(low, length)
    },
    [proseRef, rectOfOffset, xOf],
  )

  const show = useCallback((page: number) => {
    const viewer = viewerRef.current
    const geometry = geometryRef.current
    if (!viewer || !geometry) return
    const clamped = Math.min(pagesRef.current - 1, Math.max(0, page))
    viewer.scrollLeft = leftOfPage(clamped, geometry.stride)
    viewer.scrollTop = 0
    pageRef.current = clamped
    setState((current) => (current.page === clamped ? current : { ...current, page: clamped }))
  }, [])

  /** Measures the room, sizes the page, counts the pages, and keeps the place. */
  const layout = useCallback(() => {
    const stage = stageRef.current
    const viewer = viewerRef.current
    if (!stage || !viewer) return

    const room = stage.getBoundingClientRect()
    const geometry = pageGeometry(room.width, measureInPixels(stage), PAGE_GAP_PX)
    const height = Math.max(120, Math.floor(room.height))
    geometryRef.current = geometry

    viewer.style.width = `${geometry.pageWidth}px`
    viewer.style.height = `${height}px`
    viewer.style.setProperty('--col-w', `${geometry.columnWidth}px`)
    viewer.style.setProperty('--page-gap', `${PAGE_GAP_PX}px`)
    viewer.style.setProperty('--page-h', `${height}px`)

    // Reading the width forces the columns to be laid out at the new size.
    const columns = columnCount(viewer.scrollWidth, geometry, PAGE_GAP_PX)
    const pages = pageCount(viewer.scrollWidth, geometry, PAGE_GAP_PX)
    pagesRef.current = pages
    setState((current) =>
      current.pages === pages && current.columns === columns && current.perPage === geometry.perPage
        ? current
        : { ...current, pages, columns, perPage: geometry.perPage },
    )
    if (wantsEndRef.current) {
      // Arrived from the next chapter: stay on the last page while the content settles.
      const last = pages - 1
      show(last)
      anchorRef.current = fractionOfPage(last)
      return
    }
    show(pageOfFraction(anchorRef.current))
  }, [fractionOfPage, pageOfFraction, show])

  // A new chapter starts on its first page.
  useLayoutEffect(() => {
    anchorRef.current = 0
    pageRef.current = 0
    wantsEndRef.current = false
    // A new chapter (or mode) starts from the top; this is a reset, not derived state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState((current) =>
      current.page === 0 && current.anchor === 0 ? current : { ...current, page: 0, anchor: 0 },
    )
    const viewer = viewerRef.current
    if (viewer) viewer.scrollLeft = 0
  }, [chapterKey, enabled])

  useLayoutEffect(() => {
    if (!enabled || chapterKey === null) return
    layout()
    // Web fonts change the text's size once they arrive.
    let active = true
    void document.fonts?.ready.then(() => {
      if (active) layout()
    })
    return () => {
      active = false
    }
  }, [enabled, chapterKey, layout, relayoutKey])

  // Re-measure when the room or the text changes size.
  useEffect(() => {
    const stage = stageRef.current
    const viewer = viewerRef.current
    const article = viewer?.firstElementChild
    if (!enabled || !stage || !viewer || typeof ResizeObserver === 'undefined') return

    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(layout)
    })
    observer.observe(stage)
    if (article) observer.observe(article)
    // The columns run sideways, so the article's own box never grows with the
    // text; what does is the content inside it.
    const media = viewer.querySelectorAll('img, video')
    for (const element of media) observer.observe(element)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [enabled, chapterKey, layout])

  // A page the browser brought into view (focus, find) is the page.
  useEffect(() => {
    const viewer = viewerRef.current
    if (!enabled || !viewer) return
    function onScroll() {
      const geometry = geometryRef.current
      const element = viewerRef.current
      if (!geometry || !element) return
      const page = pageAt(element.scrollLeft, geometry.stride, pagesRef.current)
      if (page !== pageRef.current) {
        pageRef.current = page
        setAnchor(fractionOfPage(page))
        setState((current) => ({ ...current, page }))
      }
      const left = leftOfPage(page, geometry.stride)
      if (element.scrollLeft !== left) element.scrollLeft = left
      if (element.scrollTop !== 0) element.scrollTop = 0
    }
    viewer.addEventListener('scroll', onScroll, { passive: true })
    return () => viewer.removeEventListener('scroll', onScroll)
  }, [enabled, chapterKey, fractionOfPage, setAnchor])

  const goTo = useCallback(
    (page: number, animate = true) => {
      wantsEndRef.current = false
      const target = Math.min(pagesRef.current - 1, Math.max(0, page))
      if (target === pageRef.current) return
      const direction: TurnDirection = target > pageRef.current ? 'forward' : 'back'
      const apply = () => {
        flushSync(() => show(target))
        setAnchor(fractionOfPage(target))
      }
      if (!animate || !transitionPage(direction, apply)) apply()
    },
    [fractionOfPage, setAnchor, show],
  )

  const turn = useCallback(
    (delta: 1 | -1): boolean => {
      const target = pageRef.current + delta
      if (target < 0 || target >= pagesRef.current) return false
      goTo(target)
      return true
    },
    [goTo],
  )

  const pageOf = useCallback(
    (target: Element | Range, edge: 'start' | 'end' = 'start'): number | null => {
      const geometry = geometryRef.current
      if (!geometry) return null
      const rects = target.getClientRects()
      const rect =
        (edge === 'end' ? rects[rects.length - 1] : rects[0]) ?? target.getBoundingClientRect()
      return pageAt(xOf(rect), geometry.stride, pagesRef.current)
    },
    [xOf],
  )

  const reveal = useCallback(
    (target: Element | Range, animate = false) => {
      const page = pageOf(target)
      if (page !== null) goTo(page, animate)
    },
    [pageOf, goTo],
  )

  const goToFraction = useCallback(
    (fraction: number) => {
      setAnchor(fraction)
      show(pageOfFraction(fraction))
    },
    [pageOfFraction, setAnchor, show],
  )

  const goToEnd = useCallback(() => {
    // Images and fonts still arriving add columns; every layout in the next
    // moment keeps the last page, until the reader moves or the moment passes.
    wantsEndRef.current = true
    clearTimeout(wantsEndTimer.current)
    wantsEndTimer.current = setTimeout(() => {
      wantsEndRef.current = false
    }, 1500)
    setAnchor(fractionOfPage(pagesRef.current - 1))
    show(pagesRef.current - 1)
  }, [fractionOfPage, setAnchor, show])

  return {
    stageRef,
    viewerRef,
    page: state.page,
    pages: state.pages,
    columns: state.columns,
    perPage: state.perPage,
    label: pageLabel(state.page, state.perPage, state.columns),
    turn,
    goTo,
    pageOf,
    reveal,
    anchor: state.anchor,
    goToFraction,
    goToEnd,
  }
}
