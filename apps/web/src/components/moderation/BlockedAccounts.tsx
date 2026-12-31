import { useState } from 'react'
import { Link } from 'react-router-dom'
import * as usersApi from '../../data/users-api'
import { useAsync } from '../../hooks/useAsync'
import { useToast } from '../../lib/toast'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { ErrorState } from '../ui/States'
import { Skeleton } from '../ui/Skeleton'
import './moderation.css'

/** Who the reader has blocked, and the way back. */
export function BlockedAccounts() {
  const { showToast } = useToast()
  const blocked = useAsync(() => usersApi.listBlocked(), [])
  const [busy, setBusy] = useState<string | null>(null)

  async function unblock(username: string) {
    setBusy(username)
    try {
      await usersApi.unblockUser(username)
      blocked.reload()
    } catch (cause) {
      showToast({
        tone: 'error',
        message:
          cause instanceof Error ? cause.message : 'We could not unblock them.',
      })
    } finally {
      setBusy(null)
    }
  }

  if (blocked.status === 'error') {
    return (
      <ErrorState
        title="We couldn't load your blocked accounts"
        message={blocked.error}
        onRetry={blocked.reload}
      />
    )
  }

  if (!blocked.data) return <Skeleton height="3rem" />

  if (blocked.data.length === 0) {
    return <p className="blocked__empty">You have not blocked anybody.</p>
  }

  return (
    <ul className="blocked">
      {blocked.data.map((user) => (
        <li className="blocked__row" key={user.id}>
          <Avatar user={user} size="sm" />
          <Link to={`/profile/${user.username}`} className="blocked__name">
            @{user.username}
          </Link>
          <Button
            size="sm"
            loading={busy === user.username}
            onClick={() => void unblock(user.username)}
          >
            Unblock
          </Button>
        </li>
      ))}
    </ul>
  )
}
