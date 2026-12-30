/**
 * The signed-in reader's own account: profile fields and avatar.
 *
 * `AuthProvider` widens what these return into the `User` the UI renders; the
 * settings form and the profile page never talk to this module directly
 * without going through the session, so there is one copy of the profile in
 * the app rather than two that can disagree.
 */

import { request } from '../lib/api-client'
import type { Birthday } from '../lib/seasons'

/** What `/api/account/me` returns — see `apps/api/src/services/account.ts`. */
export interface AccountProfile {
  id: string
  username: string
  email: string
  emailVerified: boolean
  displayName: string | null
  avatarUrl: string | null
  bio: string | null
  isAuthor: boolean
  /**
   * Platform administrator. Decides whether the moderation queue and the
   * challenge host form are *offered*; every privileged endpoint calls
   * `assertAdmin` for itself, so this is navigation rather than access
   * control.
   */
  isAdmin: boolean
  readingStreak: number
  readerLevel: number
  authorLevel: number
  joinedAt: string
  /**
   * Whether this reader has been through onboarding. Carried here rather than
   * left to `/account/preferences` because it is what `RequireAuth` routes on,
   * and the profile is already fetched on every page load.
   */
  onboardingComplete: boolean
  /**
   * Whether this account can be signed into with a password at all. Google
   * accounts start without one, so the settings form offers "set a password"
   * rather than "change your password".
   */
  hasPassword: boolean
  /**
   * Day and month only, or null. Turns on the birthday theme for the week up
   * to it (`lib/seasons.ts`). Private: no other endpoint returns it. Missing
   * from a session stored before it existed, until the profile refreshes.
   */
  birthday?: Birthday | null
}

/** Only the fields the caller is changing; anything omitted is left alone. */
export interface AccountUpdate {
  username?: string
  email?: string
  /** Confirm a change of email; `code` when two-step sign-in is on. */
  password?: string
  code?: string
  /** Instead of `password` on an account without one. */
  googleIdToken?: string
  displayName?: string
  bio?: string
  /** Self-declared, and what onboarding's "do you write too?" step saves. */
  isAuthor?: boolean
  /** `null` clears it. */
  birthday?: Birthday | null
}

export function getMyAccount(): Promise<AccountProfile> {
  return request<AccountProfile>('/account/me')
}

export function updateMyAccount(update: AccountUpdate): Promise<AccountProfile> {
  return request<AccountProfile>('/account/me', {
    method: 'PATCH',
    body: update,
  })
}

/** Largest image the API accepts, checked here so an obvious reject costs no
 * upload. The API enforces the same ceiling; this is only courtesy. */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024

export const ACCEPTED_AVATAR_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]

/**
 * Sends the file as the request body rather than a multipart form: one field
 * needs no envelope, and the API sniffs the bytes regardless of what the
 * browser calls them.
 */
export function uploadAvatar(file: File): Promise<AccountProfile> {
  return request<AccountProfile>('/account/avatar', {
    method: 'POST',
    body: file,
  })
}

export function removeAvatar(): Promise<AccountProfile> {
  return request<AccountProfile>('/account/avatar', { method: 'DELETE' })
}

/**
 * Closes the account for good. The username is typed back as confirmation,
 * and the password is required whenever the account has one — see
 * `apps/api/src/services/account.ts` for what is removed and what that costs.
 */
export function deleteMyAccount(input: {
  confirmUsername: string
  password?: string
  googleIdToken?: string
}): Promise<{ message: string }> {
  return request('/account/me', { method: 'DELETE', body: input })
}
