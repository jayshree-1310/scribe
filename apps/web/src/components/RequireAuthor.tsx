import type { ReactNode } from 'react'
import { useEnableAuthorMode } from '../hooks/useEnableAuthorMode'
import { useAuth } from '../lib/auth'
import { AppShell } from './layout/AppShell'
import { Button } from './ui/Button'
import { EmptyState } from './ui/States'

/**
 * The studio is for writers. A reader who follows a link into it is offered
 * the switch, in the reading shell, rather than the studio itself.
 */
export function RequireAuthor({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const { enable, busy } = useEnableAuthorMode()

  if (session?.user.isAuthor) return <>{children}</>

  return (
    <AppShell>
      <EmptyState
        icon="pen"
        title="Author mode is off"
        description="Turn it on to write and publish your own stories."
        action={
          <Button variant="primary" loading={busy} onClick={() => void enable()}>
            Turn on author mode
          </Button>
        }
      />
    </AppShell>
  )
}
