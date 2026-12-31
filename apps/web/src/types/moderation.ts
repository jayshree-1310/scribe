/**
 * Reporting types.
 *
 * These mirror the API responses in `apps/api/src/services/moderation.ts`
 * exactly, the same way `types/engagement.ts` mirrors the engagement service.
 */

/** What can be reported: user-written content, and generated answers. */
export type ReportTarget =
  | 'COMMENT'
  | 'CLUB_DISCUSSION'
  | 'CHANNEL_POST'
  | 'STORY'
  | 'CHAPTER'
  | 'PROFILE'
  | 'CLUB'
  | 'CHANNEL'
  | 'READING_LIST'
  | 'AI_ANSWER'

/** Which AI feature wrote a reported answer. */
export type AiSurface =
  | 'SCRIBBLE'
  | 'ASK_BOOK'
  | 'EXPLAIN'
  | 'RECAP'
  | 'STORY_SUMMARY'
  | 'WRITING_ASSIST'
  | 'STORY_ASSISTANT'
  | 'IDEA_STUDIO'

/** The most answer text a report carries. */
export const AI_ANSWER_MAX_LENGTH = 20_000

export type ReportReason =
  | 'SPAM'
  | 'HARASSMENT'
  | 'HATE'
  | 'SEXUAL'
  | 'VIOLENCE'
  | 'SPOILER'
  | 'OTHER'

/**
 * The reasons in the order the dialog offers them, with the wording a reader
 * sees. Ordered by how often each is the right answer rather than
 * alphabetically, so the common cases are not below the fold on a phone, and
 * `OTHER` is last because it is the one that asks for typing.
 */
export const REPORT_REASONS: { value: ReportReason; label: string; hint: string }[] =
  [
    {
      value: 'SPAM',
      label: 'Spam or advertising',
      hint: 'Selling something, or the same message posted everywhere.',
    },
    {
      value: 'HARASSMENT',
      label: 'Harassment or bullying',
      hint: 'Aimed at somebody, and meant to hurt.',
    },
    {
      value: 'HATE',
      label: 'Hate speech',
      hint: 'Attacks a group of people for who they are.',
    },
    {
      value: 'SEXUAL',
      label: 'Sexual content',
      hint: 'Explicit material where it does not belong.',
    },
    {
      value: 'VIOLENCE',
      label: 'Violence or threats',
      hint: 'Threatens somebody, or celebrates harm.',
    },
    {
      value: 'SPOILER',
      label: 'Unmarked spoiler',
      hint: 'Gives away a plot point without warning.',
    },
    {
      value: 'OTHER',
      label: 'Something else',
      hint: 'Tell us what is wrong with it below.',
    },
  ]

/** The longest `details` the API stores. */
export const REPORT_DETAILS_MAX_LENGTH = 1000

export interface ReportInput {
  targetType: ReportTarget
  targetId: string
  reason: ReportReason
  /** Free text; required by the dialog only for `OTHER`. */
  details?: string
}

/* The queue -------------------------------------------------------------- */

export type ReportStatus = 'OPEN' | 'RESOLVED'

/**
 * What a moderator can do with a report.
 *
 * `DISMISS` is also the undo: applied to a report that suspended somebody, it
 * lifts the suspension. Lifting one without a report to hang it on is
 * `reinstateUser`.
 */
export type ReportAction = 'DISMISS' | 'HIDE' | 'SUSPEND'

/** The same four fields every other author summary in the app carries. */
export interface ModerationUser {
  id: string
  username: string
  displayName: string | null
  avatarUrl: string | null
}

export interface ReportedContent {
  type: ReportTarget
  id: string
  excerpt: string
  /** Fingerprint of the text shown; sent back with a dismissal. */
  version: string
  hidden: boolean
  author: ModerationUser
  /** Where to go and read it in context, as a web-app path. */
  href: string
}

/**
 * What the automated check found, on a report it filed rather than a reader.
 *
 * `REJECT` means the content was hidden before anybody looked; `REVIEW` means
 * it is still up. Either way the report is open until a moderator rules.
 */
export interface AutomatedFinding {
  outcome: 'REVIEW' | 'REJECT'
  /** The category that decided it; a key of `CATEGORY_LABELS`. */
  category: string | null
  model: string
  promptVersion: number
  /** Every category the model scored, highest first. 0 to 1. */
  scores: { category: string; confidence: number }[]
  decidedAt: string
}

export interface Report {
  id: string
  targetType: ReportTarget
  targetId: string
  reason: ReportReason
  details: string | null
  status: ReportStatus
  /** Null while open. */
  action: ReportAction | null
  /** The moderator's own note. Never shown to the reporter. */
  note: string | null
  /** Null when the automated check filed it; `automated` is set instead. */
  reporter: ModerationUser | null
  automated: AutomatedFinding | null
  resolvedBy: ModerationUser | null
  resolvedAt: string | null
  createdAt: string
  updatedAt: string
  /**
   * Null when the row this report names is gone. The report is kept either
   * way, so the queue has to be able to draw one with nothing behind it.
   */
  target: ReportedContent | null
}

export interface ReportPage {
  items: Report[]
  page: number
  limit: number
  total: number
  totalPages: number
  hasMore: boolean
}

/** What each target is called in the queue. */
export const TARGET_LABELS: Record<ReportTarget, string> = {
  COMMENT: 'Comment',
  CLUB_DISCUSSION: 'Club post',
  CHANNEL_POST: 'Channel post',
  STORY: 'Story',
  CHAPTER: 'Chapter',
  PROFILE: 'Profile',
  CLUB: 'Club',
  CHANNEL: 'Channel',
  READING_LIST: 'Reading list',
  AI_ANSWER: 'AI answer',
}

/**
 * What the automated check calls its categories, as a moderator reads them.
 * Mirrors `MODERATION_CATEGORIES` in `apps/api/src/services/ai/moderation.ts`;
 * an id that is not here yet is shown as it arrives rather than hidden.
 */
export const CATEGORY_LABELS: Record<string, string> = {
  sexual_minors: 'Sexual content involving minors',
  harassment: 'Harassment',
  graphic_violence: 'Graphic violence',
  self_harm: 'Self-harm',
  spam: 'Spam',
}

/** The reason labels again, keyed for the queue's one-line summaries. */
export const REASON_LABELS: Record<ReportReason, string> = {
  SPAM: 'Spam',
  HARASSMENT: 'Harassment',
  HATE: 'Hate speech',
  SEXUAL: 'Sexual content',
  VIOLENCE: 'Violence',
  SPOILER: 'Spoiler',
  OTHER: 'Other',
}

/**
 * What each action does, in the words the queue offers them in.
 *
 * Ordered least to most severe, and `SUSPEND` last, so the destructive one is
 * never the button next to the cursor after a misclick.
 */
export const REPORT_ACTIONS: {
  value: ReportAction
  label: string
  hint: string
}[] = [
  {
    value: 'DISMISS',
    label: 'Dismiss',
    hint: 'Nothing wrong with it. Also lifts a suspension this report imposed.',
  },
  {
    value: 'HIDE',
    label: 'Hide it',
    hint: 'Takes the content down and tells its author why.',
  },
  {
    value: 'SUSPEND',
    label: 'Hide and suspend',
    hint: 'Takes it down and stops the account writing anything more.',
  },
]
