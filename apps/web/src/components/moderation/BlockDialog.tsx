import { useState } from 'react'
import * as usersApi from '../../data/users-api'
import { useToast } from '../../lib/toast'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'

interface BlockDialogProps {
  open: boolean
  username: string
  onClose: () => void
  /** Called once they are blocked, to reload whatever showed their words. */
  onBlocked: () => void
}

/** Says what blocking does, then does it. */
export function BlockDialog({ open, username, onClose, onBlocked }: BlockDialogProps) {
  const { showToast } = useToast()
  const [pending, setPending] = useState(false)

  async function onBlock() {
    setPending(true)
    try {
      await usersApi.blockUser(username)
      showToast({ message: `You blocked @${username}.` })
      onClose()
      onBlocked()
    } catch (cause) {
      showToast({
        tone: 'error',
        message: cause instanceof Error ? cause.message : 'We could not block them.',
      })
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Block @${username}?`}
      size="sm"
      dismissible={!pending}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button variant="danger" loading={pending} onClick={() => void onBlock()}>
            Block
          </Button>
        </>
      }
    >
      <p>
        You will stop seeing their comments, posts and replies, and they will
        not be able to follow you or comment on your stories. Beta feedback they
        already sent stays. You will both stop following each other. They are
        not told. You can unblock them in Settings, under Privacy.
      </p>
    </Dialog>
  )
}
