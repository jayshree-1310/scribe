/**
 * The authentication endpoints.
 *
 * The refresh token never appears here: the API sets it as an HttpOnly cookie
 * scoped to `/api/auth`, so the browser sends it back on these calls and no
 * script — this module included — can read it.
 */

import { ApiError, request } from '../lib/api-client'
import {
  refreshAccessToken,
  registerTokenRefresher,
  setAccessToken,
} from '../lib/access-token'

/** The user fields the auth endpoints return. */
export interface AuthUser {
  id: string
  username: string
  email: string
  displayName: string | null
  avatarUrl: string | null
}

export interface AuthResult {
  user: AuthUser
  /** True the first time an account is created, so the UI can onboard. */
  created: boolean
}

interface AuthResponse {
  accessToken: string
  created?: boolean
  user: AuthUser
}

/**
 * The credentials were right, but the account has two-factor sign-in on: no
 * session exists until `challenge` is answered with a code.
 */
export class TwoFactorRequiredError extends Error {
  readonly challenge: string

  constructor(challenge: string) {
    super('Enter the code from your authenticator app.')
    this.name = 'TwoFactorRequiredError'
    this.challenge = challenge
  }
}

type SignInResponse = AuthResponse | { twoFactorRequired: true; challenge: string }

function adopt(response: SignInResponse): AuthResult {
  if ('twoFactorRequired' in response) throw new TwoFactorRequiredError(response.challenge)
  setAccessToken(response.accessToken)
  return { user: response.user, created: response.created ?? false }
}

/** Signs in with an email and password. */
export async function signInWithPassword(input: {
  email: string
  password: string
  /** "Remember me". False ends the session when the browser closes. */
  rememberMe?: boolean
}): Promise<AuthResult> {
  return adopt(
    await request<SignInResponse>('/auth/login', {
      method: 'POST',
      body: input,
    }),
  )
}

/**
 * Creates an account. Signup does not issue a session — the API answers 201
 * with the new user and nothing else — so this signs in straight afterwards
 * with the same credentials, and reports the account as newly created so the
 * caller can route it into onboarding.
 */
export async function registerWithPassword(input: {
  username: string
  email: string
  password: string
}): Promise<AuthResult> {
  await request('/auth/signup', { method: 'POST', body: input })

  const result = await signInWithPassword({
    email: input.email,
    password: input.password,
  })

  return { ...result, created: true }
}

/** Exchanges a Google ID token for a Scribe session. */
export async function signInWithGoogleIdToken(idToken: string): Promise<AuthResult> {
  return adopt(
    await request<SignInResponse>('/auth/google', {
      method: 'POST',
      body: { idToken },
    }),
  )
}

/**
 * Exchanges the refresh cookie for a new access token. Returns null when there
 * is no live session, which is the ordinary signed-out case rather than an
 * error.
 *
 * Registered with the token store below so that `api-client` can drive it —
 * on a cold load, and again whenever a request comes back 401 — without this
 * module and that one importing each other.
 *
 * Only the API saying no means no session. A refresh that never reached it
 * (no connection, a timeout) or that it could not answer (a 5xx while it
 * wakes) proves nothing about the cookie, so it is thrown rather than turned
 * into "signed out": settling the store on null there signed a reader out
 * every time they opened Scribe offline, which locked them out of the very
 * stories they had saved to read offline. Left unsettled, the next request
 * simply tries the refresh again.
 */
async function requestRefresh(): Promise<string | null> {
  try {
    const response = await request<{ accessToken: string }>('/auth/refresh', {
      method: 'POST',
    })
    setAccessToken(response.accessToken)
    return response.accessToken
  } catch (cause) {
    if (cause instanceof ApiError && (cause.isOffline || cause.status >= 500)) {
      throw cause
    }
    setAccessToken(null)
    return null
  }
}

registerTokenRefresher(requestRefresh)

/**
 * Restores a session on page load. Goes through the shared, de-duplicated
 * refresh so that this and the app's first authed requests — which fire at the
 * same moment — cost one call between them rather than one each.
 */
export async function restoreSession(): Promise<string | null> {
  return refreshAccessToken()
}

/** Ends the session server-side and clears the refresh cookie. */
export async function signOutRequest(): Promise<void> {
  try {
    await request('/auth/logout', { method: 'POST' })
  } catch {
    // Logout is idempotent server-side; a failure here must not trap the user
    // in a signed-in UI, so the caller clears local state regardless.
  } finally {
    setAccessToken(null)
  }
}

/* Passwords and email verification -------------------------------------- */

/**
 * Asks for a reset link.
 *
 * Resolves the same way whether or not that address has an account — the API
 * refuses to say, so the page must not imply otherwise in what it renders
 * afterwards.
 */
export function requestPasswordReset(email: string): Promise<{ message: string }> {
  return request('/auth/forgot-password', { method: 'POST', body: { email } })
}

/**
 * Spends a reset link. No session comes back on purpose: the API revokes
 * every session on a reset, including any an intruder was holding, so the
 * caller signs in with the new password afterwards.
 */
export function resetPassword(input: {
  token: string
  password: string
}): Promise<{ message: string }> {
  return request('/auth/reset-password', { method: 'POST', body: input })
}

/**
 * Changing or setting a password signs out every other device, which means
 * the caller's own session is replaced too — the response carries its
 * successor, and adopting it here is what keeps the page usable afterwards
 * rather than 401-ing on its next request.
 */
export async function changePassword(input: {
  currentPassword: string
  newPassword: string
}): Promise<void> {
  const response = await request<{ accessToken: string }>('/auth/change-password', {
    method: 'POST',
    body: input,
  })

  setAccessToken(response.accessToken)
}

/** For accounts created through Google, which have no password to change. */
export async function setPassword(password: string, googleIdToken?: string): Promise<void> {
  const response = await request<{ accessToken: string }>('/auth/set-password', {
    method: 'POST',
    body: { password, googleIdToken },
  })

  setAccessToken(response.accessToken)
}

export function sendVerificationEmail(): Promise<{ message: string }> {
  return request('/auth/send-verification', { method: 'POST' })
}

/** Confirms an address from the link in the email. Needs no session. */
export function verifyEmail(token: string): Promise<{ email: string }> {
  return request('/auth/verify-email', { method: 'POST', body: { token } })
}

/** Ends every session this account has, on every device. */
export async function signOutEverywhere(): Promise<void> {
  try {
    await request('/auth/logout-all', { method: 'POST' })
  } finally {
    setAccessToken(null)
  }
}

/**
 * Asks for a one-time code that signs the desktop app in as this person. Used
 * by `/desktop-sign-in`, in the person's own browser, never in the app.
 */
export async function createDesktopHandoff(state: string): Promise<string> {
  const { code } = await request<{ code: string }>('/auth/handoff', {
    method: 'POST',
    body: { state },
  })
  return code
}

/** Spends a handoff code for a session of this app's own. */
export async function redeemDesktopHandoff(code: string, state: string): Promise<AuthResult> {
  return adopt(
    await request<AuthResponse>('/auth/handoff/redeem', {
      method: 'POST',
      body: { code, state },
    }),
  )
}

/* Two-factor sign-in ----------------------------------------------------- */

export interface TwoFactorStatus {
  enabled: boolean
  recoveryCodesRemaining: number
}

/** Answers a sign-in challenge with an authenticator or recovery code. */
export async function verifyTwoFactor(challenge: string, code: string): Promise<AuthResult> {
  return adopt(
    await request<AuthResponse>('/auth/2fa/verify', {
      method: 'POST',
      body: { challenge, code },
    }),
  )
}

export function getTwoFactorStatus(): Promise<TwoFactorStatus> {
  return request('/auth/2fa')
}

/** The secret to put into an authenticator app. Nothing is on until enabled. */
export function setupTwoFactor(
  password?: string,
  googleIdToken?: string,
): Promise<{ secret: string; otpauthUri: string }> {
  return request('/auth/2fa/setup', { method: 'POST', body: { password, googleIdToken } })
}

/**
 * Turns it on. Every other device is signed out, so this session is replaced
 * too, as after a password change.
 */
export async function enableTwoFactor(code: string): Promise<string[]> {
  const response = await request<{ recoveryCodes: string[]; accessToken: string }>(
    '/auth/2fa/enable',
    { method: 'POST', body: { code } },
  )

  setAccessToken(response.accessToken)
  return response.recoveryCodes
}

export async function disableTwoFactor(input: {
  code: string
  password?: string
}): Promise<void> {
  await request('/auth/2fa/disable', { method: 'POST', body: input })
}

export async function regenerateRecoveryCodes(code: string): Promise<string[]> {
  const response = await request<{ recoveryCodes: string[] }>('/auth/2fa/recovery-codes', {
    method: 'POST',
    body: { code },
  })
  return response.recoveryCodes
}
