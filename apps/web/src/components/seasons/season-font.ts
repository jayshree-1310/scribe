/**
 * The script face a season writes its greeting in (Great Vibes).
 *
 * Requested from Google Fonts, like the app's own faces in `index.html`, but
 * only when a season that uses it loads, so nobody downloads it otherwise.
 * Until it arrives (or if it never does) the greeting falls back to the
 * system's script face; see `--season-script` in `seasons.css`.
 */

const HREF = 'https://fonts.googleapis.com/css2?family=Great+Vibes&display=swap'

let requested = false

export function loadScriptFont() {
  if (requested || typeof document === 'undefined') return
  requested = true
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = HREF
  link.crossOrigin = 'anonymous'
  document.head.append(link)
}
