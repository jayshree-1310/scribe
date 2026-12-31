import { useState } from 'react'
import * as authoringApi from '../../data/authoring-api'
import { useAsync } from '../../hooks/useAsync'
import { ApiError } from '../../lib/api-client'
import { cn } from '../../lib/cn'
import { formatDayAndTime, formatNumber, formatRelative } from '../../lib/format'
import { diffText } from '../../lib/text-diff'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { Skeleton } from '../../components/ui/Skeleton'
import { EmptyState, ErrorState } from '../../components/ui/States'
import './chapter-history.css'

interface ChapterHistoryDialogProps {
  chapterId: string
  /** The chapter as the editor holds it, which is what a version is compared with. */
  current: { title: string; body: string }
  /** A save is on its way; a restore has to wait for it or be overwritten. */
  saving: boolean
  onClose: () => void
  /** Puts a version back; a rejection is shown in the dialog. */
  onRestore: (revisionId: string) => Promise<void>
}

/**
 * Earlier versions of one chapter, compared with what it says now.
 *
 * The comparison reads in the direction of the button: marked as added is what
 * restoring would bring back, struck through is what it would take out.
 */
export function ChapterHistoryDialog({
  chapterId,
  current,
  saving,
  onClose,
  onRestore,
}: ChapterHistoryDialogProps) {
  const list = useAsync(() => authoringApi.listChapterRevisions(chapterId), [chapterId])
  const [picked, setPicked] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const revisions = list.data ?? []
  const selectedId = picked ?? revisions[0]?.id ?? null
  const version = useAsync(
    () =>
      selectedId
        ? authoringApi.getChapterRevision(chapterId, selectedId)
        : Promise.resolve(null),
    [chapterId, selectedId],
  )

  const revision = version.data
  const parts = revision ? diffText(current.body, revision.content) : []
  const changed =
    revision !== null &&
    (revision.title !== current.title || parts.some((part) => part.kind !== 'same'))

  async function restore() {
    if (!revision) return

    setPending(true)
    setError(null)
    try {
      await onRestore(revision.id)
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'We could not restore that version.')
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Version history"
      description={`Earlier versions of “${current.title || 'Untitled'}”. Only you can see them.`}
      size="lg"
      dismissible={!pending}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            Close
          </Button>
          {revisions.length > 0 ? (
            <Button
              variant="primary"
              loading={pending}
              disabled={!changed || (saving && !pending)}
              onClick={() => void restore()}
            >
              Restore this version
            </Button>
          ) : null}
        </>
      }
    >
      {list.status === 'loading' ? (
        <Skeleton height="12rem" />
      ) : list.status === 'error' ? (
        <ErrorState message={list.error ?? undefined} onRetry={list.reload} />
      ) : revisions.length === 0 ? (
        <EmptyState
          icon="clock"
          size="sm"
          title="No earlier versions yet"
          description="Scribe keeps earlier versions as you write and edit this chapter."
        />
      ) : (
        <div className="chapter-history">
          <ol className="chapter-history__list" aria-label="Versions, newest first">
            {revisions.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className={cn(
                    'chapter-history__version',
                    entry.id === selectedId && 'is-active',
                  )}
                  aria-pressed={entry.id === selectedId}
                  disabled={pending}
                  onClick={() => {
                    setPicked(entry.id)
                    setError(null)
                  }}
                >
                  <span>Until {formatDayAndTime(entry.replacedAt)}</span>
                  <span className="chapter-history__meta">
                    {formatRelative(entry.replacedAt)} · {formatNumber(entry.wordCount)}{' '}
                    {entry.wordCount === 1 ? 'word' : 'words'}
                  </span>
                </button>
              </li>
            ))}
          </ol>

          <div className="chapter-history__compare">
            {version.status === 'error' ? (
              <ErrorState message={version.error ?? undefined} onRetry={version.reload} />
            ) : !revision ? (
              <Skeleton height="12rem" />
            ) : (
              <>
                <p className="chapter-history__key">
                  {changed ? (
                    <>
                      Restoring brings back <ins>this text</ins> and takes out{' '}
                      <del>this text</del>. Your current version is kept here too.
                    </>
                  ) : (
                    'This version is the same as the chapter now.'
                  )}
                </p>
                {revision.title !== current.title ? (
                  <p className="chapter-history__title">
                    <del>{current.title}</del> <ins>{revision.title}</ins>
                  </p>
                ) : null}
                <div className="chapter-history__text" role="region" tabIndex={0} aria-label="Changes">
                  {parts.map((part, index) =>
                    part.kind === 'added' ? (
                      <ins key={index}>{part.text}</ins>
                    ) : part.kind === 'removed' ? (
                      <del key={index}>{part.text}</del>
                    ) : (
                      <span key={index}>{part.text}</span>
                    ),
                  )}
                </div>
              </>
            )}
            {error ? (
              <p className="dialog__error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        </div>
      )}
    </Dialog>
  )
}
