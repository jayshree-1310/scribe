import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { ApiError } from '../lib/api-client'
import { verifyEmail } from '../data/auth-api'
import { getMyAccount } from '../data/account-api'
import { Spinner } from '../components/ui/Spinner'
import { InlineNotice } from '../components/ui/States'
import { AuthLayout } from './AuthLayout'

type Phase =
  | { state: 'working' }
  | { state: 'done'; email: string }
  | { state: 'failed'; message: string }

/**
 * The other end of the link in a verification email.
 *
 * Verifies on mount rather than behind a button: the person already clicked
 * something, and a second click that says "yes, really" adds a step without
 * adding a decision. It is safe here because the token is single-use and the
 * only thing spending it does is confirm an address.
 *
 * Signed in only (the route sends a visitor to sign in and back): otherwise
 * whoever registered somebody else's address would get it confirmed by its
 * owner clicking the mail.
 */
export function VerifyEmailPage() {
  const { token = '' } = useParams()
  const { adoptProfile } = useAuth()
  const [phase, setPhase] = useState<Phase>({ state: 'working' })

  // Guards StrictMode's development double-mount, which would otherwise spend
  // the token on the first pass and report the second as an expired link.
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true

    void (async () => {
      try {
        const { email } = await verifyEmail(token)
        setPhase({ state: 'done', email })

        // Refresh the session so the banner in the app shell goes away
        // without a reload.
        try {
          adoptProfile(await getMyAccount())
        } catch {
          // Cosmetic only — the address is verified either way.
        }
      } catch (cause) {
        setPhase({
          state: 'failed',
          message:
            cause instanceof ApiError
              ? cause.message
              : 'We could not confirm that address. Please try again.',
        })
      }
    })()
    // Runs once, for the token in the URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (phase.state === 'working') {
    return (
      <AuthLayout
        variant="login"
        showSwitch={false}
        title="Confirming your address"
        subtitle="One moment."
      >
        <div className="auth__form">
          <Spinner />
        </div>
      </AuthLayout>
    )
  }

  if (phase.state === 'failed') {
    return (
      <AuthLayout
        variant="login"
        showSwitch={false}
        title="That link didn't work"
        subtitle="Confirmation links last 24 hours and can only be used once."
      >
        <InlineNotice tone="danger">{phase.message}</InlineNotice>

        <p className="auth__alt">
          <Link to="/settings?section=security">Send a new link</Link>
        </p>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      variant="login"
      showSwitch={false}
      title="Address confirmed"
      subtitle={`${phase.email} is now verified on your Scribe account.`}
    >
      <InlineNotice tone="success" icon="check-circle">
        You can close this tab, or carry on reading.
      </InlineNotice>

      <p className="auth__alt">
        <Link to="/home">Back to your feed</Link>
      </p>
    </AuthLayout>
  )
}
