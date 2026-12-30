/**
 * The extra proof an account with no password gives before a change that could
 * take it over. Without it a stolen session is enough.
 */

import { db } from "../prisma/db.js";
import { verifyGoogleIdToken } from "../lib/google.js";
import { HttpError } from "../lib/http-error.js";

/** Google's tokens last an hour; one this old was not asked for just now. */
const MAX_AGE_SECONDS = 5 * 60;

/** Does nothing for an account with a password, which is asked for instead. */
export async function assertFreshGoogle(
  userId: string,
  idToken: string | undefined,
): Promise<void> {
  const user = await db.orm.auth.User.select("passwordHash", "googleId")
    .where((u) => u.id.eq(userId))
    .first();

  if (!user) throw HttpError.unauthorized("Your account no longer exists.");
  if (user.passwordHash !== null) return;

  const identity = idToken ? await verifyGoogleIdToken(idToken) : null;

  if (
    !identity?.issuedAt ||
    identity.googleId !== user.googleId ||
    Date.now() / 1000 - identity.issuedAt > MAX_AGE_SECONDS
  ) {
    throw HttpError.badRequest("Some of the details need fixing.", {
      google: "Confirm with the Google account you sign in with.",
    });
  }
}
