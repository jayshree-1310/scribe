/**
 * Whether an account was made by a seed script. Handles are not reserved, so
 * anybody can register one first; a seed must not hand such an account its
 * stories or admin rights. No sign-up can produce a password hash like this.
 */
export function assertSeeded(handle: string, passwordHash: string | null): void {
  if (passwordHash?.startsWith("!seeded-")) return;

  throw new Error(
    `The username "${handle}" belongs to a real account. Rename or delete it, then run the seed again.`,
  );
}
