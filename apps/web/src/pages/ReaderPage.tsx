import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAsync } from '../hooks/useAsync'
import { usePagedLayout } from '../hooks/usePagedLayout'
import { dragAngle, dragProgress, shouldCommit, startsDrag, type DragDirection } from '../lib/page-drag'
import { swipeDirection, tapZone } from '../lib/pages'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { useReadingProgress } from '../hooks/useReadingProgress'
import { cn } from '../lib/cn'
import { useToast } from '../lib/toast'
import {
  FONT_SIZES,
  FONT_SIZE_LABELS,
  READING_LAYOUTS,
  READING_LAYOUT_LABELS,
  READING_THEMES,
  READING_THEME_LABELS,
  READING_WIDTHS,
  READING_WIDTH_LABELS,
  resolveReadingTheme,
  useReaderPrefs,
} from '../lib/reader-prefs'
import { useTheme } from '../lib/theme'
import { useAuth } from '../lib/auth'
import { formatCount, formatRelative } from '../lib/format'
import { renderChapter } from '../lib/chapter-markdown'
import { findPassage } from '../lib/find-passage'
import * as stories from '../data/stories-api'
import * as engagement from '../data/engagement-api'
import { readingMinutes, storyAuthorName } from '../types/stories'
import {
  COMMENT_MAX_LENGTH,
  commentUserName,
  type ParagraphCommentSummary,
} from '../types/engagement'
import { LikeButton } from '../components/engagement/LikeButton'
import { ReaderPanel } from '../components/reader/ReaderPanel'
import { SignInPrompt } from '../components/engagement/SignInPrompt'
import { ReportMenu } from '../components/moderation/ReportMenu'
import { RecapCard } from '../components/ai/RecapCard'
import { ExplainSheet } from '../components/ai/ExplainSheet'
import { AskBookSheet } from '../components/ai/AskBookSheet'
import { readSelection, type ChapterSelection } from '../lib/chapter-selection'
import {
  indexText,
  paintHighlights,
  rangeContainsPoint,
  rangeForOffsets,
  rangeForQuote,
} from '../lib/highlight-ranges'
import * as highlightsApi from '../data/highlights-api'
import type { SavedHighlight } from '../types/highlights'
import { HighlightNoteSheet } from '../components/reader/HighlightNoteSheet'
import { HighlightsSheet } from '../components/reader/HighlightsSheet'
import { BetaFeedbackSheet } from '../components/reader/BetaFeedbackSheet'
import { ParagraphCommentsPanel } from '../components/reader/ParagraphCommentsPanel'
import { paragraphBlocks } from '../lib/chapter-paragraphs'
import { inDialog } from '../lib/in-dialog'
import { QuoteCardDialog } from '../components/reader/QuoteCardDialog'
import { ListenBar } from '../components/reader/ListenBar'
import { useNarration } from '../hooks/useNarration'
import {
  LISTEN_RATES,
  firstVisibleBlock,
  narrationBlocks,
  type SpokenWord,
} from '../lib/narration'
import { canTurnPage, prefersReducedMotion, transitionPage } from '../lib/motion'
import { hasPrefetched, prefetchChapter, takePrefetched } from '../lib/chapter-prefetch'
import { recordReads } from '../data/offline-api'
import { useOnline } from '../lib/network-status'
import { startListenSession, type ListenSession } from '../lib/media-session'
import { isSavedCopy, useSavedMedia } from '../lib/offline'
import { SaveOfflineButton } from '../components/offline/SaveOfflineButton'
import '../components/offline/offline.css'
import '../components/reader/beta.css'
import '../components/reader/paragraph-comments.css'
import { Button, ButtonLink } from '../components/ui/Button'
import { Icon } from '../components/ui/Icon'
import { Avatar } from '../components/ui/Avatar'
import { TextField } from '../components/ui/TextField'
import { EmptyState } from '../components/ui/States'
import { SegmentedControl } from '../components/ui/Tabs'
import { Select } from '../components/ui/Select'
import { Skeleton } from '../components/ui/Skeleton'
import { Switch } from '../components/ui/Checkbox'
import { ErrorState } from '../components/ui/States'
import { Dialog } from '../components/ui/Dialog'
import './reader.css'

/** How long a cited passage stays marked: long enough to find, then out of the way. */
const CITED_HIGHLIGHT_MS = 4000

/** The pause between the end of one chapter's narration and the next one's. */
const LISTEN_NEXT_CHAPTER_MS = 1200

/** The `::highlight()` name for the word being read aloud (`listen.css`). */
const SPOKEN_WORD = 'scribe-spoken-word'

/** Marks the word being read aloud on the page, or clears the mark. */
function paintSpokenWord(blocks: readonly HTMLElement[], word: SpokenWord | null): void {
  const block = word ? blocks[word.block] : undefined
  const range = word && block ? rangeForOffsets(indexText(block), word.start, word.end) : null
  paintHighlights(SPOKEN_WORD, range ? [range] : [])
}

/**
 * The part of the window the reader can actually see prose in: below the top
 * bar (which slides away in focus mode) and above the listen bar.
 */
function readingViewport(): { top: number; bottom: number } {
  const bar = document.querySelector('.reader__bar')?.getBoundingClientRect()
  const player = document.querySelector('.listen-bar')?.getBoundingClientRect()
  return {
    top: Math.max(0, bar?.bottom ?? 0),
    bottom: player ? player.top : window.innerHeight,
  }
}

/**
 * Where a rect on screen sits among the columns of the page being shown, for
 * placing a margin marker beside it: whether it is on this page at all, and
 * the left and right edges of its column (a spread has two).
 */
function pageColumn(
  viewer: HTMLElement,
  rect: DOMRect,
): { visible: boolean; left: number; right: number } {
  const box = viewer.getBoundingClientRect()
  const column = Number.parseFloat(viewer.style.getPropertyValue('--col-w')) || box.width
  const gap = Number.parseFloat(viewer.style.getPropertyValue('--page-gap')) || 0
  const x = rect.left - box.left
  const visible = x >= -2 && x < box.width && rect.top >= box.top - 2 && rect.top < box.bottom
  const second = box.width > column + 1 && x >= column + gap / 2
  const left = box.left + (second ? column + gap : 0)
  return { visible, left, right: left + column }
}

function inReadingViewport(element: HTMLElement): boolean {
  const { top, bottom } = readingViewport()
  const rect = element.getBoundingClientRect()
  return rect.bottom > top && rect.top < bottom
}

/**
 * The reader's side panel, if one is open (see `ReaderPanel`). One at a time:
 * opening one replaces whichever was open.
 *
 * The panels about something in one chapter -- a passage, a highlight, a
 * paragraph -- carry that chapter's id, and are not drawn once the reader has
 * turned the page. Ask This Book and the highlights list are about the story,
 * and stay open across chapters.
 */
type ReaderPanelState =
  | { kind: 'explain'; chapterId: string; selection: ChapterSelection }
  | { kind: 'ask' }
  | { kind: 'highlights' }
  | { kind: 'note'; chapterId: string; id: string; autoFocus: boolean }
  | { kind: 'feedback'; chapterId: string; passage: ChapterSelection | null }
  | { kind: 'paragraph'; chapterId: string; start: number }

/** One paragraph's marker: where it goes, and what the panel quotes. */
interface ParagraphMark {
  start: number
  end: number
  /** Relative to the prose wrapper; to the window in Pages mode. */
  top: number
  bottom: number
  /** The height of the paragraph's first line, to centre the marker on. */
  line: number
  text: string
  /** Pages mode: where on the window, and whether it is on the page shown. */
  left: number
  visible: boolean
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** How far past the prose the pointer still counts as over a paragraph: its marker. */
const MARKER_REACH_PX = 72

const NO_MARKS: ParagraphMark[] = []

export function ReaderPage() {
  const { slug = '', chapter: chapterParam = '1' } = useParams()
  const chapterNumber = Number(chapterParam) || 1
  const navigate = useNavigate()
  const { showToast } = useToast()
  const { preferences, update } = useReaderPrefs()
  const { resolved: appTheme } = useTheme()
  const { session } = useAuth()
  /**
   * Signed-out visitors can read a shared chapter. What needs an account --
   * bookmarks, likes, comments and the AI tools, every one of which answers to
   * a signed-in caller -- is hidden, or shown without the action.
   */
  const signedIn = session !== null

  /**
   * The surface to draw. `preferences.theme` may be `auto`, which is a
   * preference rather than a surface — see `resolveReadingTheme`. Resolved
   * once here so the error page and the article below cannot disagree.
   */
  const surface = resolveReadingTheme(preferences.theme, appTheme)

  const story = useAsync(() => stories.getStory(slug), [slug])
  const storyId = story.data?.id

  const chapters = useAsync(
    () => (storyId ? stories.getChapters(storyId) : Promise.resolve([])),
    [storyId],
  )
  const chapter = useAsync(() => {
    if (!storyId) return Promise.resolve(null)
    // A page turn fetched this chapter ahead of time, uncounted; count it now.
    const ahead = takePrefetched(storyId, chapterNumber)
    if (ahead) {
      recordReads([ahead.id]).catch(() => undefined)
      return Promise.resolve(ahead)
    }
    return stories.getChapter(storyId, chapterNumber)
  }, [storyId, chapterNumber])

  /**
   * Reading without the server: the browser is offline, or this chapter came
   * from the story's offline copy because the server could not be reached
   * (`lib/offline.ts`). Everything that needs the server -- comments, likes,
   * highlights, reports, the AI tools, beta feedback -- is left out, and the
   * footer says why. Reading, chapter navigation, reading settings and listen
   * mode (with the device's own voices) all carry on.
   */
  const online = useOnline()
  const fromCopy = isSavedCopy(chapter.data) || isSavedCopy(story.data)
  const live = online && !fromCopy
  /**
   * Highlights and margin notes also work from the offline copy: they are
   * kept on the device and sent when the connection is back
   * (`lib/offline-highlights.ts`). Everything else that needs the server
   * stays closed.
   */
  const canHighlight = live || fromCopy || !online
  /**
   * Pictures, audio and video kept with a saved story, drawn in place of the
   * server's addresses while reading without the server. A live chapter's own
   * addresses are used as they are.
   */
  const savedMedia = useSavedMedia(live ? null : (story.data?.id ?? null))

  /**
   * A beta reader: somebody the author invited to read unpublished chapters
   * (`StoryAccess`). On anything not yet public they get a feedback channel
   * to the author instead of the public one -- comments, likes and ratings
   * stay closed on unpublished work -- and the read is kept out of their
   * reading progress, which feeds streaks and badges.
   */
  const betaRead = story.data?.access === 'beta'
  const betaDraftStory = betaRead && story.data?.status === 'draft'
  const betaUnpublished =
    betaRead &&
    chapter.data !== null &&
    (betaDraftStory || chapter.data.publishedAt === null)

  const [progress, setProgress] = useState(0)

  /**
   * The passage an Ask This Book citation pointed at, if that is how the
   * reader got here. Router state rather than the URL: it belongs to the one
   * navigation, and a chapter link someone copies should not carry it.
   */
  const location = useLocation()
  const cited = (location.state as { cite?: unknown } | null)?.cite
  // A quote-card link carries its passage in the address (`?quote=`), since
  // it is opened by people who never made the highlight; see `quoteCardLink`.
  const [searchParams] = useSearchParams()
  const linkedQuote = searchParams.get('quote')
  const citedQuote =
    typeof cited === 'string' && cited.trim() !== ''
      ? cited
      : linkedQuote !== null && linkedQuote.trim() !== ''
        ? linkedQuote.slice(0, 600)
        : null

  /**
   * A highlight picked from the highlights list in another chapter, which is
   * opened once this chapter has painted. Router state for the reason a
   * citation is: it belongs to the one navigation.
   */
  const jump = (location.state as { highlight?: unknown } | null)?.highlight
  const jumpTo = typeof jump === 'string' ? jump : null

  /**
   * Listen mode read the previous chapter to its end and turned the page, so
   * this one is read from its start. Router state, like a citation.
   */
  const listenNext = (location.state as { listen?: unknown } | null)?.listen === true
  /** Back from the first page of a chapter: this one opens on its last page. */
  const arrivedAtEnd = (location.state as { lastPage?: unknown } | null)?.lastPage === true

  /**
   * A paragraph comment a link points at (`?comment=`), from a notification
   * or the moderation queue. In the URL rather than router state because it
   * arrives from outside the page; its paragraph is opened once the counts
   * say where it is.
   */
  const linkedParam = searchParams.get('comment')
  const linkedComment = linkedParam !== null && UUID.test(linkedParam) ? linkedParam : null

  /**
   * The prose element, so a selection can be checked for being *inside* it.
   * A highlight that began in the chapter and ended in the comment box is not
   * a passage, and neither is one made in the footer.
   */
  const proseRef = useRef<HTMLDivElement | null>(null)

  /**
   * Pages mode (`hooks/usePagedLayout.ts`): the chapter laid out as book pages
   * that turn, in place of one long scroll. Off in Scroll mode, where it does
   * nothing and the page is exactly as it was.
   */
  const paged = preferences.layout === 'pages'
  const pager = usePagedLayout({
    enabled: paged,
    chapterKey: chapter.data?.id ?? null,
    proseRef,
    relayoutKey: `${preferences.fontSize}:${preferences.width}`,
  })
  /** Changes when the page turns or the pages are laid out again, so markers are re-placed. */
  const pagedKey = paged ? `${pager.page}:${pager.pages}` : ''
  const { page: currentPage, pageOf, stageRef: pagerStageRef, viewerRef: pagerViewerRef, label: pageLabelText } = pager

  // Back from the first page of a chapter: open this one on its last page.
  // Before paint, so a page turn between chapters draws it there.
  const arrivedFor = useRef<string | null>(null)
  const { goToEnd } = pager
  const arrivedChapter = chapter.data?.id ?? null
  useLayoutEffect(() => {
    if (!paged || !arrivedAtEnd || arrivedChapter === null) return
    if (arrivedFor.current === location.key) return
    arrivedFor.current = location.key
    goToEnd()
  }, [paged, arrivedAtEnd, arrivedChapter, location.key, goToEnd])

  // Changing layout mid-chapter keeps the place: the text fraction carries over.
  const wasPaged = useRef(paged)
  const lastPagedAnchor = useRef(0)
  const { goToFraction: pagedGoToFraction } = pager
  useEffect(() => {
    if (paged) lastPagedAnchor.current = pager.anchor
  }, [paged, pager.anchor])
  useEffect(() => {
    if (wasPaged.current === paged) return
    wasPaged.current = paged
    if (paged) {
      pagedGoToFraction(progress)
      return
    }
    const fraction = lastPagedAnchor.current
    const frame = requestAnimationFrame(() => {
      const scrollable = document.body.scrollHeight - window.innerHeight
      window.scrollTo({ top: fraction * Math.max(0, scrollable) })
    })
    return () => cancelAnimationFrame(frame)
  }, [paged, progress, pagedGoToFraction])

  /**
   * Restores the reader's place when a chapter opens and saves it as they
   * scroll, off the same `progress` fraction the bar above is drawn from. A
   * citation is somewhere more specific to be, so it wins over the restore.
   */
  useReadingProgress({
    storyId,
    chapter: betaUnpublished ? null : (chapter.data ?? null),
    // In Pages mode the place is the text at the top of the page.
    scrollFraction: paged ? pager.anchor : progress,
    skipRestore:
      citedQuote !== null ||
      jumpTo !== null ||
      listenNext ||
      linkedComment !== null ||
      arrivedAtEnd,
    restorePaged: paged ? pager.goToFraction : null,
  })

  const [focusMode, setFocusMode] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [bookmarked, setBookmarked] = useState(false)
  const [showComments, setShowComments] = useState(false)

  const chapterId = chapter.data?.id

  /**
   * Scoped to this chapter rather than the whole story: the panel sits inside
   * a chapter, and a reader on chapter two should not be shown chapter nine's
   * spoilers. The story page's Comments tab is the unscoped view.
   *
   * Only requested once the panel is open, so a reader who never opens it
   * pays nothing for it.
   */
  const comments = useAsync(
    () =>
      storyId && chapterId && showComments && live
        ? engagement.listComments(storyId, { chapterId, limit: 20 })
        : Promise.resolve(null),
    [storyId, chapterId, showComments, live],
  )

  const [commentBody, setCommentBody] = useState('')
  const [commentError, setCommentError] = useState<string | undefined>()
  const [posting, setPosting] = useState(false)

  const postComment = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault()
      if (!storyId || !chapterId) return

      const trimmed = commentBody.trim()
      if (trimmed.length === 0) {
        setCommentError('Write something before posting.')
        return
      }

      setPosting(true)
      try {
        await engagement.postComment(storyId, { content: trimmed, chapterId })

        setCommentBody('')
        setCommentError(undefined)
        comments.reload()
      } catch (cause) {
        setCommentError(
          cause instanceof Error
            ? cause.message
            : 'We could not post that comment.',
        )
      } finally {
        setPosting(false)
      }
    },
    [storyId, chapterId, commentBody, comments],
  )

  /**
   * Null until the panel has been opened once: the list is only requested
   * when it is on screen, so before that there is no count to show and the
   * button says "Comments" rather than a confident nothing.
   */
  const commentTotal = comments.data?.total ?? null

  const total = chapters.data?.length ?? 0
  /**
   * Chapter numbers need not be contiguous — an unpublished chapter in the
   * middle is invisible to a reader — so the neighbours come from the API
   * rather than from `chapterNumber ± 1`.
   */
  const previousNumber = chapter.data?.previousNumber ?? null
  const nextNumber = chapter.data?.nextNumber ?? null

  /*
   * Changing chapter turns the page when the next one is already in hand
   * (`lib/chapter-prefetch.ts`) and the browser can draw it. Otherwise -- no
   * View Transitions, a chapter reached from the picker that was never
   * fetched ahead, a slow connection -- the page changes at once, as it
   * always did.
   */
  const turnWaiter = useRef<{ number: number; resolve: () => void } | null>(null)
  const currentNumber = chapter.data?.number ?? chapterNumber

  const goToChapter = useCallback(
    (next: number | null, state?: { listen?: true; lastPage?: true }) => {
      if (next === null) return
      const go = () => {
        navigate(`/read/${slug}/${next}`, state ? { state } : undefined)
        window.scrollTo({ top: 0 })
      }
      if (
        storyId &&
        signedIn &&
        next !== currentNumber &&
        hasPrefetched(storyId, next) &&
        canTurnPage()
      ) {
        transitionPage(
          next > currentNumber ? 'forward' : 'back',
          () =>
            new Promise<void>((resolve) => {
              turnWaiter.current = { number: next, resolve }
              go()
            }),
        )
        return
      }
      go()
    },
    [navigate, slug, storyId, signedIn, currentNumber],
  )

  // The new chapter is on screen: let a waiting page turn draw it.
  const shownNumber = chapter.data?.number
  useEffect(() => {
    const waiting = turnWaiter.current
    if (!waiting || waiting.number !== shownNumber) return
    turnWaiter.current = null
    window.scrollTo({ top: 0 })
    waiting.resolve()
  }, [shownNumber])

  // While the reader reads, fetch the chapters either side, so turning is instant.
  useEffect(() => {
    if (!storyId || !signedIn || !live || !chapter.data) return
    for (const number of [nextNumber, previousNumber]) {
      if (number !== null) void prefetchChapter(storyId, number)
    }
  }, [storyId, signedIn, live, chapter.data, nextNumber, previousNumber])

  /* Ask about a passage ------------------------------------------------ */


  /**
   * Takes the reader to a cited passage and marks it for a moment.
   *
   * After two frames, so the chapter's paragraphs are laid out; and again
   * while late media grows the page, for the reason the restore re-applies
   * (`useReadingProgress`), standing down as soon as the reader scrolls
   * themselves. Keyed on the navigation as well as the chapter, so following a
   * second citation into the chapter already open moves the page again.
   * Nothing found means nothing happens: the reader is at the right chapter.
   */
  const citedChapterId = chapter.data?.id ?? null
  /** In Pages mode, brings an element's page into view; null in Scroll mode. */
  const revealPaged = paged ? pager.reveal : null
  useEffect(() => {
    const prose = proseRef.current
    if (citedQuote === null || citedChapterId === null || prose === null) return

    let marked: HTMLElement[] = []
    let observer: ResizeObserver | null = null
    let settle: ReturnType<typeof setTimeout> | undefined
    let fade: ReturnType<typeof setTimeout> | undefined
    let placedAt = 0

    const place = () => {
      const first = marked[0]
      if (!first) return
      if (revealPaged) {
        // Pages mode: turn to the page the passage is on.
        revealPaged(first)
        return
      }
      first.scrollIntoView({ block: 'center' })
      placedAt = window.scrollY
    }

    const frame = requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        marked = findPassage(prose, citedQuote)
        if (marked.length === 0) return

        for (const block of marked) block.classList.add('is-cited')
        place()
        fade = setTimeout(() => {
          for (const block of marked) block.classList.remove('is-cited')
        }, CITED_HIGHLIGHT_MS)

        if (!revealPaged && typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(() => {
            if (Math.abs(window.scrollY - placedAt) > 48) {
              observer?.disconnect()
              return
            }
            place()
          })
          observer.observe(prose)
          settle = setTimeout(() => observer?.disconnect(), 1500)
        }
      }),
    )

    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      clearTimeout(settle)
      clearTimeout(fade)
      for (const block of marked) block.classList.remove('is-cited')
    }
  }, [citedQuote, citedChapterId, location.key, revealPaged])

  const [selection, setSelection] = useState<ChapterSelection | null>(null)
  const [anchorPoint, setAnchorPoint] = useState({ top: 0, left: 0 })
  const [highlighting, setHighlighting] = useState(false)

  const [panel, setPanel] = useState<ReaderPanelState | null>(null)
  const closePanel = useCallback(() => setPanel(null), [])
  /** Opens a panel in place of whichever was open, and drops the selection's offer. */
  const openPanel = useCallback((next: ReaderPanelState) => {
    setSelection(null)
    // In Pages mode the comments are in this same panel, so another replaces them.
    setShowComments((open) => (paged ? false : open))
    setPanel(next)
  }, [paged])
  /**
   * The highlight a quote card is being made from. Kept after the dialog
   * closes, so the card is still drawn while it animates out.
   */
  const [quoteCard, setQuoteCard] = useState<{
    highlight: SavedHighlight
    open: boolean
  } | null>(null)
  const closeQuoteCard = useCallback(
    () => setQuoteCard((card) => (card ? { ...card, open: false } : null)),
    [],
  )

  /**
   * Beta feedback, about the passage selected when it was opened from a
   * selection. The passage is cleared from the panel rather than the panel
   * closed, so the reader can write about the whole chapter instead.
   */
  const chapterKey = chapter.data?.id ?? ''
  const openFeedback = useCallback(
    (passage: ChapterSelection | null) => {
      if (passage) window.getSelection()?.removeAllRanges()
      openPanel({ kind: 'feedback', chapterId: chapterKey, passage })
    },
    [openPanel, chapterKey],
  )
  const clearFeedbackPassage = useCallback(
    () => setPanel((open) => (open?.kind === 'feedback' ? { ...open, passage: null } : open)),
    [],
  )

  /**
   * Offers the trigger when the reader has highlighted something explicable.
   *
   * `readSelection` returns null for anything unusable — collapsed, outside
   * the prose, or not locatable in the chapter source because the highlight
   * crossed formatting the renderer had removed. All of those produce no
   * button at all: offering an action that would fail is worse than offering
   * none, and the reader gets no explanation of a limitation they did not know
   * existed.
   */
  const onSelect = useCallback(() => {
    // `chapter.data` rather than the `current` alias below, which is declared
    // after the hooks.
    const chapterData = chapter.data
    // Explaining a passage asks a model on the caller's behalf, which needs
    // one; and everything the menu offers needs the server.
    if (!chapterData || !signedIn || !canHighlight) return

    const found = readSelection(proseRef.current, chapterData.content)
    if (!found) {
      setSelection(null)
      setPanel((open) => (open?.kind === 'explain' ? null : open))
      return
    }

    const range = window.getSelection()?.getRangeAt(0)
    const rect = range?.getBoundingClientRect()
    if (rect) {
      // A side panel docked on the right is the edge of the page while it is
      // open. One covering a narrow screen starts at 0, and leaves no text to
      // select anyway.
      const rightEdge =
        document.querySelector('.reader .explain-sheet')?.getBoundingClientRect().left ||
        window.innerWidth
      setAnchorPoint({
        top: rect.bottom + window.scrollY + 8,
        // Clamped so a selection near the right edge does not open a menu
        // half off the screen, or half under the side panel.
        left: Math.max(
          12,
          Math.min(rect.left + window.scrollX, rightEdge - 360),
        ),
      })
    }

    setSelection(found)
    // A new selection is a new question: the answer to the last one goes.
    setPanel((open) => (open?.kind === 'explain' || open?.kind === 'note' ? null : open))
  }, [chapter.data, signedIn, canHighlight])

  /* Highlights and margin notes --------------------------------------- */

  /**
   * The reader's highlights across the whole story: the list sheet shows all
   * of them, and the page paints this chapter's.
   */
  const fetchedHighlights = useAsync(
    () =>
      signedIn && storyId && canHighlight
        ? highlightsApi.listHighlights(storyId)
        : Promise.resolve(null),
    [signedIn, storyId, canHighlight],
  )

  /**
   * Changes made on this page, laid over the fetched list rather than
   * reloading it, so a new highlight paints at once and the list does not
   * flash empty. Keyed by story, so it lapses on its own when the story
   * changes and the fetch takes over again.
   */
  const [edited, setEdited] = useState<{
    storyId: string
    items: SavedHighlight[]
  } | null>(null)
  const myHighlights =
    storyId && edited?.storyId === storyId ? edited.items : fetchedHighlights.data

  const editHighlights = useCallback(
    (change: (items: SavedHighlight[]) => SavedHighlight[]) => {
      if (!storyId) return
      setEdited({
        storyId,
        items: change(myHighlights ?? []).sort(
          (a, b) => a.chapterNumber - b.chapterNumber || a.start - b.start,
        ),
      })
    },
    [storyId, myHighlights],
  )

  const chapterData = chapter.data
  const chapterHighlights = useMemo(
    () =>
      (myHighlights ?? []).filter(
        (highlight) => highlight.found && highlight.chapterId === chapterData?.id,
      ),
    [myHighlights, chapterData?.id],
  )


  /** Each painted highlight's range, for hit-testing a tap and for jumping. */
  const rangesRef = useRef(new Map<string, Range>())
  const proseWrapRef = useRef<HTMLDivElement | null>(null)
  const [marginNotes, setMarginNotes] = useState<Array<{ id: string; top: number; left?: number }>>([])

  /**
   * Paints this chapter's highlights over the prose, and places a margin
   * marker beside each one with a note.
   *
   * The markers are re-placed whenever the prose changes size -- a font or
   * width preference, a window resize, an image loading above -- since the
   * ranges are live but their position on screen is not. The observer's first
   * call, on `observe`, is the initial placement.
   */
  useEffect(() => {
    const prose = proseRef.current
    const wrap = proseWrapRef.current
    if (!prose || !wrap || !chapterData) return

    const index = indexText(prose)
    const ranges = new Map<string, Range>()
    for (const highlight of chapterHighlights) {
      const range = rangeForQuote(
        index,
        highlight.quote,
        highlight.start,
        chapterData.content.length,
      )
      if (range) ranges.set(highlight.id, range)
    }
    rangesRef.current = ranges

    const painted = (withNote: boolean) =>
      chapterHighlights
        .filter((highlight) => (highlight.note !== null) === withNote)
        .flatMap((highlight) => ranges.get(highlight.id) ?? [])
    paintHighlights('scribe-highlight', painted(false))
    paintHighlights('scribe-highlight-note', painted(true))

    const noted = chapterHighlights.filter(
      (highlight) => highlight.note !== null && ranges.has(highlight.id),
    )
    const viewer = pager.viewerRef.current
    const place = () => {
      const origin = wrap.getBoundingClientRect().top
      setMarginNotes(
        noted.flatMap((highlight) => {
          const first = ranges.get(highlight.id)?.getClientRects()[0]
          if (!first) return []
          if (!paged || !viewer) return [{ id: highlight.id, top: first.top - origin }]
          // Pages mode: beside its column, and only on the page being shown.
          const column = pageColumn(viewer, first)
          return column.visible
            ? [{ id: highlight.id, top: first.top, left: column.right + 6 }]
            : []
        }),
      )
    }
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    observer?.observe(paged ? (pager.stageRef.current ?? wrap) : wrap)

    return () => {
      observer?.disconnect()
      rangesRef.current = new Map()
      paintHighlights('scribe-highlight', [])
      paintHighlights('scribe-highlight-note', [])
    }
  }, [chapterHighlights, chapterData, paged, pagedKey, pager.viewerRef, pager.stageRef])

  /** The highlight whose note is open is drawn stronger, so it is clear which. */
  const noteId = panel?.kind === 'note' ? panel.id : null
  useEffect(() => {
    const range = noteId ? rangesRef.current.get(noteId) : undefined
    paintHighlights('scribe-highlight-focus', range ? [range] : [])
    return () => paintHighlights('scribe-highlight-focus', [])
  }, [noteId, chapterHighlights])

  /**
   * Opens a highlight's note panel. From the list or a margin marker, the
   * page first scrolls the passage to the upper part of the window; from a
   * tap on the passage, the reader is already looking at it.
   */
  const openNote = useCallback(
    (id: string, options: { scroll: boolean; autoFocus?: boolean }) => {
      const range = rangesRef.current.get(id)
      if (!range) return

      if (options.scroll) {
        if (revealPaged) {
          revealPaged(range, true)
        } else {
          const rect = range.getBoundingClientRect()
          window.scrollTo({ top: window.scrollY + rect.top - window.innerHeight * 0.3 })
        }
      }

      if (!chapterData) return
      openPanel({
        kind: 'note',
        chapterId: chapterData.id,
        id,
        autoFocus: options.autoFocus ?? false,
      })
    },
    [chapterData, openPanel, revealPaged],
  )

  /**
   * Arriving from the list with a highlight to open. Once per navigation:
   * the effect re-runs as notes are edited, and must not reopen a sheet the
   * reader has since closed.
   */
  const jumpedFor = useRef<string | null>(null)
  useEffect(() => {
    if (jumpTo === null || jumpedFor.current === location.key) return
    if (!chapterHighlights.some((highlight) => highlight.id === jumpTo)) return

    const frame = requestAnimationFrame(() => {
      jumpedFor.current = location.key
      openNote(jumpTo, { scroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [jumpTo, location.key, chapterHighlights, openNote])

  /** A tap on a highlighted passage opens its note. */
  const onProseClick = useCallback(
    (event: React.MouseEvent) => {
      if (!signedIn) return
      const selected = window.getSelection()
      if (selected && !selected.isCollapsed) return

      for (const [id, range] of rangesRef.current) {
        if (rangeContainsPoint(range, event.clientX, event.clientY)) {
          openNote(id, { scroll: false })
          return
        }
      }
    },
    [signedIn, openNote],
  )

  /** Keeps the current selection, then opens its note sheet ready to write in. */
  const highlightSelection = useCallback(async () => {
    if (!selection || !chapterData) return

    setHighlighting(true)
    try {
      const created = await highlightsApi.createHighlight({
        chapterId: chapterData.id,
        start: selection.start,
        end: selection.end,
      })
      editHighlights((items) => [
        ...items.filter((item) => item.id !== created.id),
        created,
      ])
      window.getSelection()?.removeAllRanges()
      openPanel({ kind: 'note', chapterId: chapterData.id, id: created.id, autoFocus: true })
    } catch (cause) {
      showToast({
        tone: 'error',
        message:
          cause instanceof Error ? cause.message : 'That could not be highlighted.',
      })
    } finally {
      setHighlighting(false)
    }
  }, [selection, chapterData, editHighlights, openPanel, showToast])

  const saveNote = useCallback(
    async (id: string, note: string | null) => {
      const updated = await highlightsApi.updateHighlightNote(id, note)
      editHighlights((items) =>
        items.map((item) => (item.id === updated.id ? updated : item)),
      )
      setPanel((open) => (open?.kind === 'note' && open.id === id ? null : open))
    },
    [editHighlights],
  )

  const removeHighlight = useCallback(
    async (id: string) => {
      await highlightsApi.deleteHighlight(id)
      editHighlights((items) => items.filter((item) => item.id !== id))
      // Only the note's own panel: one removed from the list leaves the list open.
      setPanel((open) => (open?.kind === 'note' && open.id === id ? null : open))
      showToast({ message: 'Highlight removed.' })
    },
    [editHighlights, showToast],
  )

  /** From the list: here if it is in this chapter, else to its chapter. */
  const pickHighlight = useCallback(
    (highlight: SavedHighlight) => {
      if (highlight.chapterId === chapterData?.id) {
        openNote(highlight.id, { scroll: true })
        return
      }
      setPanel(null)
      navigate(`/read/${slug}/${highlight.chapterNumber}`, {
        state: { highlight: highlight.id },
      })
    },
    [chapterData?.id, openNote, navigate, slug],
  )

  /* Paragraph comments ------------------------------------------------ */

  /**
   * Public comments on one paragraph, opened from a marker beside it. Closed
   * where the chapter's own comments are: on a chapter that is not public.
   * Readable signed out, like the chapter's comments; writing needs an
   * account, which the panel asks for.
   */
  const paragraphCommentsOn =
    chapterData !== null && chapterData !== undefined && !betaUnpublished && live
  const commentChapterId = paragraphCommentsOn ? chapterData.id : null

  /**
   * How many comments each paragraph has, and where a linked one is. Only
   * the markers' counts hang on it: while it loads, or if it fails, every
   * paragraph reads as uncommented and can still be opened and written on.
   */
  const paragraphFetch = useAsync(
    () =>
      commentChapterId
        ? engagement.getParagraphComments(commentChapterId, linkedComment ?? undefined)
        : Promise.resolve(null),
    [commentChapterId, linkedComment],
  )
  const paragraphSummary = paragraphFetch.status === 'ready' ? paragraphFetch.data : null

  /**
   * Comments posted or deleted on this page, over the fetched counts rather
   * than refetching them, so a marker never blinks out. Tied to the fetch
   * they were made against, so a fresh one -- another chapter, or this one
   * again later -- is never counted twice.
   */
  const [countEdits, setCountEdits] = useState<{
    base: ParagraphCommentSummary
    delta: Record<number, number>
  } | null>(null)
  const paragraphCounts = useMemo(() => {
    const counts = new Map<number, number>()
    const base = paragraphSummary
    for (const item of base?.paragraphs ?? []) counts.set(item.start, item.count)
    if (base && countEdits?.base === base) {
      for (const [start, delta] of Object.entries(countEdits.delta)) {
        const at = Number(start)
        counts.set(at, Math.max(0, (counts.get(at) ?? 0) + delta))
      }
    }
    return counts
  }, [paragraphSummary, countEdits])
  const changeParagraphCount = useCallback(
    (start: number, delta: number) => {
      const base = paragraphSummary
      if (!base) return
      setCountEdits((current) => {
        const edits = current?.base === base ? current.delta : {}
        return { base, delta: { ...edits, [start]: (edits[start] ?? 0) + delta } }
      })
    },
    [paragraphSummary],
  )

  /**
   * Each commentable paragraph's place on the page, for its marker; and its
   * element, for marking the one whose comments are open. Re-measured
   * whenever the prose changes size -- a font or width preference, the panel
   * sliding the text over, an image loading above -- as the margin notes are.
   * Keyed by chapter, so the last chapter's markers are never drawn over this
   * one while it is measured.
   */
  const paragraphElementsRef = useRef(new Map<number, HTMLElement>())
  const [paragraphMarks, setParagraphMarks] = useState<{
    chapterId: string
    items: ParagraphMark[]
  } | null>(null)

  useEffect(() => {
    const prose = proseRef.current
    const wrap = proseWrapRef.current
    if (!prose || !wrap || !chapterData || !paragraphCommentsOn) return

    const blocks = paragraphBlocks(prose, chapterData.content)
    paragraphElementsRef.current = new Map(blocks.map((block) => [block.start, block.element]))

    const viewer = pager.viewerRef.current
    const place = () => {
      const origin = wrap.getBoundingClientRect().top
      setParagraphMarks({
        chapterId: chapterData.id,
        items: blocks.map((block) => {
          const line = Number.parseFloat(getComputedStyle(block.element).lineHeight)
          const base = {
            start: block.start,
            end: block.end,
            line: Number.isFinite(line) ? line : 0,
            text: block.element.textContent ?? '',
          }
          if (paged && viewer) {
            // Pages mode: where its first line is on the window, if that is
            // on the page shown. A paragraph split over two pages is marked
            // where it starts.
            const first = block.element.getClientRects()[0] ?? block.element.getBoundingClientRect()
            const column = pageColumn(viewer, first)
            const gutter = column.left - 40
            return {
              ...base,
              top: first.top,
              bottom: first.bottom,
              left: gutter >= 4 ? gutter : column.right - 14,
              visible: column.visible,
            }
          }
          const rect = block.element.getBoundingClientRect()
          return {
            ...base,
            top: rect.top - origin,
            bottom: rect.bottom - origin,
            left: 0,
            visible: true,
          }
        }),
      })
    }
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    observer?.observe(paged ? (pager.stageRef.current ?? wrap) : wrap)

    return () => {
      observer?.disconnect()
      paragraphElementsRef.current = new Map()
    }
  }, [chapterData, paragraphCommentsOn, paged, pagedKey, pager.viewerRef, pager.stageRef])

  const marks =
    paragraphCommentsOn && paragraphMarks?.chapterId === chapterData.id
      ? paragraphMarks.items
      : NO_MARKS

  /**
   * With a mouse, a paragraph nobody has commented on shows its marker only
   * while the pointer is over it, or over the margin beside it. On a touch
   * screen there is no hover, so every marker shows.
   */
  const canHover = useMediaQuery('(hover: hover) and (pointer: fine)')
  const [hoveredParagraph, setHoveredParagraph] = useState<number | null>(null)
  const onReaderPointer = useCallback(
    (event: React.MouseEvent) => {
      const wrap = proseWrapRef.current
      if (!wrap || !canHover || marks.length === 0) return
      const rect = (paged ? pager.viewerRef.current : null)?.getBoundingClientRect() ??
        wrap.getBoundingClientRect()
      const inside =
        event.clientX >= rect.left - MARKER_REACH_PX && event.clientX <= rect.right + 24
      // Pages mode measures its markers on the window, not from the prose.
      const y = paged ? event.clientY : event.clientY - rect.top
      // Half a paragraph gap either side, so the marker does not flicker
      // off between two paragraphs.
      const over = inside
        ? marks.find((mark) => y >= mark.top - 12 && y < mark.bottom + 12)
        : undefined
      setHoveredParagraph(over?.start ?? null)
    },
    [canHover, marks, paged, pager.viewerRef],
  )

  const openParagraph =
    panel?.kind === 'paragraph' && panel.chapterId === chapterData?.id ? panel.start : null

  const openParagraphComments = useCallback(
    (start: number) => {
      if (!chapterData) return
      window.getSelection()?.removeAllRanges()
      openPanel({ kind: 'paragraph', chapterId: chapterData.id, start })
    },
    [chapterData, openPanel],
  )

  /** The paragraph whose comments are open is marked, so it is clear which. */
  useEffect(() => {
    if (openParagraph === null) return
    const element = paragraphElementsRef.current.get(openParagraph)
    if (!element) return
    element.classList.add('is-commenting')
    return () => element.classList.remove('is-commenting')
  }, [openParagraph, marks])

  /**
   * Arriving by a link to a paragraph comment: open its paragraph and bring
   * it into view, once per navigation. Keyed on when the markers were placed
   * for this chapter rather than on the markers themselves, which are
   * re-measured as the text slides over and would cancel the scroll.
   */
  const marksPlacedFor = paragraphMarks?.chapterId ?? null
  const linkedFor = useRef<string | null>(null)
  useEffect(() => {
    const focus = paragraphSummary?.focus ?? null
    if (focus === null || !chapterData || marksPlacedFor !== chapterData.id) return
    if (linkedFor.current === location.key) return
    const element = paragraphElementsRef.current.get(focus)
    if (!element) return

    let settle: ReturnType<typeof setTimeout> | undefined
    const frame = requestAnimationFrame(() => {
      linkedFor.current = location.key
      openPanel({ kind: 'paragraph', chapterId: chapterData.id, start: focus })
      // After the text has slid over, which moves the paragraph.
      settle = setTimeout(
        () => (revealPaged ? revealPaged(element) : element.scrollIntoView({ block: 'center' })),
        260,
      )
    })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(settle)
    }
  }, [paragraphSummary, marksPlacedFor, chapterData, location.key, openPanel, revealPaged])

  /**
   * The top bar's height, for the side panel to dock below it. Measured
   * because the bar's height follows its contents.
   */
  const barRef = useRef<HTMLElement | null>(null)
  const [barHeight, setBarHeight] = useState(0)
  useEffect(() => {
    const bar = barRef.current
    if (!bar || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setBarHeight(bar.offsetHeight))
    observer.observe(bar)
    return () => observer.disconnect()
  }, [])

  /* Listen mode ------------------------------------------------------- */

  /**
   * The chapter read aloud by the browser's own speech, a block at a time,
   * with the block being read marked on the page and kept in view. Because
   * the page follows the narration, the reading-progress save follows it
   * too, and "continue reading" resumes where listening stopped.
   *
   * Needs no account: nothing leaves the browser.
   */
  const listenRate = (LISTEN_RATES as readonly number[]).includes(preferences.listenRate)
    ? preferences.listenRate
    : 1
  const narration = useNarration(listenRate, preferences.listenVoice)
  const narrator = narration.narrator
  const narrationStatus = narration.state.status
  const narrationIndex = narration.state.index

  /** Whether the player is open. Narration stops when it is closed. */
  const [listening, setListening] = useState(false)
  /** The block being read has been scrolled out of view by the reader. */
  const [away, setAway] = useState(false)
  const articleRef = useRef<HTMLElement | null>(null)
  /** The blocks being read, in the narrator's order. */
  const blocksRef = useRef<HTMLElement[]>([])

  /** Reads this chapter, from a block or from the first one on screen. */
  const startNarration = useCallback(
    (from: number | 'visible') => {
      if (!narrator) return
      const blocks = narrationBlocks(articleRef.current)
      blocksRef.current = blocks
      narrator.load(blocks.map((block) => block.textContent ?? ''))
      narrator.setWordListener((word) => paintSpokenWord(blocks, word))
      if (blocks.length === 0) return

      const { top, bottom } = readingViewport()
      setAway(false)
      const visible = paged
        ? // Pages mode: the first block that reaches the page being shown.
          Math.max(
            0,
            blocks.findIndex((block) => (pageOf(block, 'end') ?? 0) >= currentPage),
          )
        : firstVisibleBlock(blocks, top, bottom)
      narrator.play(from === 'visible' ? visible : from)
    },
    [narrator, paged, pageOf, currentPage],
  )

  const toggleNarration = useCallback(() => {
    if (!narrator) return
    if (narrationStatus === 'playing') narrator.pause()
    else if (narrationStatus === 'paused') narrator.resume()
    else startNarration('visible')
  }, [narrator, narrationStatus, startNarration])

  const closeListen = useCallback(() => {
    narrator?.stop()
    setListening(false)
  }, [narrator])

  /**
   * Lock-screen and media-key controls while listening: the browser's speech
   * has none of its own, so a silent track holds a media session
   * (`lib/media-session.ts`). Handlers go through a ref, so they always act on
   * the current narration rather than the one the session started with.
   */
  const sessionActions = useRef({ toggle: toggleNarration, close: closeListen })
  useEffect(() => {
    sessionActions.current = { toggle: toggleNarration, close: closeListen }
  }, [toggleNarration, closeListen])
  const listenSession = useRef<ListenSession | null>(null)
  const sessionTitle = chapter.data
    ? `Chapter ${chapter.data.number}: ${chapter.data.title}`
    : (story.data?.title ?? 'Scribe')
  const sessionAuthor = story.data ? storyAuthorName(story.data.author) : 'Scribe'
  const sessionAlbum = story.data?.title ?? 'Scribe'
  const sessionCover = story.data?.coverUrl ?? null
  const hasListenSession = listening && narrator !== null
  useEffect(() => {
    if (!hasListenSession || !narrator) return
    const started = startListenSession(
      {
        title: sessionTitle,
        artist: sessionAuthor,
        album: sessionAlbum,
        artwork: sessionCover ? [sessionCover] : [],
      },
      {
        // Not playing yet (or finished): the same as pressing play in the player.
        play: () => {
          if (narrator.getState().status !== 'playing') sessionActions.current.toggle()
        },
        pause: () => narrator.pause(),
        previous: () => narrator.skip(-1),
        next: () => narrator.skip(1),
        stop: () => sessionActions.current.close(),
      },
    )
    listenSession.current = started
    return () => {
      started?.end()
      listenSession.current = null
    }
    // A new chapter or story is a new track, updated below without a restart.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasListenSession, narrator])
  useEffect(() => {
    listenSession.current?.setDetails({
      title: sessionTitle,
      artist: sessionAuthor,
      album: sessionAlbum,
      artwork: sessionCover ? [sessionCover] : [],
    })
  }, [sessionTitle, sessionAuthor, sessionAlbum, sessionCover])
  useEffect(() => {
    if (narrationStatus === 'playing') listenSession.current?.setPlayback('playing')
    else if (narrationStatus === 'paused') listenSession.current?.setPlayback('paused')
  }, [narrationStatus, hasListenSession])

  /** Scrolls the block being read into the upper part of the window. */
  const followNarration = useCallback(
    (block: HTMLElement) => {
      if (paged) {
        // Pages mode: turn to the page the block starts on.
        pager.reveal(block, true)
        return
      }
      const { top, bottom } = readingViewport()
      const rect = block.getBoundingClientRect()
      window.scrollTo({
        top: window.scrollY + rect.top - top - (bottom - top) * 0.2,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `reveal` is stable
    [paged, pager.reveal],
  )

  /** Whether any of a block is on screen: in the window, or on the page shown. */
  const inView = useCallback(
    (block: HTMLElement): boolean => {
      if (!paged) return inReadingViewport(block)
      const first = pageOf(block)
      const last = pageOf(block, 'end')
      return first !== null && last !== null && first <= currentPage && currentPage <= last
    },
    [paged, pageOf, currentPage],
  )

  const narrating =
    listening && (narrationStatus === 'playing' || narrationStatus === 'paused')

  /**
   * Marks the block being read, and keeps it in view -- unless the reader has
   * scrolled away from it, in which case they are left where they are (with
   * a way back in the player). The page only moves once the narration nears
   * the bottom of the window, not on every paragraph.
   */
  const followedRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!narrating) {
      followedRef.current = null
      return
    }
    const block = blocksRef.current[narrationIndex]
    if (!block) return

    block.classList.add('is-narrating')

    const previous = followedRef.current
    followedRef.current = block
    if (previous !== block && (previous === null || inView(previous))) {
      if (paged) {
        // A page is either on screen or not: turn when the block is not on it.
        if (pageOf(block) !== currentPage) followNarration(block)
      } else {
        const { top, bottom } = readingViewport()
        const rect = block.getBoundingClientRect()
        const roomy = rect.top >= top && rect.bottom <= bottom - (bottom - top) * 0.15
        if (!roomy) followNarration(block)
      }
    }

    return () => block.classList.remove('is-narrating')
  }, [narrating, narrationIndex, followNarration, inView, paged, pageOf, currentPage])

  /** Notices the reader scrolling away from the narration, and back. */
  useEffect(() => {
    if (!narrating) return
    let timer: ReturnType<typeof setTimeout> | undefined
    // Debounced past a smooth scroll, which passes through "away" on its way.
    const check = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const block = blocksRef.current[narrationIndex]
        setAway(block ? !inView(block) : false)
      }, 250)
    }
    window.addEventListener('scroll', check, { passive: true })
    check()
    return () => {
      clearTimeout(timer)
      window.removeEventListener('scroll', check)
    }
  }, [narrating, narrationIndex, inView])

  /**
   * Another chapter is another text: whatever was being read stops. Turning
   * the page at the end of a chapter starts the next one again, below.
   */
  useEffect(() => {
    return () => {
      narrator?.stop()
      paintHighlights(SPOKEN_WORD, [])
      blocksRef.current = []
    }
  }, [chapterId, narrator])

  /** At the end of a chapter, a short pause, then on to the next one. */
  useEffect(() => {
    if (!listening || narrationStatus !== 'finished' || nextNumber === null) return
    const timer = setTimeout(() => {
      goToChapter(nextNumber, { listen: true })
    }, LISTEN_NEXT_CHAPTER_MS)
    return () => clearTimeout(timer)
  }, [listening, narrationStatus, nextNumber, goToChapter])

  /** Arriving from that page turn: read this chapter from the top, once. */
  const continuedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!listenNext || !chapterId || continuedFor.current === location.key) return
    const frame = requestAnimationFrame(() => {
      continuedFor.current = location.key
      setListening(true)
      startNarration(0)
    })
    return () => cancelAnimationFrame(frame)
  }, [listenNext, chapterId, location.key, startNarration])

  // Pages mode: the bar counts pages.
  const pageProgress = pager.pages > 1 ? pager.page / (pager.pages - 1) : 1

  // Scroll-linked reading progress.
  useEffect(() => {
    if (paged) return
    let frame = 0
    function onScroll() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const scrollable = document.body.scrollHeight - window.innerHeight
        setProgress(scrollable <= 0 ? 1 : Math.min(1, window.scrollY / scrollable))
      })
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScroll)
    }
  }, [chapterNumber, paged])

  /**
   * Turns one page. Past the last page comes the next chapter, and back from
   * the first the previous one, opened on its last page.
   */
  const { turn: turnWithin } = pager
  const turnPage = useCallback(
    (delta: 1 | -1) => {
      if (turnWithin(delta)) return
      if (delta === 1) goToChapter(nextNumber)
      else goToChapter(previousNumber, { lastPage: true })
    },
    [turnWithin, goToChapter, nextNumber, previousNumber],
  )

  // Keyboard navigation: arrows move chapters (pages, in Pages mode), F toggles focus mode.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      if (inDialog(event)) return

      if (paged && !event.defaultPrevented && !settingsOpen) {
        // Pages mode: the arrows, Page Up and Down and Space turn pages; past
        // either end, they turn to the next or the previous chapter. Space on
        // a button or a link is that control's own.
        const plain = !event.ctrlKey && !event.metaKey && !event.altKey
        const control = target && /^(BUTTON|A)$/.test(target.tagName)
        if (plain && (event.key === 'ArrowRight' || event.key === 'PageDown')) {
          event.preventDefault()
          turnPage(1)
          return
        }
        if (plain && (event.key === 'ArrowLeft' || event.key === 'PageUp')) {
          event.preventDefault()
          turnPage(-1)
          return
        }
        if (plain && event.key === ' ' && !control) {
          event.preventDefault()
          turnPage(event.shiftKey ? -1 : 1)
          return
        }
      }

      if (paged) {
        if (event.key.toLowerCase() === 'f') setFocusMode((current) => !current)
        else if (event.key === 'Escape') setFocusMode(false)
        return
      }

      if (event.key === 'ArrowRight') goToChapter(nextNumber)
      else if (event.key === 'ArrowLeft') goToChapter(previousNumber)
      else if (event.key.toLowerCase() === 'f') setFocusMode((current) => !current)
      else if (event.key === 'Escape') setFocusMode(false)
    }

    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [goToChapter, nextNumber, previousNumber, paged, settingsOpen, turnPage])

  /* Pages mode: taps and swipes ------------------------------------------ */

  const touchStart = useRef<{ x: number; y: number; at: number } | null>(null)
  /** A page being dragged with a finger: which way, and how far it has gone. */
  const dragging = useRef<{ direction: DragDirection; progress: number; velocity: number } | null>(null)
  const { goTo: pagerGoTo, pages: pagerPages } = pager
  const onPagesTouchStart = useCallback((event: React.TouchEvent) => {
    const touch = event.touches[0]
    dragging.current = null
    touchStart.current =
      event.touches.length === 1 && touch && !inDialog(event)
        ? { x: touch.clientX, y: touch.clientY, at: Date.now() }
        : null
  }, [])
  const onPagesTouchMove = useCallback(
    (event: React.TouchEvent<HTMLElement>) => {
      const start = touchStart.current
      const touch = event.touches[0]
      const viewer = event.currentTarget
      if (!start || !touch || prefersReducedMotion()) return
      const dx = touch.clientX - start.x
      const dy = touch.clientY - start.y
      let drag = dragging.current
      if (!drag) {
        const direction = startsDrag(dx, dy)
        // A turn to another chapter has no leaf to lift; the swipe does it on release.
        if (!direction || window.getSelection()?.toString()) return
        const target = currentPage + (direction === 'forward' ? 1 : -1)
        if (target < 0 || target >= pagerPages) return
        drag = { direction, progress: 0, velocity: 0 }
        dragging.current = drag
        viewer.style.transition = 'none'
        viewer.style.willChange = 'transform'
        viewer.style.transformOrigin = direction === 'forward' ? 'left center' : 'right center'
      }
      const progress = dragProgress(dx, viewer.clientWidth, drag.direction)
      const elapsed = Math.max(1, Date.now() - start.at)
      dragging.current = { direction: drag.direction, progress, velocity: Math.abs(dx) / elapsed }
      const angle = dragAngle(progress) * (drag.direction === 'forward' ? -1 : 1)
      viewer.style.transform = `perspective(1800px) rotateY(${angle}deg)`
      viewer.style.boxShadow = `${drag.direction === 'forward' ? 14 : -14}px 0 38px rgb(0 0 0 / ${(0.3 * Math.sin(progress * Math.PI)).toFixed(3)})`
    },
    [currentPage, pagerPages],
  )
  const onPagesTouchEnd = useCallback(
    (event: React.TouchEvent<HTMLElement>) => {
      const start = touchStart.current
      const touch = event.changedTouches[0]
      const drag = dragging.current
      const viewer = event.currentTarget
      touchStart.current = null
      dragging.current = null
      if (drag) {
        const commit = shouldCommit(drag.progress, drag.velocity)
        const reset = () => {
          viewer.style.transition = ''
          viewer.style.transform = ''
          viewer.style.boxShadow = ''
          viewer.style.willChange = ''
          viewer.style.transformOrigin = ''
        }
        viewer.style.transition = 'transform 180ms ease-out, box-shadow 180ms ease-out'
        if (commit) {
          const sign = drag.direction === 'forward' ? -1 : 1
          viewer.style.transform = `perspective(1800px) rotateY(${sign * 100}deg)`
          window.setTimeout(() => {
            reset()
            // The leaf is gone: show the next page without a second flip.
            pagerGoTo(currentPage + (drag.direction === 'forward' ? 1 : -1), false)
            viewer.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 180 })
          }, 190)
        } else {
          viewer.style.transform = ''
          viewer.style.boxShadow = ''
          window.setTimeout(reset, 190)
        }
        return
      }
      // A long press that selected text is not a swipe.
      if (!start || !touch || window.getSelection()?.toString()) return
      const direction = swipeDirection(touch.clientX - start.x, touch.clientY - start.y)
      if (direction) turnPage(direction === 'forward' ? 1 : -1)
    },
    [turnPage, pagerGoTo, currentPage],
  )
  const onPagesClick = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (event.detail > 1 || inDialog(event)) return
      const target = event.target as HTMLElement
      // Links, buttons, media controls and a passage with a note are theirs.
      if (target.closest('a, button, input, textarea, select, summary, audio, video, [role="button"]')) {
        return
      }
      // A selection, or the click that ends one, is not a turn.
      if (window.getSelection()?.toString()) return
      for (const range of rangesRef.current.values()) {
        if (rangeContainsPoint(range, event.clientX, event.clientY)) return
      }
      const box = event.currentTarget.getBoundingClientRect()
      const zone = tapZone(event.clientX - box.left, box.width)
      if (zone === 'forward') turnPage(1)
      else if (zone === 'back') turnPage(-1)
    },
    [turnPage],
  )

  if (story.status === 'error' || chapter.status === 'error') {
    return (
      <div className="reader" data-reading-theme={surface}>
        <div className="reader__error">
          <ErrorState
            title="We couldn't open that chapter"
            message={story.error ?? chapter.error}
            onRetry={() => {
              story.reload()
              chapter.reload()
            }}
          />
          <ButtonLink to={`/story/${slug}`}>Back to the story</ButtonLink>
        </div>
      </div>
    )
  }

  const data = story.data
  // An author reads their own chapters too, but may not like them.
  const isOwnStory = data !== null && data !== undefined && session?.user.id === data.author.id
  const current = chapter.data
  const hue = data?.genres[0]?.hue ?? 268
  const openHighlight =
    panel?.kind === 'note' && panel.chapterId === current?.id
      ? (myHighlights ?? []).find((highlight) => highlight.id === panel.id)
      : undefined
  /**
   * Quote cards are offered on published chapters of a listed story whose
   * author allows them. Only there does the card's link open for whoever
   * sees it -- and a beta reader's draft is not the reader's to share.
   */
  const quoteCardsOffered =
    data?.quoteCards === true &&
    data.status !== 'draft' &&
    current !== null &&
    current !== undefined &&
    current.publishedAt !== null

  /**
   * The chapter's comments: below the text in Scroll mode, and in the side
   * panel in Pages mode, where there is no "below the text".
   */
  const commentsSection = current ? (
              <section className="reader__comments" aria-label="Chapter comments">
                <header className="reader__comments-head">
                  <h2>Comments on this chapter</h2>
                  <p>Only what readers have said about chapter {current.number}.</p>
                </header>

                {signedIn ? (
                  <form className="reader__comment-form" onSubmit={postComment}>
                    <TextField
                      multiline
                      hideLabel
                      label="Add a comment on this chapter"
                      placeholder="Share what you thought — no spoilers past this chapter."
                      rows={3}
                      value={commentBody}
                      error={commentError}
                      maxLength={COMMENT_MAX_LENGTH}
                      disabled={posting}
                      onChange={(event) => {
                        setCommentBody(event.target.value)
                        setCommentError(undefined)
                      }}
                    />
                    <div className="reader__comment-actions">
                      <Button
                        variant="primary"
                        size="sm"
                        type="submit"
                        loading={posting}
                        startIcon={<Icon name="send" size="0.95em" />}
                      >
                        Post comment
                      </Button>
                    </div>
                  </form>
                ) : (
                  <SignInPrompt action="comment on this chapter" />
                )}

                {comments.status === 'error' ? (
                  <p className="reader__no-comments">{comments.error}</p>
                ) : comments.status === 'loading' ? (
                  <Skeleton height="5rem" radius="var(--radius-md)" />
                ) : (comments.data?.items.length ?? 0) === 0 ? (
                  <EmptyState
                    icon="comment"
                    size="sm"
                    title="No comments on this chapter yet"
                    description="Be the first to say something."
                  />
                ) : (
                  <ul className="reader__comment-list">
                    {comments.data?.items.map((comment) => (
                      <li key={comment.id}>
                        <Avatar user={comment.user} size="sm" />
                        <div className="reader__comment-body">
                          <p className="reader__comment-head">
                            <strong>{commentUserName(comment.user)}</strong>
                            <span>{formatRelative(comment.createdAt)}</span>
                          </p>
                          <p className="reader__comment-text">
                            {comment.content}
                          </p>

                          <div className="reader__comment-actions-row">
                            <LikeButton
                              subject="comment"
                              subjectId={comment.id}
                              likeCount={comment.likeCount}
                              likedByMe={comment.likedByMe}
                              noun="this comment"
                              readOnly={!signedIn}
                            />
                            {/*
                              The reply count is shown and not acted on: the
                              panel stays flat, and the link below is where a
                              conversation is had. A count with no way to open
                              it still tells a reader there is more there.
                            */}
                            {comment.replyCount > 0 ? (
                              <span className="reader__comment-replies">
                                <Icon name="comment" size="0.9em" />
                                {comment.replyCount}{' '}
                                {comment.replyCount === 1 ? 'reply' : 'replies'}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                {/*
                  Replies live on the story page. The panel deliberately stays
                  a flat, chapter-scoped list: a thread expanded mid-chapter
                  pushes the text the reader is in the middle of off-screen.
                */}
                <ButtonLink to={`/story/${slug}`} variant="ghost">
                  See all comments on the story page
                </ButtonLink>
              </section>
  ) : null

  /** The open panel, drawn; null when there is none, or it is not for this chapter. */
  let panelNode: ReactNode = null
  if (
    panel &&
    current &&
    storyId &&
    (live || (canHighlight && (panel.kind === 'highlights' || panel.kind === 'note')))
  ) {
    switch (panel.kind) {
      case 'explain':
        if (panel.chapterId === current.id) {
          panelNode = (
            <ExplainSheet
              key={`${panel.selection.start}:${panel.selection.end}`}
              chapterId={current.id}
              selection={panel.selection}
              onClose={closePanel}
            />
          )
        }
        break
      case 'ask':
        // Not keyed by chapter: turning the page with the panel open keeps
        // the conversation, and its range follows the chapter being read
        // until the reader picks one themselves.
        panelNode = (
          <AskBookSheet
            storyId={storyId}
            storySlug={slug}
            chapters={chapters.data ?? []}
            chapterNumber={current.number}
            onCite={() => {
              setPanel(null)
              window.scrollTo({ top: 0 })
            }}
            onClose={closePanel}
          />
        )
        break
      case 'highlights':
        panelNode = (
          <HighlightsSheet
            highlights={myHighlights}
            status={fetchedHighlights.status}
            error={fetchedHighlights.error}
            currentChapterId={current.id}
            onPick={pickHighlight}
            onRemove={(highlight) => {
              void removeHighlight(highlight.id).catch(() =>
                showToast({ tone: 'error', message: 'That highlight could not be removed.' }),
              )
            }}
            onRetry={fetchedHighlights.reload}
            onClose={closePanel}
          />
        )
        break
      case 'note':
        if (openHighlight) {
          panelNode = (
            <HighlightNoteSheet
              key={openHighlight.id}
              highlight={openHighlight}
              autoFocus={panel.autoFocus}
              onSave={(note) => saveNote(openHighlight.id, note)}
              onRemove={() => removeHighlight(openHighlight.id)}
              onQuoteCard={
                quoteCardsOffered
                  ? () => setQuoteCard({ highlight: openHighlight, open: true })
                  : undefined
              }
              onClose={closePanel}
            />
          )
        }
        break
      case 'feedback':
        if (betaRead) {
          panelNode = (
            <BetaFeedbackSheet
              key={current.id}
              storyId={storyId}
              chapterId={current.id}
              chapterNumber={current.number}
              authorName={data ? storyAuthorName(data.author) : 'the author'}
              passage={panel.chapterId === current.id ? panel.passage : null}
              onClearPassage={clearFeedbackPassage}
              onClose={closePanel}
            />
          )
        }
        break
      case 'paragraph': {
        const start = panel.start
        if (panel.chapterId === current.id && paragraphCommentsOn) {
          panelNode = (
            <ParagraphCommentsPanel
              key={`${current.id}:${start}`}
              storyId={storyId}
              chapterId={current.id}
              paragraph={start}
              quote={marks.find((mark) => mark.start === start)?.text ?? ''}
              signedIn={signedIn}
              viewerId={session?.user.id ?? null}
              onCountChange={(delta) => changeParagraphCount(start, delta)}
              onCountsStale={paragraphFetch.reload}
              onClose={closePanel}
            />
          )
        }
        break
      }
    }
  }

  // Pages mode: the comments take the side panel, when no other panel has it.
  if (paged && showComments && panelNode === null && current && live && !betaUnpublished) {
    panelNode = (
      <ReaderPanel
        label="Chapter comments"
        icon="comment"
        title="Comments"
        onClose={() => setShowComments(false)}
      >
        <div className="explain-sheet__body">{commentsSection}</div>
      </ReaderPanel>
    )
  }

  /**
   * The listen bar keeps the bottom of the window; while a panel is open it
   * steps aside -- the narration carries on -- and comes back when it closes.
   */
  const otherSheetOpen = panelNode !== null
  /** The paragraph a selection starts in, for the selection menu's Comment. */
  const selectionParagraph = selection
    ? marks.find((mark) => selection.start >= mark.start && selection.start <= mark.end)
    : undefined
  const chosenVoice = narration.voices.some(
    (voice) => voice.voiceURI === preferences.listenVoice,
  )
    ? preferences.listenVoice
    : null

  return (
    <div
      className={cn(
        'reader',
        focusMode && 'is-focus',
        listening && 'is-listening',
        paged && 'is-paged',
        otherSheetOpen && 'has-panel',
      )}
      style={{ '--reader-bar-height': `${barHeight}px` } as CSSProperties}
      data-reading-theme={surface}
      data-font-size={preferences.fontSize}
      data-width={preferences.width}
    >
      {/* Reading progress ---------------------------------------------- */}
      <div
        className="reader__progress"
        role="progressbar"
        aria-label="Reading progress in this chapter"
        aria-valuenow={Math.round(progress * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <span style={{ transform: `scaleX(${paged ? pageProgress : progress})` }} />
      </div>

      {/* Top bar -------------------------------------------------------- */}
      <header className="reader__bar" ref={barRef}>
        <Link className="reader__back" to={`/story/${slug}`}>
          <Icon name="chevron-left" size="1.1rem" />
          <span className="reader__back-text">
            {data?.title ?? 'Back'}
          </span>
        </Link>

        <div className="reader__bar-actions" data-tour="reading-controls">
          {signedIn ? (
            <Button
              variant="ghost"
              iconOnly
              aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark this chapter'}
              aria-pressed={bookmarked}
              className={cn('reader__bookmark', bookmarked && 'is-on')}
              onClick={() => {
                setBookmarked((current) => !current)
                showToast({
                  message: bookmarked ? 'Bookmark removed.' : 'Bookmarked — find it in your library.',
                })
              }}
              startIcon={<Icon name={bookmarked ? 'bookmark-filled' : 'bookmark'} size="1.1rem" />}
            />
          ) : null}

          {signedIn && storyId && canHighlight ? (
            <Button
              variant="ghost"
              iconOnly
              aria-label="Your highlights"
              title="Your highlights"
              aria-pressed={panel?.kind === 'highlights'}
              onClick={() =>
                panel?.kind === 'highlights' ? closePanel() : openPanel({ kind: 'highlights' })
              }
              startIcon={<Icon name="highlight" size="1.1rem" />}
            />
          ) : null}

          {/*
            Only once the chapter list has arrived: the sheet's range picker
            is built from it, and a story with nothing readable has nothing
            to ask about.
          */}
          {signedIn && storyId && live && chapters.status === 'ready' && total > 0 && !betaDraftStory ? (
            <Button
              variant="ghost"
              iconOnly
              aria-label="Ask this book"
              title="Ask this book"
              aria-pressed={panel?.kind === 'ask'}
              onClick={() =>
                panel?.kind === 'ask' ? closePanel() : openPanel({ kind: 'ask' })
              }
              startIcon={<Icon name="sparkle" size="1.1rem" />}
            />
          ) : null}

          {betaRead && storyId && live ? (
            <Button
              variant="ghost"
              iconOnly
              aria-label="Feedback for the author"
              title="Feedback for the author"
              aria-pressed={panel?.kind === 'feedback'}
              onClick={() => (panel?.kind === 'feedback' ? closePanel() : openFeedback(null))}
              startIcon={<Icon name="pen" size="1.1rem" />}
            />
          ) : null}

          {narrator ? (
            <Button
              variant="ghost"
              iconOnly
              aria-label={listening ? 'Stop listening' : 'Listen to this chapter'}
              title={listening ? 'Stop listening' : 'Listen to this chapter'}
              aria-pressed={listening}
              disabled={!current}
              onClick={() => {
                // Stepped aside for a panel counts as closed: bring it back.
                if (listening && !otherSheetOpen) {
                  closeListen()
                  return
                }
                setPanel(null)
                setSelection(null)
                setListening(true)
                if (!narrating) startNarration('visible')
              }}
              startIcon={<Icon name="headphones" size="1.1rem" />}
            />
          ) : null}

          {/* Renders nothing signed out, or for a draft. */}
          {data ? (
            <SaveOfflineButton story={data} iconOnly variant="ghost" size="md" iconSize="1.1rem" />
          ) : null}

          <Button
            variant="ghost"
            iconOnly
            aria-label="Reading settings"
            onClick={() => setSettingsOpen(true)}
            startIcon={<Icon name="text-size" size="1.1rem" />}
          />

          <Button
            variant="ghost"
            iconOnly
            aria-label={focusMode ? 'Exit distraction-free mode' : 'Distraction-free mode'}
            aria-pressed={focusMode}
            onClick={() => setFocusMode((current) => !current)}
            startIcon={<Icon name="maximize" size="1.1rem" />}
          />
        </div>
      </header>

      {/* Chapter -------------------------------------------------------- */}
      <main
        className={cn('reader__main', paged && 'is-paged')}
        id="main"
        onMouseMove={onReaderPointer}
        onMouseLeave={() => setHoveredParagraph(null)}
      >
        {chapter.status === 'loading' || !current ? (
          <div className="reader__article">
            <Skeleton width="40%" height="1rem" />
            <Skeleton width="80%" height="2rem" />
            {Array.from({ length: 10 }, (_, index) => (
              <Skeleton key={index} width={index % 3 === 2 ? '70%' : '100%'} height="0.9rem" />
            ))}
          </div>
        ) : (
          <>
          {/*
            Pages mode: the stage is the room, the window is one page (or a
            spread) of it, and the article is laid out in columns inside. In
            Scroll mode both are `display: contents` and change nothing.
          */}
          <div className="reader__stage" ref={pagerStageRef}>
          <div
            className="reader__pages"
            ref={pagerViewerRef}
            onClick={paged ? onPagesClick : undefined}
            onTouchStart={paged ? onPagesTouchStart : undefined}
            onTouchMove={paged ? onPagesTouchMove : undefined}
            onTouchEnd={paged ? onPagesTouchEnd : undefined}
            onTouchCancel={paged ? onPagesTouchEnd : undefined}
          >
          <article className="reader__article" ref={articleRef}>
            {/*
              The returning reader's catch-up, above chapter two and later.
              Renders nothing when there is no previous chapter they can open,
              and never calls a model until they ask it to.
            */}
            {signedIn && live && !betaDraftStory ? (
              <RecapCard
                key={`${slug}:${current.number}`}
                storyKey={slug}
                chapterNumber={current.number}
              />
            ) : null}

            {betaUnpublished ? (
              <div className="reader__beta" role="note">
                <span className="reader__beta-label">
                  <Icon name="lock" size="0.95em" />
                  Beta read
                </span>
                <span>
                  {betaDraftStory ? 'This story is' : 'This chapter is'} not
                  published yet. Your feedback goes only to{' '}
                  {data ? storyAuthorName(data.author) : 'the author'}.
                </span>
                {live ? (
                  <button
                    type="button"
                    className="reader__beta-action"
                    onClick={() => openFeedback(null)}
                  >
                    Leave feedback
                  </button>
                ) : null}
              </div>
            ) : null}

            <p className="reader__eyebrow">
              Chapter {current.number}
              {total > 0 ? ` of ${total}` : ''} ·{' '}
              {readingMinutes(current.wordCount)} min read
              {fromCopy ? ' · Offline copy' : ''}
            </p>
            <h1 className="reader__title">{current.title}</h1>
            <p className="reader__byline">
              {data ? storyAuthorName(data.author) : ''}
              {current.publishedAt ? ` · ${formatRelative(current.publishedAt)}` : ''}
            </p>

            {/*
              Prose and attachments interleaved, in the order the chapter's
              own text puts them: an attachment sits where the author placed
              it, and one they never placed follows the text. See
              `lib/chapter-media.ts`.

              Through the same renderer as the editor's preview, so the
              headings and emphasis an author formats with are the ones their
              readers get. See `lib/chapter-markdown.tsx`.
            */}
            <div
              className={cn('reader__prose-wrap', paragraphCommentsOn && 'has-paragraph-comments')}
              ref={proseWrapRef}
            >
              <div
                className="reader__prose"
                ref={proseRef}
                onMouseUp={onSelect}
                onTouchEnd={onSelect}
                onClick={onProseClick}
              >
                {renderChapter(
                  current.content,
                  savedMedia.size === 0
                    ? current.multimedia
                    : current.multimedia.map((item) => {
                        const kept = savedMedia.get(item.url)
                        return kept ? { ...item, url: kept } : item
                      }),
                  hue,
                )}
              </div>

              {/*
                Beside each highlight with a note. Outside the prose element,
                so a selection or the highlight index never reads them.
              */}
              {marginNotes.map((marker) => (
                <button
                  key={marker.id}
                  type="button"
                  className={cn('reader__margin-note', paged && 'is-paged')}
                  style={{
                    top: `${marker.top}px`,
                    ...(marker.left === undefined ? {} : { left: `${marker.left}px` }),
                  }}
                  aria-label="Open your note on this passage"
                  title="Your note"
                  onClick={() => openNote(marker.id, { scroll: false })}
                >
                  <Icon name="comment" size="0.85rem" />
                </button>
              ))}

              {/*
                Beside each paragraph, the way into its public comments, and
                how many there are. Outside the prose element for the reason
                the margin notes are.
              */}
              {marks.map((mark) => {
                if (!mark.visible) return null
                const count = paragraphCounts.get(mark.start) ?? 0
                const active = openParagraph === mark.start
                if (canHover && count === 0 && !active && hoveredParagraph !== mark.start) {
                  return null
                }
                const label =
                  count === 0
                    ? 'Comment on this paragraph'
                    : `${count === 1 ? '1 comment' : `${formatCount(count)} comments`} on this paragraph`

                return (
                  <button
                    key={mark.start}
                    type="button"
                    className={cn(
                      'reader__paragraph-comment',
                      paged && 'is-paged',
                      count > 0 && 'has-comments',
                      active && 'is-active',
                    )}
                    style={
                      {
                        top: `${mark.top}px`,
                        ...(paged ? { left: `${mark.left}px` } : {}),
                        ...(mark.line > 0 ? { '--pc-line': `${mark.line}px` } : {}),
                      } as CSSProperties
                    }
                    aria-label={label}
                    title={label}
                    aria-expanded={active}
                    onClick={() => (active ? closePanel() : openParagraphComments(mark.start))}
                  >
                    <Icon name="comment" size="0.9rem" />
                    {count > 0 ? <span>{formatCount(count)}</span> : null}
                  </button>
                )
              })}
            </div>

            {/*
              The offer, then the panel. Two steps rather than one because a
              reader selects text for all sorts of reasons — to copy it, to
              keep their place, by accident — and opening a panel on every
              highlight would be a model call nobody asked for.
            */}
            {selection ? (
              <div
                className="selection-menu"
                role="group"
                aria-label="Selected passage"
                style={{
                  top: `${anchorPoint.top}px`,
                  left: `${anchorPoint.left}px`,
                }}
              >
                {/*
                  Only once the reader's highlights have loaded: the new one
                  is added to that list, and adding it to nothing would hide
                  the rest until the next visit.
                */}
                {fetchedHighlights.status === 'ready' ? (
                  <button
                    type="button"
                    className="selection-menu__action"
                    disabled={highlighting}
                    onClick={() => void highlightSelection()}
                  >
                    <Icon name="highlight" size="0.9em" />
                    Highlight
                  </button>
                ) : null}
                {betaRead && live ? (
                  <button
                    type="button"
                    className="selection-menu__action"
                    onClick={() => openFeedback(selection)}
                  >
                    <Icon name="pen" size="0.9em" />
                    Feedback
                  </button>
                ) : null}
                {/*
                  The keyboard's way to a paragraph's comments, and the
                  only way to one nobody has commented on yet: with a mouse,
                  that paragraph's marker shows only on hover.
                */}
                {selectionParagraph && live ? (
                  <button
                    type="button"
                    className="selection-menu__action"
                    onClick={() => openParagraphComments(selectionParagraph.start)}
                  >
                    <Icon name="comment" size="0.9em" />
                    Comment
                  </button>
                ) : null}
                {live ? (
                  <button
                    type="button"
                    className="selection-menu__action"
                    onClick={() =>
                      openPanel({ kind: 'explain', chapterId: current.id, selection })
                    }
                  >
                    <Icon name="sparkle" size="0.9em" />
                    Ask about this
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* Chapter footer ------------------------------------------- */}
            <footer className="reader__footer">
              {live ? (
                <div className="reader__reactions">
                  {/*
                    A like on the chapter just read, not on the story: the button
                    is at the end of one chapter, and that is what "I liked this"
                    said here is about. See `engagement.ChapterLike` in the
                    contract.
                  */}
                  <LikeButton
                    subject="chapter"
                    subjectId={current.id}
                    likeCount={current.likeCount}
                    likedByMe={current.likedByMe}
                    variant="pill"
                    noun="this chapter"
                    readOnly={isOwnStory || !signedIn || betaUnpublished}
                  />

                  {/*
                    Comments are public, so they stay closed on a chapter that is
                    not: a beta reader has the feedback sheet instead.
                  */}
                  {betaUnpublished ? null : (
                    <button
                      type="button"
                      className={cn(
                        'reader__toggle',
                        showComments && 'is-open',
                      )}
                      aria-expanded={showComments}
                      onClick={() => {
                        if (paged && !showComments) setPanel(null)
                        setShowComments((open) => !open)
                      }}
                    >
                      <Icon name="comment" size="1em" />
                      <span>
                        {commentTotal === null
                          ? 'Comments'
                          : commentTotal === 1
                            ? '1 comment'
                            : `${formatCount(commentTotal)} comments`}
                      </span>
                    </button>
                  )}

                  <ReportMenu
                    targetType="CHAPTER"
                    targetId={current.id}
                    noun="chapter"
                    hidden={!signedIn || isOwnStory || betaUnpublished}
                  />
                </div>
              ) : (
                <p className="reader__offline" role="note">
                  <Icon name="cloud-off" size="1.1em" />
                  <span>
                    {online
                      ? "Scribe can't be reached, so this is your offline copy."
                      : "You're offline."}{' '}
                    {signedIn
                      ? 'Highlights and notes you make are kept on this device and sent when you reconnect. Comments, likes and Ask this book come back when you reconnect.'
                      : 'Comments and likes come back when you reconnect.'}
                    {current.multimedia.some(
                      (item) => item.type !== 'LINK' && !savedMedia.has(item.url),
                    )
                      ? ' Some pictures, audio or video in this chapter were not saved and may not load.'
                      : ''}
                  </span>
                </p>
              )}

              <nav
                className="reader__pager"
                aria-label="Chapter navigation"
                data-tour="chapter-navigation"
              >
                <Button
                  disabled={previousNumber === null}
                  onClick={() => goToChapter(previousNumber)}
                  startIcon={<Icon name="chevron-left" size="1em" />}
                >
                  Previous
                </Button>

                {/*
                  Only once the list has actually arrived. An empty `options`
                  is indistinguishable from "this story has one chapter", so a
                  failed or in-flight request used to leave a picker that
                  silently offered nowhere to go. Previous and Next come from
                  the chapter itself and keep working either way, so omitting
                  this is a degradation rather than a dead end.
                */}
                {chapters.status === 'ready' && (chapters.data?.length ?? 0) > 1 ? (
                  <Select
                    label="Jump to chapter"
                    hideLabel
                    size="sm"
                    value={String(chapterNumber)}
                    options={(chapters.data ?? []).map((item) => ({
                      value: String(item.number),
                      label: `${item.number}. ${item.title}`,
                    }))}
                    onChange={(value) => goToChapter(Number(value))}
                  />
                ) : null}

                <Button
                  variant="primary"
                  disabled={nextNumber === null}
                  onClick={() => goToChapter(nextNumber)}
                  endIcon={<Icon name="chevron-right" size="1em" />}
                >
                  Next chapter
                </Button>
              </nav>

              <p className="reader__hint">
                {paged
                  ? 'Tip: use ← and → to turn pages, and F for distraction-free reading.'
                  : 'Tip: use ← and → to move between chapters, and F for distraction-free reading.'}
              </p>
            </footer>

            {/* Comments ------------------------------------------------- */}
            {!paged && showComments && !betaUnpublished && live ? commentsSection : null}
          </article>
          </div>
          </div>
          {paged ? (
            <div className="reader__page-foot">
              <span aria-hidden="true">{pageLabelText}</span>
              {/* Said once per turn, not on every layout. */}
              <span className="visually-hidden" role="status" aria-live="polite">
                Page {pageLabelText}
              </span>
            </div>
          ) : null}
          </>
        )}
      </main>

      {/* The side panel ------------------------------------------------- */}
      {panelNode}

      {/* Listen mode ---------------------------------------------------- */}
      {listening && narrator && !otherSheetOpen ? (
        <ListenBar
          state={narration.state}
          rate={listenRate}
          onRate={(listenRate) => update({ listenRate })}
          voices={narration.voices}
          voice={chosenVoice}
          onVoice={(listenVoice) => update({ listenVoice })}
          onToggle={toggleNarration}
          onSkip={(delta) => narrator.skip(delta)}
          away={away}
          onFollow={() => {
            const block = blocksRef.current[narrationIndex]
            if (block) followNarration(block)
          }}
          hasNextChapter={nextNumber !== null}
          onClose={closeListen}
        />
      ) : null}

      {/* Quote card ----------------------------------------------------- */}
      {data && quoteCard ? (
        <QuoteCardDialog
          open={quoteCard.open}
          highlight={quoteCard.highlight}
          story={data}
          onClose={closeQuoteCard}
        />
      ) : null}

      {/* Settings ------------------------------------------------------- */}
      <Dialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title="Reading settings"
        description="These apply everywhere you read on Scribe."
        size="sm"
      >
        <div className="reader-settings">
          <div className="reader-settings__group">
            <p className="reader-settings__label">Theme</p>
            <SegmentedControl
              label="Reading theme"
              value={preferences.theme}
              onChange={(theme) => update({ theme })}
              items={READING_THEMES.map((theme) => ({
                value: theme,
                label: READING_THEME_LABELS[theme],
              }))}
            />
          </div>

          <div className="reader-settings__group">
            <p className="reader-settings__label">Layout</p>
            <SegmentedControl
              label="Reading layout"
              value={preferences.layout}
              onChange={(layout) => update({ layout })}
              items={READING_LAYOUTS.map((layout) => ({
                value: layout,
                label: READING_LAYOUT_LABELS[layout],
              }))}
            />
          </div>

          <div className="reader-settings__group">
            <p className="reader-settings__label">Font size</p>
            <SegmentedControl
              label="Font size"
              value={preferences.fontSize}
              onChange={(fontSize) => update({ fontSize })}
              items={FONT_SIZES.map((size) => ({
                value: size,
                label: FONT_SIZE_LABELS[size],
              }))}
            />
          </div>

          <div className="reader-settings__group">
            <p className="reader-settings__label">Reading width</p>
            <SegmentedControl
              label="Reading width"
              value={preferences.width}
              onChange={(width) => update({ width })}
              items={READING_WIDTHS.map((width) => ({
                value: width,
                label: READING_WIDTH_LABELS[width],
              }))}
            />
          </div>

          <Switch
            checked={preferences.autoplayMultimedia}
            onChange={(autoplayMultimedia) => update({ autoplayMultimedia })}
            label="Autoplay chapter audio and video"
            description="Off by default so a chapter never makes noise unexpectedly."
          />
        </div>
      </Dialog>
    </div>
  )
}
