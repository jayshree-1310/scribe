import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  AuthContext,
  SESSION_STORAGE_KEY,
  type Session,
  type SessionUser,
} from '../../lib/auth'
import { getMyAccount, type AccountProfile } from '../../data/account-api'
import {
  registerWithPassword,
  restoreSession,
  redeemDesktopHandoff,
  signInWithGoogleIdToken,
  signInWithPassword,
  signOutRequest,
  verifyTwoFactor,
} from '../../data/auth-api'
import { getDesktop } from '../../lib/desktop'
import { requestGoogleIdToken } from '../../lib/google-identity'
import { forgetSavedStories, setOfflineOwner } from '../../lib/offline'

/**
 * The account the API returns *is* the session's user.
 *
 * There used to be a widening function here that spread a mock profile
 * underneath it, so an avatar hue, follower counts and a block of reading
 * aggregates had some value for the pages that read them. Every one of those
 * pages asks the API for the real number now -- `ProfilePage` for its counts,
 * `BadgesPage` and `HomePage` for reading progress -- so the widening was
 * filling in fields nobody read. What it cost was a user type that could not
 * be checked against anything: a field the API stopped serving would keep its
 * fixture value rather than fail to compile.
 *
 * `onboardingComplete` deliberately does *not* get lifted onto the session's
 * user: it is a property of the session's routing, not of the person, and each
 * call site below reads it from the profile into `Session.onboarded`.
 */

function readStoredSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Session
    return parsed?.user?.id ? parsed : null
  } catch {
    return null
  }
}

function persist(session: Session | null): void {
  try {
    if (session) localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session))
    else localStorage.removeItem(SESSION_STORAGE_KEY)
  } catch {
    // Non-fatal: the session simply won't survive a reload.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // Read synchronously so protected routes never flash the signed-out state
  // while the stored session is being revalidated against the API below.
  const [session, setSession] = useState<Session | null>(readStoredSession)
  const [initialising, setInitialising] = useState(session !== null)

  const start = useCallback((user: SessionUser, onboarded: boolean): Session => {
    const next: Session = { user, onboarded }
    setSession(next)
    persist(next)
    return next
  }, [])

  /**
   * Whose offline copies the data layer reads (`lib/offline.ts`). A layout
   * effect because those run before any page's effects: a reader opening a
   * saved chapter with no connection must find it on the first request.
   */
  const userId = session?.user.id ?? null
  useLayoutEffect(() => {
    setOfflineOwner(userId)
  }, [userId])

  const signOut = useCallback(() => {
    // Stories saved for offline reading go with the account: on a shared
    // computer, the next person must not find them.
    void forgetSavedStories()
    setSession(null)
    persist(null)
    void signOutRequest()
  }, [])

  /**
   * Rebuilds the session on load. The refresh token is an HttpOnly cookie, so
   * the stored session is only a cache of what it entitles us to: if the
   * cookie is gone or expired, the cached copy has to go with it, or the app
   * shows a signed-in shell whose every request 401s.
   */
  const hasBootstrapped = useRef(false)

  useEffect(() => {
    if (hasBootstrapped.current) return
    hasBootstrapped.current = true

    // No stored session means nothing to revalidate — an anonymous visitor
    // must not have a session minted for them from a stale cookie.
    // `initialising` already starts false in that case, so there is nothing
    // to clear here.
    if (session === null) return

    /**
     * Deliberately no cancellation flag.
     *
     * The ref above already guarantees this runs once, which means the one run
     * has to be allowed to finish. Under StrictMode's development double-mount
     * the first pass would be cancelled by its own cleanup and the second would
     * return early at the guard, leaving `initialising` true for the life of
     * the page — so nothing that waits for the access token ever proceeds.
     */
    void (async () => {
      try {
        const accessToken = await restoreSession()

        if (!accessToken) {
          setSession(null)
          persist(null)
          return
        }

        const profile = await getMyAccount()

        // The API decides whether onboarding is finished, so a reader who
        // closed the tab halfway through is put back into the flow rather
        // than let past it by a stale cached session.
        const next: Session = {
          user: profile,
          onboarded: profile.onboardingComplete,
        }
        setSession(next)
        persist(next)
      } catch {
        // A transport failure is not proof the session is invalid — dropping
        // it would sign people out every time the network hiccups — so the
        // cached session stands until a request actually comes back 401.
      } finally {
        setInitialising(false)
      }
    })()

    // Runs once; `session` is read for its initial value only, and the ref
    // above keeps a re-run from re-checking.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const signIn = useCallback(
    async ({ email, password, remember }: { email: string; password: string; remember: boolean }) => {
      await signInWithPassword({ email, password, rememberMe: remember })

      const profile = await getMyAccount()
      // Signing in does not mean onboarding was done: an account that never
      // finished it lands back in the flow, wherever it signed in from.
      start(profile, profile.onboardingComplete)
      return profile
    },
    [start],
  )

  const register = useCallback(
    async (input: { username: string; email: string; password: string }) => {
      await registerWithPassword(input)

      const profile = await getMyAccount()
      // New accounts land in onboarding rather than the feed. No request is
      // needed to know that: nothing has answered anything yet.
      start(profile, false)
      return profile
    },
    [start],
  )

  /**
   * Google sign-in: Google identifies the visitor in the browser, the API
   * verifies the resulting ID token against Google's keys, and the session it
   * issues is indistinguishable from a password login's.
   *
   * Takes no arguments, as before, so the sign-in and register pages calling
   * it are unchanged. A brand-new account lands in onboarding, matching
   * `register`, while a returning one goes straight in.
   */
  const signInWithGoogle = useCallback(async () => {
    // Google refuses to sign anyone in inside the desktop app's window, so
    // there the person signs in in their own browser and the app is handed a
    // one-time code (`/desktop-sign-in`). Whether the account is new is not
    // told on that path; `onboardingComplete` below decides it just as well.
    const desktop = getDesktop()
    const { created } = desktop
      ? await desktop
          .openSignIn()
          .then(({ code, state }) => redeemDesktopHandoff(code, state))
      : await signInWithGoogleIdToken(await requestGoogleIdToken())

    const profile = await getMyAccount()
    // A brand-new account has nothing saved and goes to onboarding; a
    // returning one is trusted to the flag the API answers with.
    start(profile, created ? false : profile.onboardingComplete)
    return { user: profile, created }
  }, [start])

  const completeTwoFactor = useCallback(
    async (challenge: string, code: string) => {
      await verifyTwoFactor(challenge, code)

      const profile = await getMyAccount()
      start(profile, profile.onboardingComplete)
      return profile
    },
    [start],
  )

  /**
   * Called by `OnboardingPage` after the API has been told, so the redirect
   * out of the flow does not bounce off `RequireAuth` while the next
   * `/account/me` is still in flight. Nothing is saved here -- the page saves
   * each step as the reader takes it.
   */
  const completeOnboarding = useCallback(() => {
    setSession((current) => {
      if (!current) return current
      const next: Session = { ...current, onboarded: true }
      persist(next)
      return next
    })
  }, [])

  const adoptProfile = useCallback((profile: AccountProfile) => {
    setSession((current) => {
      if (!current) return current
      const next: Session = {
        ...current,
        user: profile,
        onboarded: profile.onboardingComplete,
      }
      persist(next)
      return next
    })
  }, [])

  const value = useMemo(
    () => ({
      session,
      initialising,
      signIn,
      register,
      signInWithGoogle,
      completeTwoFactor,
      completeOnboarding,
      adoptProfile,
      signOut,
    }),
    [
      session,
      initialising,
      signIn,
      register,
      signInWithGoogle,
      completeTwoFactor,
      completeOnboarding,
      adoptProfile,
      signOut,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
