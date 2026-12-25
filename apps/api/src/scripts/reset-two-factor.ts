/**
 * Turns two-factor off for somebody who has lost both their authenticator and
 * their recovery codes.
 *
 *   pnpm --filter api 2fa:reset <email>
 *
 * A script rather than an endpoint, for the reason `grant-admin.ts` is one.
 * Check that the person asking owns the account before running it.
 */

import { db } from "../prisma/db.js";
import { removeTwoFactor } from "../services/two-factor.js";

async function main(): Promise<void> {
  const email = process.argv[2]?.trim().toLowerCase();

  if (!email) {
    console.error("Usage: pnpm --filter api 2fa:reset <email>");
    process.exitCode = 1;
    return;
  }

  const user = await db.orm.auth.User.select("id", "username")
    .where((row) => row.email.eq(email))
    .first();

  if (!user) {
    console.error(`No account with the email "${email}".`);
    process.exitCode = 1;
    return;
  }

  await removeTwoFactor(user.id);
  console.log(`Two-factor sign-in is off for ${user.username}.`);
}

await main();
await db.close();
