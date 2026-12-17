/**
 * Motion helpers shared by the page and theme transitions.
 *
 * Both read the motion tokens from `index.css` rather than restating them, so
 * the reduced-motion override there (`--dur*: 1ms`) applies here too.
 */

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/** A `--dur*` token in milliseconds, or the fallback if it cannot be read. */
export function motionToken(name: string, fallback: number): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  const value = Number.parseFloat(raw)
  return Number.isFinite(value) ? value : fallback
}

const THEME_FADE_CLASS = 'theme-fading'
const THEME_WIPE_CLASS = 'theme-wiping'
let themeFadeTimer: number | undefined

/** A point on screen, in viewport pixels, that a theme wipe grows out of. */
export interface WipeOrigin {
  x: number
  y: number
}

/**
 * The middle of the control that was pressed. The middle rather than the
 * pointer, so a keyboard press starts in the same place as a click.
 */
export function wipeOriginOf(element: Element): WipeOrigin {
  const rect = element.getBoundingClientRect()
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

/**
 * Runs `update` -- which must change the theme synchronously -- as a cross-fade
 * from the old palette to the new one instead of a one-frame flip.
 *
 * Where the View Transitions API exists, the browser snapshots the page, runs
 * the update, and cross-fades the two (styled in `index.css`). Elsewhere every
 * element's colours ease across for the length of the fade, which is close
 * enough. With reduced motion requested, the switch is simply instant.
 *
 * Given an `origin`, the new palette instead grows out of that point as a
 * circle until it covers the page: the light/dark switch, started from the
 * control that was pressed. Without View Transitions it falls back to the fade.
 */
export function transitionTheme(update: () => void, origin?: WipeOrigin): void {
  if (prefersReducedMotion()) {
    update()
    return
  }

  const root = document.documentElement

  if (typeof document.startViewTransition === 'function') {
    if (!origin) {
      document.startViewTransition(update)
      return
    }

    // The class turns off the default cross-fade so the new snapshot is drawn
    // whole, and only the clip below reveals it.
    root.classList.add(THEME_WIPE_CLASS)
    const transition = document.startViewTransition(update)
    const radius = Math.hypot(
      Math.max(origin.x, window.innerWidth - origin.x),
      Math.max(origin.y, window.innerHeight - origin.y),
    )
    transition.ready
      .then(() => {
        root.animate(
          {
            clipPath: [
              `circle(0px at ${origin.x}px ${origin.y}px)`,
              `circle(${radius}px at ${origin.x}px ${origin.y}px)`,
            ],
          },
          {
            duration: motionToken('--dur-wipe', 620),
            easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
            pseudoElement: '::view-transition-new(root)',
          },
        )
      })
      .catch(() => {
        // Skipped (another transition started, or the tab was hidden): the
        // update has still run, so the page is already in the new theme.
      })
    transition.finished.finally(() => root.classList.remove(THEME_WIPE_CLASS))
    return
  }

  root.classList.add(THEME_FADE_CLASS)
  update()
  window.clearTimeout(themeFadeTimer)
  themeFadeTimer = window.setTimeout(
    () => root.classList.remove(THEME_FADE_CLASS),
    motionToken('--dur-theme', 360),
  )
}
