import { Navigate, useLocation } from 'react-router-dom'
import type { ReactNode } from 'react'
import { useAuth } from '../lib/auth'
import { returnPathFrom } from '../lib/return-path'

/**
 * Gate for signed-in pages. Sends visitors to sign-in and remembers where they
 * were headed, and routes accounts to whichever side of onboarding they belong
 * on.
 *
 * `session.onboarded` mirrors `AccountProfile.onboardingComplete`, which is a
 * column rather than local state — so the redirect survives a reload, a second
 * device and a tab closed halfway through the flow. That is the whole reason
 * the flag moved to the server: the old local copy let a refresh mid-flow
 * carry somebody past a form they had not filled in.
 */
export function RequireAuth({
  children,
  allowSignedOut = false,
}: {
  children: ReactNode
  /**
   * Lets a signed-out visitor through: a story or chapter somebody shared a
   * link to. The onboarding rules below still apply to anybody signed in.
   */
  allowSignedOut?: boolean
}) {
  const { session } = useAuth()
  const location = useLocation()

  if (!session) {
    if (allowSignedOut) return <>{children}</>
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }

  const onOnboarding = location.pathname === '/onboarding'

  // The page they were headed to rides along, so finishing the flow can
  // return them to it (`lib/return-path.ts`).
  if (!session.onboarded && !onOnboarding) {
    return <Navigate to="/onboarding" replace state={{ from: location.pathname }} />
  }

  // The other direction, and the reason `/onboarding` sits behind this gate at
  // all: somebody who has already answered should not be able to walk back
  // into the flow by typing the URL and re-save their way through it.
  //
  // This also runs the moment onboarding finishes: the session says
  // "onboarded" a render before the router has left `/onboarding`, and the
  // router's move is a transition that this redirect would win. So it goes
  // where the reader was headed too, or finishing would always end on Home.
  if (session.onboarded && onOnboarding) {
    return <Navigate to={returnPathFrom(location.state) ?? '/home'} replace />
  }

  return <>{children}</>
}
