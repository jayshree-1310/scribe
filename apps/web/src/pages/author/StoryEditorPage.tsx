import { useEffect, useRef, useState } from 'react'
import { useBlocker, useNavigate, useParams } from 'react-router-dom'
import { useAsync } from '../../hooks/useAsync'
import { useDebouncedValue } from '../../hooks/useDebouncedValue'
import { cn } from '../../lib/cn'
import { useToast } from '../../lib/toast'
import { ApiError } from '../../lib/api-client'
import { formatCount, formatDayAndTime, formatFileSize, formatMonthDay, readingMinutes } from '../../lib/format'
import {
  insertMediaToken,
  mediaToken,
  removeMediaToken,
} from '../../lib/chapter-media'
import * as storiesApi from '../../data/stories-api'
import * as authoringApi from '../../data/authoring-api'
import type { AuthoredMedia } from '../../data/authoring-api'
import { ChapterHistoryDialog } from './ChapterHistoryDialog'
import { ScheduleChapterDialog } from './ScheduleChapterDialog'
import {
  ACCEPTED_IMAGE_TYPES,
  ACCEPTED_MEDIA_TYPES,
  MAX_IMAGE_BYTES,
  MAX_MEDIA_BYTES,
  uploadMedia,
} from '../../data/uploads-api'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { SelectableChip, StatusBadge } from '../../components/ui/Chip'
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog'
import {
  DropdownMenu,
  MenuItem,
  MenuSeparator,
} from '../../components/ui/DropdownMenu'
import { Icon, type IconName } from '../../components/ui/Icon'
import { Switch } from '../../components/ui/Checkbox'
import { SegmentedControl } from '../../components/ui/Tabs'
import { TextField } from '../../components/ui/TextField'
import { InlineNotice } from '../../components/ui/States'
import { Skeleton } from '../../components/ui/Skeleton'
import { ErrorState } from '../../components/ui/States'
import { CoverField } from '../../components/story/CoverField'
import { AssistPanel, type AssistRequest } from '../../components/ai/AssistPanel'
import { ASSIST_MENU } from '../../components/ai/assist-actions'
import { getStoryContinuity, type AssistAction, type EditProposal } from '../../data/ai-api'
import { ContinuityPanel } from '../../components/ai/ContinuityPanel'
import { StoryAssistant, type ProposalOutcome } from '../../components/ai/StoryAssistant'
import { countWords, renderChapter } from '../../lib/chapter-markdown'
import '../pages.css'
import './author.css'

/**
 * A chapter as the editor holds it.
 *
 * `key` is local and stable for the life of the tab, so React and the active
 * selection survive the chapter gaining a server `id` on its first save.
 * `dirty` is per chapter: a save then sends only what changed rather than
 * rewriting every body on every keystroke's debounce.
 */
interface DraftChapter {
  key: string
  id: string | null
  title: string
  body: string
  published: boolean
  /** When a draft is set to go live by itself, or null. */
  scheduledAt: string | null
  dirty: boolean
  /**
   * Attachments as they stand on the server. Unlike the prose these are never
   * dirty: attaching and detaching are their own requests, because a file
   * cannot be held in a debounced autosave.
   */
  media: AuthoredMedia[]
}

let localKeys = 0

function blankChapter(number: number): DraftChapter {
  localKeys += 1
  return {
    key: `local-${localKeys}`,
    id: null,
    title: `Chapter ${number}`,
    body: '',
    published: false,
    scheduledAt: null,
    dirty: true,
    media: [],
  }
}

interface ToolbarButton {
  icon: IconName
  label: string
  /** Wraps the selection, or inserts at the caret when nothing is selected. */
  wrap?: [string, string]
  prefix?: string
}

const TOOLBAR: ToolbarButton[] = [
  { icon: 'type', label: 'Heading', prefix: '# ' },
  { icon: 'text-size', label: 'Subheading', prefix: '## ' },
  { icon: 'pen', label: 'Bold', wrap: ['**', '**'] },
  { icon: 'quote', label: 'Italic', wrap: ['*', '*'] },
  { icon: 'list', label: 'Bullet list', prefix: '- ' },
  { icon: 'columns', label: 'Block quote', prefix: '> ' },
]

/** The attachment types an author can upload. `LINK` is not a file. */
type MediaKind = Extract<AuthoredMedia['type'], 'IMAGE' | 'AUDIO' | 'VIDEO'>

const MEDIA_KINDS: ReadonlyArray<{ kind: MediaKind; icon: IconName; label: string }> = [
  { kind: 'IMAGE', icon: 'image', label: 'Image' },
  { kind: 'AUDIO', icon: 'audio', label: 'Audio' },
  { kind: 'VIDEO', icon: 'video', label: 'Video' },
]

/**
 * What the file picker offers for each kind.
 *
 * A filter, not a rule: the API decides an attachment's type from the file's
 * signature, so a video dragged onto the audio tab is attached as a video
 * rather than refused. The picker is here to save the author scrolling past
 * every file on their disk.
 */
const MEDIA_ACCEPT: Record<MediaKind, string> = {
  IMAGE: ACCEPTED_IMAGE_TYPES.join(','),
  AUDIO: ACCEPTED_MEDIA_TYPES.filter((type) => type.startsWith('audio/')).join(','),
  VIDEO: ACCEPTED_MEDIA_TYPES.filter((type) => type.startsWith('video/')).join(','),
}

/** The icon each attachment type is listed with. */
const MEDIA_ICONS: Record<AuthoredMedia['type'], IconName> = {
  IMAGE: 'image',
  AUDIO: 'audio',
  VIDEO: 'video',
  LINK: 'link',
}

/** The API's cap for each kind, checked here so an oversize file costs no upload. */
const MEDIA_CAP: Record<MediaKind, number> = {
  IMAGE: MAX_IMAGE_BYTES,
  AUDIO: MAX_MEDIA_BYTES,
  VIDEO: MAX_MEDIA_BYTES,
}

/** How long typing has to settle before a draft is saved. */
const AUTOSAVE_MS = 1500

function messageFor(cause: unknown, fallback: string): string {
  return cause instanceof ApiError ? cause.message : fallback
}

export function StoryEditorPage() {
  const { slug } = useParams()
  const isNew = !slug || slug === 'new'
  const navigate = useNavigate()
  const { showToast } = useToast()

  /**
   * Story and chapters in one pass. The story comes from the public endpoint
   * because that is what resolves a slug; the chapters come from the authoring
   * endpoint because the editor needs the prose, which the reader's chapter
   * list deliberately omits.
   */
  const loaded = useAsync(async () => {
    if (isNew || !slug) return null

    const story = await storiesApi.getStory(slug)
    const chapters = await authoringApi.listMyChapters(story.id)
    return { story, chapters }
  }, [slug])

  // Genres are real rows in `content.Genre`, served with story counts.
  const genres = useAsync(() => storiesApi.getGenres(), [])

  /* Story metadata ---------------------------------------------------- */
  const [storyId, setStoryId] = useState<string | null>(null)
  const [listed, setListed] = useState(false)
  const [title, setTitle] = useState('')
  const [synopsis, setSynopsis] = useState('')
  const [genreIds, setGenreIds] = useState<string[]>([])
  const [kidsAppropriate, setKidsAppropriate] = useState(false)
  const [isCompleted, setIsCompleted] = useState(false)
  const [quoteCards, setQuoteCards] = useState(true)
  const [coverUrl, setCoverUrl] = useState<string | null>(null)

  /* Chapters ---------------------------------------------------------- */
  const [chapters, setChapters] = useState<DraftChapter[]>([blankChapter(1)])
  const [activeKey, setActiveKey] = useState<string>(() => chapters[0]!.key)
  const [orderDirty, setOrderDirty] = useState(false)
  /**
   * The drag in progress: which row was picked up, and which one the pointer
   * is over. One piece of state rather than two, so a row can never be shown
   * as a drop target while nothing is being dragged.
   */
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null)
  const [mode, setMode] = useState<'write' | 'preview'>('write')

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [mediaOpen, setMediaOpen] = useState(false)
  const [mediaKind, setMediaKind] = useState<MediaKind>('IMAGE')
  const [mediaFile, setMediaFile] = useState<File | null>(null)
  /**
   * Where in the prose the attachment goes: the caret as it stood when the
   * dialog was opened. Captured then rather than read on attach, because by
   * then focus has been in the dialog and the author may have scrolled.
   */
  const [mediaAt, setMediaAt] = useState(0)
  const [mediaBusy, setMediaBusy] = useState(false)
  const [detaching, setDetaching] = useState<string | null>(null)
  const [dropping, setDropping] = useState(false)
  const [confirmPublish, setConfirmPublish] = useState(false)

  /**
   * The suggestion on screen, if any, plus where it would go. Null whenever
   * the assistant is closed — and nothing in the draft depends on it, because
   * a suggestion is not applied until `acceptAssist`.
   */
  const [assisting, setAssisting] = useState<
    (AssistRequest & { id: number; start: number; end: number; replaced: string }) | null
  >(null)
  /** Keys the panel, so every ask — even the same action twice — starts fresh. */
  const assistCount = useRef(0)

  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const mediaInputRef = useRef<HTMLInputElement>(null)
  const chapterListRef = useRef<HTMLOListElement>(null)
  const active = chapters.find((chapter) => chapter.key === activeKey) ?? chapters[0]!

  /**
   * Open continuity warnings per chapter, for the chapter list. Re-read when
   * the author moves between chapters rather than on every autosave: a check
   * lands a quiet minute after the last save, so a read per save would mostly
   * re-read nothing new. Absent while loading or on failure, which reads as
   * no marks — the panel under the chapter is the authority.
   */
  const continuity = useAsync(
    () => (storyId ? getStoryContinuity(storyId) : Promise.resolve(null)),
    [storyId, activeKey],
  )
  const warningsByChapter = new Map(
    continuity.status === 'ready' && continuity.data
      ? continuity.data.chapters.map((entry) => [entry.chapterId, entry.findings])
      : [],
  )

  /**
   * The chapter list scrolls once a story runs long, so a chapter picked from
   * anywhere but the list itself — a freshly added one, or one moved past the
   * edge — has to be brought back into view.
   */
  useEffect(() => {
    chapterListRef.current
      ?.querySelector('.is-active')
      ?.scrollIntoView({ block: 'nearest' })
  }, [activeKey, chapters])

  /**
   * Seed the form from the loaded story.
   *
   * During render rather than in an effect — the pattern React recommends for
   * state derived from a changing input, and the one `useAsync` itself uses.
   * Story and chapters arrive from the same request, so one flag covers both
   * and the form can never show half of a story.
   */
  const [seededId, setSeededId] = useState<string | null>(null)
  if (loaded.data && seededId !== loaded.data.story.id) {
    const { story, chapters: loadedChapters } = loaded.data

    const seeded: DraftChapter[] =
      loadedChapters.length > 0
        ? loadedChapters.map((chapter) => ({
            key: `server-${chapter.id}`,
            id: chapter.id,
            title: chapter.title,
            body: chapter.content,
            published: chapter.publishedAt !== null,
            scheduledAt: chapter.scheduledAt,
            dirty: false,
            media: chapter.multimedia,
          }))
        : [blankChapter(1)]

    setSeededId(story.id)
    setStoryId(story.id)
    setListed(story.listedAt !== null)
    setTitle(story.title)
    setSynopsis(story.description ?? '')
    setGenreIds(story.genres.map((genre) => genre.id))
    setKidsAppropriate(story.kidsAppropriate)
    setIsCompleted(story.isCompleted)
    setQuoteCards(story.quoteCards)
    setCoverUrl(story.coverUrl)
    setChapters(seeded)
    setActiveKey(seeded[0]!.key)
    setOrderDirty(false)
    setDirty(false)
  }

  function patchChapter(key: string, patch: Partial<DraftChapter>) {
    setChapters((current) =>
      current.map((chapter) =>
        chapter.key === key ? { ...chapter, ...patch, dirty: true } : chapter,
      ),
    )
    setDirty(true)
  }

  /* Saving ------------------------------------------------------------- */

  /**
   * Pushes the whole form to the API.
   *
   * Returns the story's id and the chapters as they now stand on the server —
   * a caller that has just created a chapter needs its new id, and the state
   * it can read is a render behind.
   *
   * One pipeline for autosave, "Save draft" and publish, so there is a single
   * order of operations: the story first (it has to exist before a chapter can
   * hang off it), then chapter bodies, then the ordering. The reorder goes
   * last and only when it has to, because it rewrites every chapter number.
   */
  async function save(
    options: { silent?: boolean } = {},
  ): Promise<{ storyId: string; chapters: DraftChapter[] } | null> {
    const trimmed = title.trim()
    if (trimmed.length === 0) {
      setErrors((current) => ({ ...current, title: 'Your story needs a title.' }))
      return null
    }

    setSaving(true)
    try {
      const draft = {
        title: trimmed,
        description: synopsis.trim(),
        genreIds,
        kidsAppropriate,
        isCompleted,
        quoteCards,
      }

      let id = storyId
      if (id === null) {
        const created = await authoringApi.createStory(draft)
        id = created.id
        setStoryId(created.id)
        setListed(created.listedAt !== null)
        setCoverUrl(created.coverUrl)
      } else {
        const updated = await authoringApi.updateStory(id, draft)
        setListed(updated.listedAt !== null)
      }

      // Sequential rather than parallel: a chapter created here lands at the
      // end of the story, so the requests going out in order is what makes
      // the server's order match the author's before any reorder.
      let created = false
      const saved: DraftChapter[] = []

      for (const chapter of chapters) {
        if (chapter.id === null) {
          const fresh = await authoringApi.createChapter(id, {
            title: chapter.title.trim() || 'Untitled chapter',
            content: chapter.body,
          })
          created = true
          saved.push({ ...chapter, id: fresh.id, dirty: false })
        } else if (chapter.dirty) {
          await authoringApi.updateChapter(chapter.id, {
            title: chapter.title.trim() || 'Untitled chapter',
            content: chapter.body,
          })
          saved.push({ ...chapter, dirty: false })
        } else {
          saved.push(chapter)
        }
      }

      if ((orderDirty || created) && saved.length > 1) {
        await authoringApi.reorderChapters(
          id,
          saved.map((chapter) => chapter.id!),
        )
      }

      // Merged rather than assigned, so only the server id and the `dirty`
      // flag come from `saved`.
      setChapters((current) =>
        current.map((chapter) => {
          const match = saved.find((entry) => entry.key === chapter.key)
          if (!match) return chapter
          // `dirty` is recomputed rather than cleared: the author may have
          // typed during the round trip, and their newer text has to win over
          // what was sent.
          return {
            ...chapter,
            id: match.id,
            dirty:
              chapter.title !== match.title || chapter.body !== match.body,
          }
        }),
      )

      setOrderDirty(false)
      // The page-level flag only drives the "unsaved changes" label. A
      // keystroke that landed mid-flight is still tracked by the per-chapter
      // `dirty` above, so the next save sends it either way.
      setDirty(false)
      setSavedAt(new Date().toISOString())
      setErrors({})
      if (!options.silent) showToast({ message: 'Draft saved.' })

      return { storyId: id, chapters: saved }
    } catch (cause) {
      showToast({
        tone: 'error',
        message: messageFor(
          cause,
          'We could not save your draft. Your text is still here.',
        ),
      })
      return null
    } finally {
      setSaving(false)
    }
  }

  /**
   * Autosave.
   *
   * Only once the story exists: a create derives the slug from the title, so
   * saving a half-typed one would mint a URL nobody chose. The first save is
   * the author's own click, and everything after it is automatic.
   */
  const snapshot = JSON.stringify({
    title,
    synopsis,
    genreIds,
    kidsAppropriate,
    isCompleted,
    quoteCards,
    order: chapters.map((chapter) => chapter.key),
    chapters: chapters.map((chapter) => [chapter.title, chapter.body]),
  })
  const settled = useDebouncedValue(snapshot, AUTOSAVE_MS)

  /**
   * Held in a ref so the effect below can depend on the settled snapshot
   * alone. Depending on `save` itself would re-arm the autosave on every
   * keystroke — the closure is new each render — which is exactly what the
   * debounce exists to prevent.
   */
  const autosave = useRef(() => {})

  // Declared before the firing effect below, so the newest closure is in
  // place by the time that one runs -- the same ordering `useAsync` relies on.
  useEffect(() => {
    autosave.current = () => {
      if (storyId === null || !dirty || saving || publishing) return
      void save({ silent: true })
    }
  })

  useEffect(() => {
    autosave.current()
  }, [settled])

  /* Chapter actions ---------------------------------------------------- */

  /** Applies a toolbar action to the current selection. */
  function applyFormat(button: ToolbarButton) {
    const field = bodyRef.current
    if (!field) return

    const { selectionStart, selectionEnd, value } = field
    const selected = value.slice(selectionStart, selectionEnd)

    let next: string
    let caret: number

    if (button.wrap) {
      const [before, after] = button.wrap
      next = `${value.slice(0, selectionStart)}${before}${selected}${after}${value.slice(selectionEnd)}`
      caret = selectionEnd + before.length + after.length
    } else {
      const lineStart = value.lastIndexOf('\n', selectionStart - 1) + 1
      next = `${value.slice(0, lineStart)}${button.prefix}${value.slice(lineStart)}`
      caret = selectionEnd + (button.prefix?.length ?? 0)
    }

    patchChapter(active.key, { body: next })
    requestAnimationFrame(() => {
      field.focus()
      field.setSelectionRange(caret, caret)
    })
  }

  /* The writing assistant ---------------------------------------------- */

  /**
   * How much prose either side of the passage travels with it. The server
   * trims further to its own budget; this only keeps the request small.
   */
  const ASSIST_CONTEXT = 2000
  /** What `continue` reads back from the caret to pick up the thread. */
  const CONTINUE_LOOKBACK = 1500

  /**
   * Opens the assistant on the current selection.
   *
   * `replaced` is stored separately from `original`: for `continue` the two
   * differ, because the model is shown the prose leading up to the caret while
   * the range being written to is the empty one at it.
   */
  function startAssist(action: AssistAction) {
    const field = bodyRef.current
    if (!field) {
      showToast({ message: 'Switch to Write to use the assistant.' })
      return
    }

    const { selectionStart, selectionEnd, value } = field
    const continuing = action === 'continue'

    if (!continuing && selectionEnd <= selectionStart) {
      showToast({ message: 'Select the text you want help with first.' })
      return
    }

    const start = continuing ? selectionEnd : selectionStart
    const end = selectionEnd
    const original = continuing
      ? value.slice(Math.max(0, end - CONTINUE_LOOKBACK), end)
      : value.slice(start, end)

    if (original.trim().length === 0) {
      showToast({ message: 'There is nothing there for the assistant to read.' })
      return
    }

    assistCount.current += 1
    setAssisting({
      id: assistCount.current,
      action,
      original,
      // For `continue` the lookback is the passage, so the context before it
      // starts where the lookback does, not at the caret.
      before: value.slice(Math.max(0, start - original.length - ASSIST_CONTEXT), continuing ? end - original.length : start),
      after: value.slice(end, end + ASSIST_CONTEXT),
      storyId,
      // Where in the story this is, for the story bible. Null for a chapter
      // that has never been saved, which has no place in it yet.
      chapterId: active.id,
      start,
      end,
      replaced: value.slice(start, end),
    })
  }

  /**
   * Applies an accepted suggestion through `patchChapter` — the same path the
   * toolbar uses, so this is one more edit of the draft rather than a second
   * way of writing to it.
   *
   * The range is re-checked first. The author can keep typing while a
   * suggestion streams, and replacing an offset that has since moved would
   * corrupt the very paragraph they were working on.
   */
  function acceptAssist(text: string) {
    if (!assisting) return

    const value = active.body
    if (value.slice(assisting.start, assisting.end) !== assisting.replaced) {
      showToast({
        tone: 'error',
        message: 'That part of the chapter changed while the assistant was working, so nothing was replaced.',
      })
      setAssisting(null)
      return
    }

    // A continuation is an insertion, and needs a space when the prose it
    // follows does not already end in one.
    const insertion =
      assisting.action === 'continue' && !/\s$/.test(value.slice(0, assisting.start))
        ? ` ${text}`
        : text

    const next = value.slice(0, assisting.start) + insertion + value.slice(assisting.end)
    const caret = assisting.start + insertion.length

    patchChapter(active.key, { body: next })
    setAssisting(null)

    requestAnimationFrame(() => {
      bodyRef.current?.focus()
      bodyRef.current?.setSelectionRange(caret, caret)
    })
  }

  /**
   * Applies an edit the assistant proposed and the author accepted, through
   * `patchChapter` like `acceptAssist`.
   *
   * Anchored by the quote, not by offsets, and checked against `active.body`
   * — the buffer, which is the truth. The server found the quote exactly once
   * in the saved chapter, but the author may have typed since, or have unsaved
   * changes the server never saw; so it is found again here, and replaced only
   * if it still occurs exactly once.
   */
  function applyProposal(proposal: EditProposal): ProposalOutcome {
    if (active.id !== proposal.chapterId) return 'other-chapter'

    const value = active.body
    const at = value.indexOf(proposal.quote)
    // `at + 1`, as on the server: an overlapping second match is still two places.
    if (at === -1 || value.indexOf(proposal.quote, at + 1) !== -1) return 'changed'

    const next = value.slice(0, at) + proposal.replacement + value.slice(at + proposal.quote.length)
    const caret = at + proposal.replacement.length
    patchChapter(active.key, { body: next })

    requestAnimationFrame(() => {
      bodyRef.current?.focus()
      bodyRef.current?.setSelectionRange(caret, caret)
    })
    return 'applied'
  }

  /**
   * Takes the picked or dropped file.
   *
   * Only the size is checked here, and only to save an author the wait on an
   * upload that would be refused anyway. What the file *is* is decided by the
   * API from its signature — see `MEDIA_ACCEPT`.
   */
  function chooseMediaFile(file: File | null) {
    if (!file) return

    if (file.size > MEDIA_CAP[mediaKind]) {
      const cap = formatFileSize(MEDIA_CAP[mediaKind])
      setMediaFile(null)
      setErrors((current) => ({
        ...current,
        media: `That file is too large. Pick one under ${cap}.`,
      }))
      return
    }

    setMediaFile(file)
    setErrors((current) => ({ ...current, media: '' }))
  }

  /** Clears the dialog's own state so the next open starts fresh. */
  function closeMedia() {
    setMediaOpen(false)
    setMediaFile(null)
    setDropping(false)
    setErrors((current) => ({ ...current, media: '' }))
  }

  /**
   * Uploads the chosen file and attaches it to the current chapter.
   *
   * Two requests, because the upload does not know what it is for: the bytes
   * are stored first and the row that points at them is written second. An
   * upload whose attach fails is left unreferenced, and the API sweeps it
   * after a day -- the same as an abandoned cover upload.
   *
   * The chapter has to exist on the server before anything can hang off it, so
   * a pending draft is saved first — the same rule as publishing a chapter.
   *
   * The attachment is then placed where the caret was, as a `[media:<id>]`
   * token in the prose — a real reference to the row, which the reader
   * resolves and renders in place. The token can only be written after the
   * attach, because it is the row's id that goes into it.
   *
   * That token is a normal prose edit, so it saves on the next autosave rather
   * than in a third request here. An author who reloads inside that window
   * sees the attachment after the text instead of at the caret — the fallback
   * in `lib/chapter-media.ts` — rather than losing it.
   *
   * There is no caption: `content.Multimedia` has no column for one.
   */
  async function attachMedia() {
    if (!mediaFile) {
      setErrors((current) => ({ ...current, media: 'Choose a file to attach.' }))
      return
    }

    setMediaBusy(true)
    try {
      let id = active.id

      if (id === null || active.dirty || dirty) {
        const result = await save({ silent: true })

        // `save` refuses an untitled story and says so on the title field;
        // without this the dialog would just close on nothing happening.
        if (result === null) {
          setErrors((current) => ({
            ...current,
            media: 'Give your story a title and save it first.',
          }))
          return
        }

        id = result.chapters.find((entry) => entry.key === active.key)?.id ?? id
      }

      if (id === null) return

      const stored = await uploadMedia(mediaFile)

      // `stored.multimediaType` rather than `mediaKind`: the API sniffed the
      // bytes, and the tab the author happened to be on did not.
      const attached = await authoringApi.addMultimedia(id, {
        type: stored.multimediaType,
        url: stored.url,
      })

      setChapters((current) =>
        current.map((chapter) =>
          chapter.key === active.key
            ? {
                ...chapter,
                media: [...chapter.media, attached],
                body: insertMediaToken(chapter.body, mediaAt, attached.id),
                dirty: true,
              }
            : chapter,
        ),
      )
      setDirty(true)

      closeMedia()
      showToast({ message: 'Attachment added where your cursor was.' })
    } catch (cause) {
      setErrors((current) => ({
        ...current,
        media:
          cause instanceof ApiError
            ? (cause.fieldErrors.file ?? cause.message)
            : 'We could not attach that file.',
      }))
    } finally {
      setMediaBusy(false)
    }
  }

  /**
   * Detaches an attachment. The API deletes the stored file with the row, and
   * the token that placed it comes out of the prose with it.
   */
  async function detachMedia(item: AuthoredMedia) {
    setDetaching(item.id)
    try {
      await authoringApi.removeMultimedia(item.id)

      setDirty(true)
      setChapters((current) =>
        current.map((chapter) =>
          chapter.id === item.chapterId
            ? {
                ...chapter,
                media: chapter.media.filter((entry) => entry.id !== item.id),
                body: removeMediaToken(chapter.body, item.id),
                dirty: true,
              }
            : chapter,
        ),
      )
    } catch (cause) {
      showToast({
        tone: 'error',
        message: messageFor(cause, 'We could not remove that attachment.'),
      })
    } finally {
      setDetaching(null)
    }
  }

  function addChapter() {
    const chapter = blankChapter(chapters.length + 1)
    setChapters((current) => [...current, chapter])
    setActiveKey(chapter.key)
    setDirty(true)
  }

  /**
   * Lifts the chapter at `from` and drops it back in at `to`, which is what
   * both ways of reordering come down to — the menu's one-step moves and a
   * drag across the list.
   */
  function reorderChapter(from: number, to: number) {
    if (from === to || to < 0 || to >= chapters.length) return

    setChapters((current) => {
      const next = [...current]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved!)
      return next
    })
    setOrderDirty(true)
    setDirty(true)
  }

  function moveChapter(index: number, direction: -1 | 1) {
    reorderChapter(index, index + direction)
  }

  const [chapterBusy, setChapterBusy] = useState<string | null>(null)

  /**
   * Publishes or withdraws one chapter.
   *
   * A chapter has to exist on the server first, so this saves whatever is
   * pending before it asks — otherwise an author would publish a chapter whose
   * latest paragraph is still only in the browser.
   */
  async function toggleChapter(chapter: DraftChapter) {
    setChapterBusy(chapter.key)
    try {
      const id = await savedChapterId(chapter)
      if (id === null) return

      const result = chapter.published
        ? await authoringApi.unpublishChapter(id)
        : await authoringApi.publishChapter(id)

      applyChapterResult(chapter.key, result)
    } catch (cause) {
      showToast({
        tone: 'error',
        message: messageFor(cause, 'We could not change that chapter.'),
      })
    } finally {
      setChapterBusy(null)
    }
  }

  /**
   * The chapter's server id, saving first when anything is pending, so a
   * publish or a schedule never acts on text that is still only in the
   * browser. Null when the save failed (it has already said why).
   */
  async function savedChapterId(chapter: DraftChapter): Promise<string | null> {
    let id = chapter.id

    if (id === null || chapter.dirty || dirty) {
      const result = await save({ silent: true })
      if (result === null) return null
      id = result.chapters.find((entry) => entry.key === chapter.key)?.id ?? id
    }

    return id
  }

  /** Copies a chapter's publication state back from what the API returned. */
  function applyChapterResult(key: string, result: authoringApi.AuthoredChapter) {
    setChapters((current) =>
      current.map((entry) =>
        entry.key === key
          ? {
              ...entry,
              published: result.publishedAt !== null,
              scheduledAt: result.scheduledAt,
            }
          : entry,
      ),
    )
  }

  /** The chapter whose release time is being picked, if any. */
  const [scheduling, setScheduling] = useState<DraftChapter | null>(null)

  /** Throws on failure, so the dialog can show the server's reason. */
  async function scheduleChapterAt(chapter: DraftChapter, at: string) {
    const id = await savedChapterId(chapter)
    if (id === null) return

    const result = await authoringApi.scheduleChapter(id, at)
    applyChapterResult(chapter.key, result)
    setScheduling(null)
    showToast({
      message: `“${chapter.title || 'Untitled'}” goes live ${formatDayAndTime(at)}.`,
    })
  }

  async function cancelSchedule(chapter: DraftChapter) {
    if (chapter.id === null) return

    setChapterBusy(chapter.key)
    try {
      applyChapterResult(chapter.key, await authoringApi.unscheduleChapter(chapter.id))
      showToast({ message: 'Schedule cancelled. The chapter stays a draft.' })
    } catch (cause) {
      showToast({
        tone: 'error',
        message: messageFor(cause, 'We could not cancel that schedule.'),
      })
    } finally {
      setChapterBusy(null)
    }
  }

  /** The chapter whose earlier versions are open, if any. */
  const [historyOf, setHistoryOf] = useState<{ key: string; id: string } | null>(null)
  const historyChapter = chapters.find((entry) => entry.key === historyOf?.key)

  /** Saves first, so the text being compared is the text a restore replaces. */
  async function openHistory(chapter: DraftChapter) {
    setChapterBusy(chapter.key)
    try {
      const id = await savedChapterId(chapter)
      if (id !== null) setHistoryOf({ key: chapter.key, id })
    } finally {
      setChapterBusy(null)
    }
  }

  /** Throws on failure, so the dialog can show the server's reason. */
  async function restoreVersion(chapter: DraftChapter, revisionId: string) {
    // Anything typed while the dialog was opening goes to the server first, so
    // it is kept as a version and no later save can undo the restore.
    const id = await savedChapterId(chapter)
    if (id === null) return

    const result = await authoringApi.restoreChapterRevision(id, revisionId)

    // Not `patchChapter`: the server already has this text.
    setChapters((current) =>
      current.map((entry) =>
        entry.key === chapter.key
          ? { ...entry, title: result.title, body: result.content, dirty: false }
          : entry,
      ),
    )
    setHistoryOf(null)
    showToast({ message: 'Version restored. What it replaced is in the history.' })
  }

  async function removeChapter(chapter: DraftChapter) {
    // Never leave the story with no chapter at all: the editor has nothing to
    // show, and a story needs somewhere to write.
    if (chapters.length === 1) {
      showToast({ tone: 'error', message: 'A story needs at least one chapter.' })
      return
    }

    setChapterBusy(chapter.key)
    try {
      if (chapter.id !== null) await authoringApi.deleteChapter(chapter.id)

      setChapters((current) => {
        const next = current.filter((entry) => entry.key !== chapter.key)
        if (chapter.key === activeKey) setActiveKey(next[0]!.key)
        return next
      })

      showToast({ message: `“${chapter.title || 'Untitled'}” deleted.` })
    } catch (cause) {
      showToast({
        tone: 'error',
        message: messageFor(cause, 'We could not delete that chapter.'),
      })
    } finally {
      setChapterBusy(null)
    }
  }

  /**
   * Saves a cover the author just uploaded.
   *
   * The story has to exist before it can carry a cover, so an unsaved draft is
   * saved first — the same rule as publishing a chapter. Kept out of `save`'s
   * `draft` payload on purpose: the cover commits on its own, and sending a
   * stale `coverUrl` with every autosave would let a debounced save undo an
   * upload that landed a moment earlier.
   */
  async function onCoverChange(next: string | null) {
    let id = storyId
    if (id === null) {
      const result = await save({ silent: true })
      if (result === null) throw new ApiError('Give your story a title first.')
      id = result.storyId
    }

    const story = await authoringApi.updateStory(id, { coverUrl: next ?? '' })
    setCoverUrl(story.coverUrl)
  }

  /* Publishing --------------------------------------------------------- */

  function validate(): Record<string, string> {
    const next: Record<string, string> = {}
    if (title.trim().length === 0) next.title = 'Your story needs a title.'
    if (synopsis.trim().length < 20) next.synopsis = 'Write at least a sentence or two.'
    if (genreIds.length === 0) next.genres = 'Pick at least one genre.'
    if (active.title.trim().length === 0) next.chapterTitle = 'Give this chapter a title.'
    if (chapters.every((chapter) => chapter.body.trim().length === 0)) {
      next.chapterBody = 'Write a chapter before publishing.'
    }
    return next
  }

  async function onSaveDraft() {
    await save()
  }

  /**
   * Publishes the story.
   *
   * Every chapter with something in it goes live, then the story is listed —
   * in that order, because the API refuses to list a story with nothing
   * readable in it. An author holding a chapter back withdraws it individually
   * from the chapter list; the button here means what the dialog says it
   * means, which is "make this story readable".
   */
  async function onPublish() {
    const next = validate()
    setErrors(next)
    setConfirmPublish(false)
    if (Object.keys(next).length > 0) {
      showToast({ tone: 'error', message: 'A few details need fixing before publishing.' })
      return
    }

    setPublishing(true)
    try {
      const result = await save({ silent: true })
      if (result === null) return

      const { storyId: id } = result
      const current = await authoringApi.listMyChapters(id)
      for (const chapter of current) {
        // A scheduled chapter keeps its release time rather than going out
        // early with the rest.
        if (
          chapter.publishedAt === null &&
          chapter.scheduledAt === null &&
          chapter.content.trim().length > 0
        ) {
          await authoringApi.publishChapter(chapter.id)
        }
      }

      await authoringApi.publishStory(id)

      setDirty(false)
      showToast({ message: `“${title}” published.` })
      navigate('/author/stories')
    } catch (cause) {
      showToast({
        tone: 'error',
        message: messageFor(cause, 'Publishing failed. Your draft is safe.'),
      })
    } finally {
      setPublishing(false)
    }
  }

  async function onUnpublish() {
    if (storyId === null) return

    setPublishing(true)
    try {
      const story = await authoringApi.unpublishStory(storyId)
      setListed(story.listedAt !== null)
      showToast({ message: 'Story returned to draft. Only you can see it now.' })
    } catch (cause) {
      showToast({
        tone: 'error',
        message: messageFor(cause, 'We could not unpublish that story.'),
      })
    } finally {
      setPublishing(false)
    }
  }

  /* Unsaved-changes guard ---------------------------------------------- */

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  )

  useEffect(() => {
    if (!dirty) return

    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
    }

    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  async function onSaveAndLeave() {
    if ((await save({ silent: true })) !== null) blocker.proceed?.()
  }

  const words = countWords(active.body)
  const status = listed ? (isCompleted ? 'completed' : 'ongoing') : 'draft'

  if (loaded.status === 'error') {
    return (
      <>
        <ErrorState message={loaded.error} onRetry={loaded.reload} />
      </>
    )
  }

  if (!isNew && loaded.status === 'loading') {
    return (
      <>
        <Skeleton height="28rem" radius="var(--radius-lg)" />
      </>
    )
  }

  return (
    <>
      {/* Studio header --------------------------------------------------- */}
      <header className="editor__head">
        <div className="editor__head-main">
          {/* The visible title is an input, which is not a heading, so the page
              had none to land on. Named for screen readers only. */}
          <h1 className="visually-hidden">
            {storyId === null ? 'New story' : `Editing ${title.trim() || 'untitled story'}`}
          </h1>
          <p className="editor__crumb">
            {storyId === null ? 'New story' : 'Editing'} ·{' '}
            <StatusBadge tone={status === 'draft' ? 'neutral' : 'brand'}>{status}</StatusBadge>
          </p>
          <input
            className="editor__title-input"
            value={title}
            placeholder="Untitled story"
            aria-label="Story title"
            maxLength={120}
            onChange={(event) => {
              setTitle(event.target.value)
              setErrors((current) => ({ ...current, title: '' }))
              setDirty(true)
            }}
          />
          {errors.title ? <p className="editor__error">{errors.title}</p> : null}
        </div>

        <div className="editor__head-actions">
          <span className="editor__save-state" aria-live="polite">
            {saving
              ? 'Saving…'
              : dirty
                ? 'Unsaved changes'
                : savedAt
                  ? 'All changes saved'
                  : ''}
          </span>
          <Button loading={saving} onClick={() => void onSaveDraft()} startIcon={<Icon name="check" size="1em" />}>
            Save draft
          </Button>
          {/*
            Only for a saved story: the bible is read from chapters on the
            server, and a story that is not there yet has none to read.
          */}
          {slug && !isNew ? (
            <ButtonLink
              to={`/author/stories/${slug}/bible`}
              startIcon={<Icon name="book-open" size="1em" />}
            >
              Story bible
            </ButtonLink>
          ) : null}
          {slug && !isNew ? (
            <ButtonLink
              to={`/author/stories/${slug}/beta`}
              startIcon={<Icon name="users" size="1em" />}
            >
              Beta readers
            </ButtonLink>
          ) : null}
          <Button
            onClick={() => setMode(mode === 'write' ? 'preview' : 'write')}
            startIcon={<Icon name="eye" size="1em" />}
          >
            {mode === 'write' ? 'Preview' : 'Back to writing'}
          </Button>
          {listed ? (
            <Button
              loading={publishing}
              onClick={() => void onUnpublish()}
              startIcon={<Icon name="eye" size="1em" />}
            >
              Unpublish
            </Button>
          ) : (
            <Button
              variant="primary"
              loading={publishing}
              onClick={() => setConfirmPublish(true)}
              startIcon={<Icon name="upload" size="1em" />}
            >
              Publish
            </Button>
          )}
        </div>
      </header>

      <div className="editor">
        {/* Chapter editor ---------------------------------------------- */}
        <div className="editor__main">
          <Card className="editor__chapter">
            <TextField
              label="Chapter title"
              value={active.title}
              error={errors.chapterTitle}
              maxLength={120}
              onChange={(event) => {
                patchChapter(active.key, { title: event.target.value })
                setErrors((current) => ({ ...current, chapterTitle: '' }))
              }}
            />

            <div className="editor__toolbar" role="toolbar" aria-label="Formatting">
              {TOOLBAR.map((button) => (
                <Button
                  key={button.label}
                  variant="ghost"
                  size="sm"
                  iconOnly
                  aria-label={button.label}
                  title={button.label}
                  onClick={() => applyFormat(button)}
                  startIcon={<Icon name={button.icon} size="1rem" />}
                />
              ))}

              <span className="editor__toolbar-divider" role="separator" />

              <DropdownMenu
                label="Writing assistant"
                trigger={(props) => (
                  <Button
                    {...props}
                    variant="ghost"
                    size="sm"
                    startIcon={<Icon name="sparkle" size="1rem" />}
                  >
                    Assist
                  </Button>
                )}
              >
                {ASSIST_MENU.map((entry) => (
                  <MenuItem
                    key={entry.action}
                    onSelect={() => startAssist(entry.action)}
                  >
                    {entry.label}
                  </MenuItem>
                ))}
              </DropdownMenu>

              <span className="editor__toolbar-divider" role="separator" />

              {MEDIA_KINDS.map((media) => (
                <Button
                  key={media.kind}
                  variant="ghost"
                  size="sm"
                  aria-label={`Insert ${media.label.toLowerCase()}`}
                  onClick={() => {
                    // In preview mode there is no textarea to ask, so the
                    // attachment goes to the end of the chapter.
                    setMediaAt(bodyRef.current?.selectionStart ?? active.body.length)
                    setMediaKind(media.kind)
                    setMediaOpen(true)
                  }}
                  startIcon={<Icon name={media.icon} size="1rem" />}
                >
                  {media.label}
                </Button>
              ))}
            </div>

            {/*
              Between the toolbar and the prose rather than over it: the point
              of the panel is reading the suggestion against the original, and
              a modal would hide the chapter it came from.
            */}
            {assisting ? (
              <AssistPanel
                key={assisting.id}
                request={assisting}
                onAccept={acceptAssist}
                onClose={() => setAssisting(null)}
              />
            ) : null}

            {mode === 'write' ? (
              <>
                <label className="visually-hidden" htmlFor="chapter-body">
                  Chapter text
                </label>
                <textarea
                  id="chapter-body"
                  ref={bodyRef}
                  className="editor__body"
                  value={active.body}
                  placeholder="Start writing the chapter. Use the toolbar for headings, emphasis and media."
                  onChange={(event) => patchChapter(active.key, { body: event.target.value })}
                />
                {errors.chapterBody ? (
                  <p className="editor__error">{errors.chapterBody}</p>
                ) : null}
              </>
            ) : (
              <div className="preview">
                <h1>{active.title || 'Untitled chapter'}</h1>
                {active.body.trim().length === 0 ? (
                  <p className="preview__empty">Nothing to preview yet.</p>
                ) : (
                  renderChapter(active.body, active.media)
                )}
              </div>
            )}

            {/*
              Attachments belong to the chapter rather than to a position in
              the prose, which is how the reader renders them: after the text,
              in `displayOrder`. Shown here so an author can see what is
              attached and take it off again.
            */}
            {active.media.length > 0 ? (
              <section className="editor__media" aria-label="Attachments">
                <h3 className="editor__media-head">
                  Attachments ({active.media.length})
                </h3>
                <ul className="editor__media-list">
                  {active.media.map((item) => (
                    <li key={item.id}>
                      <Icon name={MEDIA_ICONS[item.type]} size="1rem" />
                      <a href={item.url} target="_blank" rel="noreferrer">
                        {item.url.split('/').pop()}
                      </a>
                      {/*
                        Says whether the prose places this one or whether it
                        falls to the end, which is the difference the author
                        cares about and cannot otherwise see.
                      */}
                      <span className="editor__media-type">
                        {active.body.includes(mediaToken(item.id))
                          ? 'in the text'
                          : 'at the end'}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        iconOnly
                        aria-label={`Remove ${item.type.toLowerCase()} attachment`}
                        title="Remove"
                        loading={detaching === item.id}
                        onClick={() => void detachMedia(item)}
                        startIcon={<Icon name="trash" size="0.95rem" />}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {/*
              Warnings about the chapter, under the chapter. Never a block on
              saving: the panel reads what a background check found and has no
              say in whether anything is saved or published.
            */}
            <ContinuityPanel
              chapterId={active.id}
              savedAt={savedAt}
              unsaved={dirty || active.dirty}
              onOpenChapter={(chapterId) => {
                const target = chapters.find((chapter) => chapter.id === chapterId)
                if (target) setActiveKey(target.key)
              }}
            />

            <footer className="editor__foot">
              <span>
                {formatCount(words)} words · {readingMinutes(words)} min read
              </span>
              <span>Markdown-style formatting: **bold**, *italic*, # heading, - list</span>
            </footer>
          </Card>
        </div>

        {/* Side panel --------------------------------------------------- */}
        <aside className="editor__side">
          {/* Chapters + ordering */}
          <Card>
            <div className="editor__side-head">
              <h2>Chapters</h2>
              <Button
                size="sm"
                variant="subtle"
                onClick={addChapter}
                startIcon={<Icon name="plus" size="0.95em" />}
              >
                Add
              </Button>
            </div>

            <ol className="chapter-manager" ref={chapterListRef}>
              {chapters.map((chapter, index) => (
                <li
                  key={chapter.key}
                  draggable
                  onDragStart={(event) => {
                    // Firefox starts no drag at all unless the event carries
                    // data, and the key is the one stable thing to put in it.
                    event.dataTransfer.setData('text/plain', chapter.key)
                    event.dataTransfer.effectAllowed = 'move'
                    setDrag({ from: index, over: index })
                  }}
                  onDragOver={(event) => {
                    // A row is not a drop target until this is prevented.
                    event.preventDefault()
                    event.dataTransfer.dropEffect = 'move'
                    setDrag((current) =>
                      current === null || current.over === index
                        ? current
                        : { ...current, over: index },
                    )
                  }}
                  onDrop={(event) => {
                    event.preventDefault()
                    if (drag) reorderChapter(drag.from, index)
                    setDrag(null)
                  }}
                  // Fires on a cancelled drag too, which is the only thing
                  // that clears the state when the drop lands outside a row.
                  onDragEnd={() => setDrag(null)}
                  className={cn(
                    chapter.key === activeKey && 'is-active',
                    drag?.from === index && 'is-dragging',
                    drag !== null &&
                      drag.over === index &&
                      drag.from !== index &&
                      // The row is spliced in at the index it was dropped on,
                      // so dragging down lands it after that row and dragging
                      // up lands it before. The marker has to say which.
                      (drag.from < index ? 'is-drop-after' : 'is-drop-before'),
                  )}
                >
                  <button
                    type="button"
                    className="chapter-manager__pick"
                    onClick={() => setActiveKey(chapter.key)}
                  >
                    {/*
                      The number doubles as the drag affordance, turning into a
                      grip under the pointer. A separate handle would be a
                      fifth thing in a row that just got down to four.
                    */}
                    <span className="chapter-manager__num">
                      <span className="chapter-manager__num-value">{index + 1}</span>
                      <Icon
                        className="chapter-manager__grip"
                        name="grip"
                        size="0.85rem"
                      />
                    </span>
                    <span className="chapter-manager__title">
                      {chapter.title || 'Untitled'}
                    </span>
                    {chapter.id && (warningsByChapter.get(chapter.id) ?? 0) > 0 ? (
                      <span
                        className="chapter-manager__warnings"
                        title="Possible continuity problems in this chapter"
                      >
                        <Icon name="alert" size="0.8rem" />
                        {warningsByChapter.get(chapter.id)}
                        <span className="visually-hidden"> continuity warnings</span>
                      </span>
                    ) : null}
                    {chapter.published ? (
                      <StatusBadge tone="success">Live</StatusBadge>
                    ) : chapter.scheduledAt ? (
                      <span title={`Goes live ${formatDayAndTime(chapter.scheduledAt)}`}>
                        <StatusBadge tone="brand">
                          {formatMonthDay(chapter.scheduledAt)}
                        </StatusBadge>
                      </span>
                    ) : (
                      <StatusBadge tone="neutral">Draft</StatusBadge>
                    )}
                  </button>

                  {/*
                    One menu rather than four icon buttons per row. Spelled out
                    as a column of glyphs they made every row three lines tall
                    and ran together between rows, and a twenty-chapter story
                    turned the panel into a wall of them.

                    Moves and deletes that cannot apply are left out of the
                    menu instead of shown disabled: nothing has to explain why
                    the first chapter cannot move up.
                  */}
                  <DropdownMenu
                    escapesOverflow
                    label={`Actions for ${chapter.title || 'this chapter'}`}
                    trigger={(props) => (
                      <Button
                        {...props}
                        className="chapter-manager__more"
                        variant="ghost"
                        size="sm"
                        iconOnly
                        aria-label={`Actions for ${chapter.title || 'this chapter'}`}
                        loading={chapterBusy === chapter.key}
                        startIcon={<Icon name="more" size="1rem" />}
                      />
                    )}
                  >
                    <MenuItem
                      icon={
                        <Icon
                          name={chapter.published ? 'eye' : 'upload'}
                          size="1rem"
                        />
                      }
                      onSelect={() => void toggleChapter(chapter)}
                    >
                      {chapter.published
                        ? 'Unpublish'
                        : chapter.scheduledAt
                          ? 'Publish now'
                          : 'Publish'}
                    </MenuItem>

                    {chapter.published ? null : (
                      <MenuItem
                        icon={<Icon name="calendar" size="1rem" />}
                        onSelect={() => setScheduling(chapter)}
                      >
                        {chapter.scheduledAt ? 'Change release time' : 'Schedule release'}
                      </MenuItem>
                    )}

                    {!chapter.published && chapter.scheduledAt ? (
                      <MenuItem
                        icon={<Icon name="close" size="1rem" />}
                        onSelect={() => void cancelSchedule(chapter)}
                      >
                        Cancel schedule
                      </MenuItem>
                    ) : null}

                    {/* A chapter never saved has no history, and asking would create it. */}
                    {chapter.id !== null ? (
                      <MenuItem
                        icon={<Icon name="clock" size="1rem" />}
                        onSelect={() => void openHistory(chapter)}
                      >
                        Version history
                      </MenuItem>
                    ) : null}

                    {index > 0 ? (
                      <MenuItem
                        icon={<Icon name="chevron-up" size="1rem" />}
                        onSelect={() => moveChapter(index, -1)}
                      >
                        Move up
                      </MenuItem>
                    ) : null}

                    {index < chapters.length - 1 ? (
                      <MenuItem
                        icon={<Icon name="chevron-down" size="1rem" />}
                        onSelect={() => moveChapter(index, 1)}
                      >
                        Move down
                      </MenuItem>
                    ) : null}

                    {chapters.length > 1 ? (
                      <>
                        <MenuSeparator />
                        <MenuItem
                          tone="danger"
                          icon={<Icon name="trash" size="1rem" />}
                          onSelect={() => void removeChapter(chapter)}
                        >
                          Delete chapter
                        </MenuItem>
                      </>
                    ) : null}
                  </DropdownMenu>
                </li>
              ))}
            </ol>
          </Card>

          {/*
            Once the story exists on the server: its tools look the story up
            by id, and a story that has never been saved has nothing to find.
            Keyed so another story starts a fresh conversation.
          */}
          {storyId !== null ? <StoryAssistant key={storyId} storyId={storyId} onApply={applyProposal} /> : null}
        </aside>
      </div>

      {/*
        Story details sit on their own full-width row rather than in the side
        panel: the cover, a 1,200-character description and a dozen genre chips
        all read badly stacked in a 21rem column, and none of them are things
        an author touches while writing a chapter.
      */}
      <Card className="editor__details">
        <h2 className="editor__details-title">Story details</h2>

        <div className="editor__details-grid">
          <CoverField
            story={{
              id: storyId ?? 'new',
              title: title || 'Untitled story',
              coverUrl,
              genres: genres.data?.filter((genre) => genreIds.includes(genre.id)) ?? [],
              author: { displayName: 'You' },
            }}
            onChange={onCoverChange}
            disabled={publishing}
          />

          <TextField
            multiline
            label="Description"
            placeholder="What is this story about? This is what readers see first."
            rows={6}
            value={synopsis}
            error={errors.synopsis}
            maxLength={1200}
            counterMax={1200}
            onChange={(event) => {
              setSynopsis(event.target.value)
              setErrors((current) => ({ ...current, synopsis: '' }))
              setDirty(true)
            }}
          />

          <div className="editor__details-genres">
            <p className="editor__label">Genres</p>
            {errors.genres ? <p className="editor__error">{errors.genres}</p> : null}
            {/*
              A failed genre list showed an empty chip row, and saving then
              refused with "Pick at least one genre." over nothing to pick --
              a writer blocked from publishing by a request they were never
              told about. The list is the only way to satisfy that rule, so
              its failure is reported where the rule is enforced.
            */}
            {genres.status === 'error' ? (
              <InlineNotice tone="danger">
                Genres didn't load, so none can be picked.{' '}
                <Button variant="ghost" size="sm" onClick={genres.reload}>
                  Try again
                </Button>
              </InlineNotice>
            ) : genres.status === 'loading' ? (
              <div className="chip-row">
                {Array.from({ length: 6 }, (_, index) => (
                  <Skeleton key={index} width="5.5rem" height="2rem" radius="999px" />
                ))}
              </div>
            ) : null}
            <div className="chip-row">
              {genres.data?.map((genre) => (
                <SelectableChip
                  key={genre.id}
                  hue={genre.hue}
                  selected={genreIds.includes(genre.id)}
                  onToggle={() => {
                    setGenreIds((current) =>
                      current.includes(genre.id)
                        ? current.filter((id) => id !== genre.id)
                        : [...current, genre.id],
                    )
                    setErrors((current) => ({ ...current, genres: '' }))
                    setDirty(true)
                  }}
                >
                  {genre.name}
                </SelectableChip>
              ))}
            </div>
          </div>

          <div className="editor__details-flags">
            <Switch
              checked={kidsAppropriate}
              onChange={(value) => {
                setKidsAppropriate(value)
                setDirty(true)
              }}
              label="Kid-appropriate"
              description="Shown to readers filtering for younger audiences."
            />

            {/*
              Publication state is not a field: a story is a draft until it is
              listed, and "completed" is the one part of it the author decides
              directly. The old status select offered a hiatus the contract
              cannot store.
            */}
            <Switch
              checked={isCompleted}
              onChange={(value) => {
                setIsCompleted(value)
                setDirty(true)
              }}
              label="The story is complete"
              description="Tells readers no more chapters are coming."
            />

            <Switch
              checked={quoteCards}
              onChange={(value) => {
                setQuoteCards(value)
                setDirty(true)
              }}
              label="Allow quote cards"
              description="Readers can share a passage they highlighted as an image that credits you and links to the chapter."
            />
          </div>
        </div>
      </Card>

      {/* Attach media -------------------------------------------------- */}
      <Dialog
        open={mediaOpen}
        onClose={closeMedia}
        title="Attach media"
        description="Readers see it in the chapter, where your cursor is."
        size="sm"
        footer={
          <>
            <Button onClick={closeMedia} disabled={mediaBusy}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={mediaBusy}
              disabled={mediaFile === null}
              onClick={() => void attachMedia()}
            >
              Attach
            </Button>
          </>
        }
      >
        <div className="stack" style={{ gap: 'var(--space-5)' }}>
          <SegmentedControl
            label="Media type"
            value={mediaKind}
            onChange={(kind) => {
              setMediaKind(kind)
              setMediaFile(null)
              setErrors((current) => ({ ...current, media: '' }))
            }}
            items={MEDIA_KINDS.map((media) => ({
              value: media.kind,
              label: media.label,
              icon: <Icon name={media.icon} size="1rem" />,
            }))}
          />

          <div
            className={cn('editor__upload', dropping && 'is-dropping')}
            onDragOver={(event) => {
              event.preventDefault()
              setDropping(true)
            }}
            onDragLeave={() => setDropping(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDropping(false)
              chooseMediaFile(event.dataTransfer.files[0] ?? null)
            }}
          >
            <input
              ref={mediaInputRef}
              className="visually-hidden"
              type="file"
              accept={MEDIA_ACCEPT[mediaKind]}
              aria-label="Choose a file to attach"
              onChange={(event) => {
                chooseMediaFile(event.target.files?.[0] ?? null)
                // Reset, so picking the same file twice still fires a change.
                event.target.value = ''
              }}
            />
            <Icon name="upload" size="1.5rem" />
            {mediaFile ? (
              <p className="editor__upload-file">
                <strong>{mediaFile.name}</strong>
                <span>{formatFileSize(mediaFile.size)}</span>
              </p>
            ) : (
              <p>Drag a file here, or choose one from your device</p>
            )}
            <div className="editor__upload-actions">
              <Button
                size="sm"
                disabled={mediaBusy}
                onClick={() => mediaInputRef.current?.click()}
              >
                {mediaFile ? 'Choose a different file' : 'Choose file'}
              </Button>
              {mediaFile ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={mediaBusy}
                  onClick={() => setMediaFile(null)}
                >
                  Remove
                </Button>
              ) : null}
            </div>
          </div>

          {errors.media ? (
            <p className="editor__error" role="alert">
              {errors.media}
            </p>
          ) : null}

          <InlineNotice>
            {mediaKind === 'IMAGE'
              ? `PNG, JPEG, WebP or GIF, up to ${formatFileSize(MAX_IMAGE_BYTES)}.`
              : `MP3, MP4, WebM, OGG or WAV, up to ${formatFileSize(MAX_MEDIA_BYTES)}.`}{' '}
            Attaching saves your draft first, so the chapter exists to attach to.
          </InlineNotice>
        </div>
      </Dialog>

      {scheduling ? (
        <ScheduleChapterDialog
          open
          chapterTitle={scheduling.title}
          scheduledAt={scheduling.scheduledAt}
          onClose={() => setScheduling(null)}
          onSchedule={(at) => scheduleChapterAt(scheduling, at)}
        />
      ) : null}

      {historyOf && historyChapter ? (
        <ChapterHistoryDialog
          chapterId={historyOf.id}
          current={historyChapter}
          onClose={() => setHistoryOf(null)}
          saving={saving}
          onRestore={(revisionId) => restoreVersion(historyChapter, revisionId)}
        />
      ) : null}

      <ConfirmDialog
        open={confirmPublish}
        title={`Publish “${title || 'Untitled story'}”?`}
        message="Every chapter you have written goes live, except any scheduled for later, and the story becomes visible to every reader on Scribe. You can unpublish later."
        confirmLabel="Publish now"
        tone="primary"
        pending={publishing}
        onConfirm={() => void onPublish()}
        onCancel={() => setConfirmPublish(false)}
      />

      <Dialog
        open={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        title="Save your changes?"
        description="This chapter has edits that are not saved yet."
        size="sm"
        dismissible={!saving}
        footer={
          <>
            <Button variant="ghost" onClick={() => blocker.proceed?.()} disabled={saving}>
              Discard changes
            </Button>
            <Button variant="primary" onClick={() => void onSaveAndLeave()} loading={saving}>
              Save and leave
            </Button>
          </>
        }
      >
        <p className="editor__cover-note">
          Anything you have written since the last save will be lost if you
          leave now.
        </p>
      </Dialog>
    </>
  )
}
