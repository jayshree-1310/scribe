/**
 * A visitor who opens a beta invite signed out has to get an account first,
 * and should land back on the invite whichever way they get one. The real
 * gate, sign-in, sign-up and onboarding pages, with the session and the tour
 * stood in for: what is under test is the destination riding along in router
 * state from page to page (`lib/return-path.ts`).
 */

import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useMemo, useState, type ReactNode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RequireAuth } from '../components/RequireAuth'
import { setAccessToken } from '../lib/access-token'
import { AuthContext, type AuthContextValue, type Session, type SessionUser } from '../lib/auth'
import { returnPathFrom } from '../lib/return-path'
import { ToastContext } from '../lib/toast'
import { INITIAL_TOUR_STATE, TourContext, type TourContextValue } from '../lib/tour'
import { fakeApi } from '../test/fake-api'
import { LoginPage } from './LoginPage'
import { OnboardingPage } from './OnboardingPage'
import { RegisterPage } from './RegisterPage'

const INVITE = '/beta/invite-token'

const user = {
  id: 'u-new',
  username: 'newreader',
  displayName: 'New Reader',
} as SessionUser

let startTour: ReturnType<typeof vi.fn<() => void>>

/** The session, held in state so signing up re-renders the gate as the real provider does. */
function FakeAuth({ children, google = false }: { children: ReactNode; google?: boolean }) {
  const [session, setSession] = useState<Session | null>(null)
  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      initialising: false,
      signIn: async () => {
        setSession({ user, onboarded: true })
        return user
      },
      register: async () => {
        setSession({ user, onboarded: false })
        return user
      },
      signInWithGoogle: async () => {
        setSession({ user, onboarded: !google })
        return { user, created: google }
      },
      completeTwoFactor: async () => user,
      completeOnboarding: () =>
        setSession((current) => (current ? { ...current, onboarded: true } : current)),
      adoptProfile: () => {},
      signOut: () => setSession(null),
    }),
    [session, google],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

function App({ start = INVITE, google = false }: { start?: string; google?: boolean }) {
  const tour = {
    state: INITIAL_TOUR_STATE,
    direction: 1,
    presentedStep: null,
    startTour,
    nextStep: () => {},
    previousStep: () => {},
    skipTour: () => {},
    completeTour: () => {},
    restartTour: () => {},
    registerReveal: () => () => {},
  } satisfies TourContextValue

  return (
    <FakeAuth google={google}>
      <ToastContext.Provider value={{ showToast: () => {}, dismissToast: () => {} }}>
        <TourContext.Provider value={tour}>
          <MemoryRouter initialEntries={[start]}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route
                path="/onboarding"
                element={
                  <RequireAuth>
                    <OnboardingPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/beta/:token"
                element={
                  <RequireAuth>
                    <p>The invite</p>
                  </RequireAuth>
                }
              />
              <Route
                path="/home"
                element={
                  <RequireAuth>
                    <p>Home</p>
                  </RequireAuth>
                }
              />
            </Routes>
          </MemoryRouter>
        </TourContext.Provider>
      </ToastContext.Provider>
    </FakeAuth>
  )
}

async function signUp(): Promise<void> {
  const typist = userEvent.setup()
  await typist.type(screen.getByLabelText('Username'), 'newreader')
  await typist.type(screen.getByLabelText('Email'), 'new@example.com')
  await typist.type(screen.getByLabelText('Password'), 'Lantern-harbour-91')
  await typist.type(screen.getByLabelText('Confirm password'), 'Lantern-harbour-91')
  await typist.click(screen.getByRole('checkbox'))
  await typist.click(screen.getByRole('button', { name: 'Create account' }))
}

async function skipOnboarding(): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name: 'Skip for now' }))
}

beforeEach(() => {
  startTour = vi.fn<() => void>()
  setAccessToken('signed-in')
  const api = fakeApi()
  api.on('GET /recommendations/authors', () => ({ authors: [] }))
  const preferences = {
    genreIds: [],
    contentLength: 'ANY',
    mutedNotificationTypes: [],
    onboardingComplete: false,
    onboardingCompletedAt: null,
    onboardingStep: 0,
    updatedAt: null,
  }
  api.on('GET /stories/genres', () => ({ genres: [] }))
  api.on('GET /account/preferences', () => ({ preferences }))
  api.on('PUT /account/preferences', () => ({
    preferences: { ...preferences, onboardingComplete: true },
  }))
})

describe('returning to the page a visitor was headed to', () => {
  it('takes a new account from an invite through sign-up and onboarding back to the invite', async () => {
    render(<App />)

    // Signed out, the invite sends them to sign in; they have no account.
    await userEvent.click(await screen.findByRole('link', { name: 'Create an account' }))
    await screen.findByRole('heading', { name: 'Create your account' })

    await signUp()
    await skipOnboarding()

    expect(await screen.findByText('The invite')).toBeTruthy()
    // The tour's first step is on Home; starting it would pull them off the invite.
    expect(startTour).not.toHaveBeenCalled()
  })

  it('keeps the destination when switching between the two forms', async () => {
    render(<App />)

    const tabs = () =>
      within(screen.getByRole('navigation', { name: 'Sign in or create an account' }))

    // The tab across, the footer link back, then the tab across again.
    await screen.findByRole('heading', { name: 'Welcome back' })
    await userEvent.click(tabs().getByRole('link', { name: 'Create account' }))
    await screen.findByRole('heading', { name: 'Create your account' })
    await userEvent.click(screen.getByText('Already have an account?').querySelector('a') as HTMLElement)
    await screen.findByRole('heading', { name: 'Welcome back' })
    await userEvent.click(tabs().getByRole('link', { name: 'Create account' }))
    await screen.findByRole('heading', { name: 'Create your account' })

    await signUp()
    await skipOnboarding()

    expect(await screen.findByText('The invite')).toBeTruthy()
  })

  it('takes an account made with Google on the sign-in page back to the invite', async () => {
    render(<App google />)

    await userEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }))
    await skipOnboarding()

    expect(await screen.findByText('The invite')).toBeTruthy()
    expect(startTour).not.toHaveBeenCalled()
  })

  it('still sends somebody who signed up with nowhere in mind to Home, with the tour', async () => {
    render(<App start="/register" />)

    await signUp()
    await skipOnboarding()

    expect(await screen.findByText('Home')).toBeTruthy()
    await waitFor(() => expect(startTour).toHaveBeenCalledOnce())
  })
})

describe('returnPathFrom', () => {
  it('accepts a page of the app', () => {
    expect(returnPathFrom({ from: '/beta/abc' })).toBe('/beta/abc')
  })

  it('refuses anything that is not one', () => {
    expect(returnPathFrom(null)).toBeNull()
    expect(returnPathFrom('/beta/abc')).toBeNull()
    expect(returnPathFrom({ from: 42 })).toBeNull()
    expect(returnPathFrom({ from: 'https://example.com' })).toBeNull()
    expect(returnPathFrom({ from: '//example.com' })).toBeNull()
  })

  it('refuses the pages on the way to an account', () => {
    expect(returnPathFrom({ from: '/login' })).toBeNull()
    expect(returnPathFrom({ from: '/register' })).toBeNull()
    expect(returnPathFrom({ from: '/onboarding' })).toBeNull()
  })
})
