import { useEffect, useRef, useState } from 'react'
import { getDesktop } from '../../lib/desktop'
import { renderGoogleButton } from '../../lib/google-identity'
import { InlineNotice } from '../ui/States'

/**
 * Asks an account with no password to show its Google sign-in again, before a
 * change that could take the account over.
 */
export function GoogleConfirm({
  token,
  onToken,
  error,
}: {
  token: string | null
  onToken: (idToken: string) => void
  error?: string | undefined
}) {
  const host = useRef<HTMLDivElement>(null)
  const latest = useRef(onToken)
  const [failure, setFailure] = useState<string | null>(null)
  // Google refuses to sign anyone in inside an app window.
  const inApp = getDesktop() !== null

  useEffect(() => {
    latest.current = onToken
  })

  useEffect(() => {
    if (inApp || token || !host.current) return
    renderGoogleButton(host.current, (value) => latest.current(value)).catch((cause: unknown) => {
      setFailure(cause instanceof Error ? cause.message : 'Google sign-in is unavailable.')
    })
  }, [inApp, token])

  if (inApp) {
    return (
      <InlineNotice tone="info">
        Google can't confirm you inside the app. Make this change on the Scribe website.
      </InlineNotice>
    )
  }

  const message = failure ?? error

  return (
    <div>
      <p className="settings-row__desc">
        {token ? 'Confirmed with Google.' : 'Confirm it is you with Google first.'}
      </p>
      {token ? null : <div ref={host} />}
      {message ? <InlineNotice tone="danger">{message}</InlineNotice> : null}
    </div>
  )
}
