import { useState } from 'react'
import { reportAiAnswer } from '../../data/moderation-api'
import { useAuth } from '../../lib/auth'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { ReportDialog } from './ReportDialog'
import { AI_ANSWER_MAX_LENGTH, type AiSurface } from '../../types/moderation'

/**
 * The report button under a finished generated answer. Absent when signed out:
 * a story's summary is public, and reporting needs an account.
 */
export function ReportAnswer({
  surface,
  question,
  answer,
}: {
  surface: AiSurface
  /** What the reader asked, where they typed something. */
  question?: string
  answer: string
}) {
  const { session } = useAuth()
  const [open, setOpen] = useState(false)
  /** The answer already reported from here, so it is not sent twice. */
  const [sent, setSent] = useState<string | null>(null)

  if (!session) return null

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        startIcon={<Icon name="alert" size="1em" />}
        disabled={sent === answer}
        onClick={() => setOpen(true)}
      >
        {sent === answer ? 'Reported' : 'Report answer'}
      </Button>
      <ReportDialog
        open={open}
        onClose={() => setOpen(false)}
        noun="answer"
        onSend={(report) =>
          reportAiAnswer({
            surface,
            ...(question ? { question: question.slice(0, 2000) } : {}),
            answer: answer.slice(0, AI_ANSWER_MAX_LENGTH),
            ...report,
          }).then(() => setSent(answer))
        }
      />
    </>
  )
}
