import { useState } from 'react'
import { reportContent } from '../../data/moderation-api'
import { Button, type ButtonSize } from '../ui/Button'
import { DropdownMenu, MenuItem } from '../ui/DropdownMenu'
import { Icon } from '../ui/Icon'
import { BlockDialog } from './BlockDialog'
import { ReportDialog } from './ReportDialog'
import type { ReportTarget } from '../../types/moderation'

interface ReportMenuProps {
  targetType: ReportTarget
  targetId: string
  /** What the dialog calls the thing, e.g. "comment" or "post". */
  noun: string
  /**
   * Hidden for the author's own words. Reporting yourself is refused by the
   * API, and an action that always fails is worse than no action.
   */
  hidden?: boolean
  /** The trigger's size, to sit beside the buttons around it. */
  size?: ButtonSize
  /** Whoever wrote it, to offer Block as well. */
  block?: { username: string; onBlocked: () => void }
}

/**
 * The overflow menu on a piece of user-written text: Report, and Block for
 * whoever wrote it, each with its dialog.
 *
 * One component for every surface -- comments, club threads, channel posts,
 * stories and chapters -- because the API is one endpoint over one shape, and three
 * copies of a reason list is how three surfaces end up offering three
 * different sets of reasons.
 *
 * The existing inline Delete stays where it is on the surfaces that have one.
 * Folding it in here would be a better menu and a wider change than this task
 * asked for; the overflow menu is additive, and Delete can move into it when
 * somebody is redesigning that row on purpose.
 */
export function ReportMenu({
  targetType,
  targetId,
  noun,
  hidden = false,
  size = 'sm',
  block,
}: ReportMenuProps) {
  const [open, setOpen] = useState(false)
  const [blocking, setBlocking] = useState(false)

  if (hidden) return null

  return (
    <>
      <DropdownMenu
        label={`Actions for this ${noun}`}
        align="end"
        trigger={(props) => (
          <Button
            {...props}
            variant="ghost"
            size={size}
            iconOnly
            aria-label={`Actions for this ${noun}`}
            startIcon={<Icon name="more" />}
          />
        )}
      >
        <MenuItem
          tone="danger"
          icon={<Icon name="alert" size="1em" />}
          onSelect={() => setOpen(true)}
        >
          Report
        </MenuItem>
        {block ? (
          <MenuItem
            tone="danger"
            icon={<Icon name="close" size="1em" />}
            onSelect={() => setBlocking(true)}
          >
            Block @{block.username}
          </MenuItem>
        ) : null}
      </DropdownMenu>

      <ReportDialog
        open={open}
        onClose={() => setOpen(false)}
        noun={noun}
        onSend={(report) => reportContent({ targetType, targetId, ...report })}
      />
      {block ? (
        <BlockDialog
          open={blocking}
          username={block.username}
          onClose={() => setBlocking(false)}
          onBlocked={block.onBlocked}
        />
      ) : null}
    </>
  )
}
