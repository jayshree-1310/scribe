/**
 * The browser half of the desktop app's Google sign-in: signed out it sends
 * the person to sign in and back; signed in it asks, then hands a one-time
 * code to the app, bound to the `state` the app made.
 */

import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setAccessToken } from '../lib/access-token'
import { AuthContext, type AuthContextValue, type Session, type SessionUser } from '../lib/auth'
import { fakeApi } from '../test/fake-api'
import { DesktopSignInPage } from './DesktopSignInPage'

const openDesktopApp = vi.fn<(code: string, state: string) => void>()

vi.mock('../lib/desktop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/desktop')>()),
  openDesktopApp: (code: string, state: string) => openDesktopApp(code, state),
}))

const STATE = 'k3J9xQ2mZpVw8rTnLb5Yc7Ad'
const user = { id: 'u1', username: 'ana', displayName: 'Ana Reyes' } as SessionUser

function Login() {
  const { state } = useLocation()
  return <p>Login, then back to {(state as { from: string }).from}</p>
}

function renderPage(url: string, session: Session | null) {
  const value = {
    session,
    initialising: false,
    signIn: async () => user,
    register: async () => user,
    signInWithGoogle: async () => ({ user, created: false }),
    completeTwoFactor: async () => user,
    completeOnboarding: () => {},
    adoptProfile: () => {},
    signOut: () => {},
  } as AuthContextValue
  return render(
    <AuthContext.Provider value={value}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/desktop-sign-in" element={<DesktopSignInPage />} />
          <Route path="/login" element={<Login />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

let api: ReturnType<typeof fakeApi>

beforeEach(() => {
  openDesktopApp.mockReset()
  setAccessToken('signed-in')
  api = fakeApi().on('POST /auth/handoff', () => ({ code: 'one-time-code', expiresIn: 60 }))
})

describe('/desktop-sign-in', () => {
  it('refuses a link with no usable state', () => {
    renderPage('/desktop-sign-in?state=short', { user, onboarded: true })
    expect(screen.getByText("That link didn't work")).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Open Scribe' })).toBeNull()
  })

  it('sends a signed-out visitor to sign in, and back here afterwards', async () => {
    renderPage(`/desktop-sign-in?state=${STATE}`, null)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Continue to sign in' }))
    expect(screen.getByText(`Login, then back to /desktop-sign-in?state=${STATE}`)).toBeTruthy()
  })

  it('asks before handing anything over', () => {
    renderPage(`/desktop-sign-in?state=${STATE}`, { user, onboarded: true })
    expect(screen.getByText('Open Scribe as Ana Reyes?')).toBeTruthy()
    expect(api.callsTo('POST /auth/handoff')).toHaveLength(0)
    expect(openDesktopApp).not.toHaveBeenCalled()
  })

  it('gets a code for the app\'s state and opens the app with it', async () => {
    renderPage(`/desktop-sign-in?state=${STATE}`, { user, onboarded: true })
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open Scribe' }))

    await waitFor(() => expect(openDesktopApp).toHaveBeenCalledWith('one-time-code', STATE))
    expect(api.callsTo('POST /auth/handoff')[0]?.body).toEqual({ state: STATE })
    expect(screen.getByText('Back to the Scribe app')).toBeTruthy()
  })

  it('shows the error and stays put when the code cannot be issued', async () => {
    api.on('POST /auth/handoff', () =>
      new Response(JSON.stringify({ error: { code: 'too_many_requests', message: 'Slow down.' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    renderPage(`/desktop-sign-in?state=${STATE}`, { user, onboarded: true })
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open Scribe' }))

    expect(await screen.findByText('Slow down.')).toBeTruthy()
    expect(openDesktopApp).not.toHaveBeenCalled()
  })
})
