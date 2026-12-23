/**
 * The desktop app's side of the page, if there is one.
 *
 * `apps/desktop` exposes `window.scribeDesktop` through its preload script.
 * Nothing else about the desktop app is visible here: the page is the same
 * website either way, and only the Google button behaves differently, because
 * Google refuses to sign anyone in inside an app window.
 */

export interface DesktopSignInHandoff {
  /** The one-time code the browser was given. */
  code: string;
  /** The value the app made, which the API checks the code against. */
  state: string;
}

export interface ScribeDesktop {
  platform: string;
  /**
   * Opens the sign-in page in the person's default browser and resolves with
   * the code it sends back, or rejects if they give up or it times out.
   */
  openSignIn: () => Promise<DesktopSignInHandoff>;
  /** Tells the window what colours its title bar buttons sit on. */
  setTitleBarColors?: (colors: { color: string; symbolColor: string }) => void;
}

declare global {
  interface Window {
    scribeDesktop?: ScribeDesktop;
  }
}

export function getDesktop(): ScribeDesktop | null {
  return typeof window !== "undefined" &&
    typeof window.scribeDesktop?.openSignIn === "function"
    ? window.scribeDesktop
    : null;
}

/** What `/desktop-sign-in` accepts as a `state`: the app's random value. */
export function isValidHandoffState(value: string | null): value is string {
  return value !== null && /^[A-Za-z0-9_-]{16,128}$/.test(value);
}

/** Hands the code to the app: the operating system routes `scribe://` to it. */
export function openDesktopApp(code: string, state: string): void {
  window.location.href = `scribe://auth?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`;
}

/**
 * Dresses the page for the app window, which has no system title bar: marks
 * the document so `styles/desktop.css` can draw one, and keeps the window
 * buttons (Windows and Linux) in step with the page's colours, which change
 * with the theme and the seasons. Does nothing in a browser.
 */
export function installDesktopChrome(): void {
  const desktop = getDesktop();
  if (!desktop) return;
  const root = document.documentElement;
  root.classList.add(
    "is-desktop",
    desktop.platform === "darwin" ? "is-desktop-mac" : "is-desktop-overlay",
  );
  if (!desktop.setTitleBarColors) return;

  let queued = false;
  const sync = () => {
    queued = false;
    const style = getComputedStyle(document.body);
    desktop.setTitleBarColors?.({
      color: style.backgroundColor,
      symbolColor: style.color,
    });
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(sync);
  };
  new MutationObserver(queue).observe(root, {
    attributes: true,
    attributeFilter: ["class", "data-theme", "data-season", "style"],
  });
  window
    .matchMedia("(prefers-color-scheme: dark)")
    .addEventListener("change", queue);
  queue();
}
