import { randomBytes, timingSafeEqual } from "node:crypto";
import { parseAuthLink, type AuthLink } from "./links";

/** How long the person has to finish signing in, in the browser. */
export const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;

interface Pending {
  state: string;
  resolve: (link: AuthLink) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * One sign-in through the browser at a time.
 *
 * `begin` makes a random `state` and waits. A `scribe://auth` link is only
 * accepted if it carries that state, and only once: any other link, from any
 * other page or app, is ignored, so nothing can push a session into the app
 * that the person did not start from it.
 */
export class SignInCoordinator {
  private pending: Pending | null = null;

  constructor(private readonly timeoutMs = SIGN_IN_TIMEOUT_MS) {}

  /** Starts a sign-in; `open` receives the state, to put in the browser's address. */
  begin(open: (state: string) => void): Promise<AuthLink> {
    this.cancel("Sign-in was started again.");

    const state = randomBytes(24).toString("base64url");

    return new Promise<AuthLink>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending?.state === state) {
          this.pending = null;
          reject(new Error("Sign-in timed out. Please try again."));
        }
      }, this.timeoutMs);

      this.pending = { state, resolve, reject, timer };

      try {
        open(state);
      } catch (error) {
        this.cancel(
          error instanceof Error
            ? error.message
            : "Could not open the browser.",
        );
      }
    });
  }

  /** Offers a link; true if it completed the sign-in that is waiting. */
  accept(link: string): boolean {
    const pending = this.pending;
    const parsed = parseAuthLink(link);
    if (!pending || !parsed) return false;

    const a = Buffer.from(parsed.state);
    const b = Buffer.from(pending.state);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return false;

    this.pending = null;
    clearTimeout(pending.timer);
    pending.resolve(parsed);
    return true;
  }

  private cancel(reason: string): void {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    clearTimeout(pending.timer);
    pending.reject(new Error(reason));
  }
}
