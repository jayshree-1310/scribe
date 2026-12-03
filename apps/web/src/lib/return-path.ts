/**
 * Where a visitor was headed when Scribe asked them to sign in.
 *
 * `RequireAuth` and the "sign in to …" prompts put that page in router state
 * as `{ from }`. It is carried from sign-in to sign-up, on through onboarding,
 * and only then followed, so somebody who opened a link while signed out -- a
 * beta invite above all, which only works signed in -- lands back on it
 * whichever way they came to have an account. Before this, only signing in to
 * an existing account went back; creating one ended on Home.
 *
 * Router state is never read from the URL, so nobody can plant a destination
 * in a link. The check is only that it is a page of this app, and not one of
 * the pages on the way there.
 */

export interface ReturnState {
  from: string
}

/** The pages on the way to an account, which are never somewhere to return to. */
const ON_THE_WAY = new Set(['/login', '/register', '/onboarding'])

export function returnPathFrom(state: unknown): string | null {
  if (typeof state !== 'object' || state === null) return null
  const from = (state as { from?: unknown }).from
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//')) return null
  return ON_THE_WAY.has(from) ? null : from
}

/** Router state that carries the destination on to the next page, if there is one. */
export function carryReturn(state: unknown): ReturnState | undefined {
  const from = returnPathFrom(state)
  return from === null ? undefined : { from }
}
