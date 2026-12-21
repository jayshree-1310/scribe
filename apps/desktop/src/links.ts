// Pure rules for which addresses the app window may show and which go to the
// person's own browser. Kept free of Electron so they can be tested.

export const DEFAULT_WEB_URL = "https://scribe-web-7mpz.onrender.com";
export const PROTOCOL = "scribe";

/** The web app's address, from SCRIBE_WEB_URL when set (development). */
export function resolveWebUrl(env: string | undefined): string {
  if (!env) return DEFAULT_WEB_URL;
  try {
    const url = new URL(env);
    if (url.protocol === "https:" || url.protocol === "http:")
      return url.origin;
  } catch {
    // fall through to the default
  }
  return DEFAULT_WEB_URL;
}

/** True when the address is on the web app's own origin, so the window may stay on it. */
export function isInternalUrl(target: string, webUrl: string): boolean {
  try {
    return new URL(target).origin === new URL(webUrl).origin;
  } catch {
    return false;
  }
}

/**
 * The address to hand to the default browser, or null. Only web addresses are
 * ever opened: a link can never launch a file or another app's scheme.
 */
export function externalUrlToOpen(target: string): string | null {
  try {
    const url = new URL(target);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/** The scribe:// link in a command line, if there is one. */
export function findScribeLink(argv: readonly string[]): string | null {
  return argv.find((arg) => arg.startsWith(`${PROTOCOL}://`)) ?? null;
}

export interface AuthLink {
  code: string;
  state: string;
}

/** `scribe://auth?code=…&state=…`, or null for anything else. */
export function parseAuthLink(link: string): AuthLink | null {
  try {
    const url = new URL(link);
    if (url.protocol !== `${PROTOCOL}:` || url.hostname !== "auth") return null;
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    return code && state ? { code, state } : null;
  } catch {
    return null;
  }
}
