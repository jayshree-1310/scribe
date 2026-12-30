import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { TwoFactorRequiredError } from '../data/auth-api'
import { TwoFactorSettings } from '../components/settings/TwoFactorSettings'
import { ToastProvider } from '../components/ui/ToastProvider'
import { AuthContext, type AuthContextValue, type SessionUser } from '../lib/auth'
import { LoginPage } from './LoginPage'

const api = vi.hoisted(() => ({
  getTwoFactorStatus: vi.fn(),
  setupTwoFactor: vi.fn(),
  enableTwoFactor: vi.fn(),
}))

vi.mock('../data/auth-api', async (original) => ({
  ...(await original<typeof import('../data/auth-api')>()),
  ...api,
}))

afterEach(cleanup)

const user = { id: 'u1', username: 'ada', displayName: 'Ada' } as SessionUser

describe('signing in with two-factor on', () => {
  it('asks for the code after the password, then lets the reader in', async () => {
    const completeTwoFactor = vi.fn(async () => user)
    const auth = {
      signIn: vi.fn(async () => {
        throw new TwoFactorRequiredError('challenge-1')
      }),
      completeTwoFactor,
    } as unknown as AuthContextValue

    render(
      <AuthContext.Provider value={auth}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/login']}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/home" element={<p>Home feed</p>} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </AuthContext.Provider>,
    )
    const actor = userEvent.setup()

    await actor.type(screen.getByLabelText('Email'), 'ada@example.com')
    await actor.type(screen.getByLabelText('Password'), 'Secret1!')
    await actor.click(screen.getByRole('button', { name: 'Sign in' }))
    await actor.type(await screen.findByLabelText('Authentication code'), '123456')
    await actor.click(screen.getByRole('button', { name: 'Verify' }))

    expect(await screen.findByText('Home feed')).toBeTruthy()
    expect(completeTwoFactor).toHaveBeenCalledWith('challenge-1', '123456')
  })
})

describe('turning two-factor on', () => {
  it('goes from password to QR code to recovery codes', async () => {
    api.getTwoFactorStatus.mockResolvedValue({ enabled: false, recoveryCodesRemaining: 0 })
    api.setupTwoFactor.mockResolvedValue({
      secret: 'JBSWY3DPEHPK3PXP',
      otpauthUri: 'otpauth://totp/Scribe:ada?secret=JBSWY3DPEHPK3PXP',
    })
    api.enableTwoFactor.mockResolvedValue(['AAAAA-BBBBB'])

    render(
      <ToastProvider>
        <TwoFactorSettings hasPassword />
      </ToastProvider>,
    )
    const actor = userEvent.setup()

    await actor.click(await screen.findByRole('button', { name: 'Turn on' }))
    await actor.type(screen.getByLabelText('Your password'), 'Secret1!')
    await actor.click(screen.getByRole('button', { name: 'Continue' }))

    expect(await screen.findByRole('img', { name: /QR code/ })).toBeTruthy()
    await actor.type(screen.getByLabelText('Authentication code'), '123456')
    await actor.click(screen.getByRole('button', { name: 'Turn on' }))

    expect(await screen.findByText('AAAAA-BBBBB')).toBeTruthy()
    expect(api.setupTwoFactor).toHaveBeenCalledWith('Secret1!', undefined)
    expect(api.enableTwoFactor).toHaveBeenCalledWith('123456')
  })
})
