/**
 * Theme preference: light, dark, or follow the system.
 *
 * The resolved value is stamped on `<html data-theme>` so the whole stylesheet
 * switches at once. `public/theme-init.js` applies the stored value before first paint,
 * which is why there is no flash of the wrong theme on load.
 *
 * The colour theme (Violet, Forest, Ocean, Amber) is stamped beside it as
 * `<html data-accent>`, the same way. A seasonal theme (see `lib/seasons.ts`)
 * is `<html data-season>`; its colours stand in for the reader's own while it
 * shows.
 */

import { createContext, useContext } from 'react'
import type { Season, SeasonId, SeasonRun, SeasonSource } from './seasons'
import type { WipeOrigin } from './motion'

export const THEME_STORAGE_KEY = 'scribe:theme'

/* Colour themes ------------------------------------------------------------ */

export const ACCENT_STORAGE_KEY = 'scribe:accent'

/**
 * The colour themes. Violet is what `index.css` already says; each of the
 * others is a block in `styles/themes.css` that recolours the whole app.
 * `themeColor` is the installed app's title bar (the light brand colour,
 * which `themes.test.ts` checks). The script in `public/theme-init.js` lists
 * the ids again.
 */
export const ACCENTS = [
  { id: 'violet', name: 'Violet', themeColor: '#6a4cc0' },
  { id: 'forest', name: 'Forest', themeColor: '#246a49' },
  { id: 'ocean', name: 'Ocean', themeColor: '#1b5f9a' },
  { id: 'amber', name: 'Amber', themeColor: '#9a490a' },
] as const

export type Accent = (typeof ACCENTS)[number]['id']
export type AccentInfo = (typeof ACCENTS)[number]

/** Today's colours, and what anyone who never opens Settings sees. */
export const DEFAULT_ACCENT: Accent = 'violet'

export function findAccent(id: string | null | undefined): AccentInfo | null {
  return ACCENTS.find((accent) => accent.id === id) ?? null
}

export function readStoredAccent(): Accent {
  try {
    return findAccent(localStorage.getItem(ACCENT_STORAGE_KEY))?.id ?? DEFAULT_ACCENT
  } catch {
    return DEFAULT_ACCENT
  }
}

export const THEME_PREFERENCES = ['light', 'dark', 'system'] as const
export type ThemePreference = (typeof THEME_PREFERENCES)[number]
export type ResolvedTheme = 'light' | 'dark'

export interface ThemeContextValue {
  preference: ThemePreference
  resolved: ResolvedTheme
  /** With an `origin`, the change wipes out from it rather than fading. */
  setPreference: (preference: ThemePreference, origin?: WipeOrigin) => void
  /** Flips between light and dark, leaving `system` behind. */
  toggle: (origin?: WipeOrigin) => void
  /** The reader's colour theme. A seasonal theme shows instead while it's on. */
  accent: Accent
  /**
   * Shows this colour now: also drops a picked festival, and turns off this
   * year's birthday theme if it is on.
   */
  setAccent: (accent: Accent) => void
  /** The seasonal theme showing now, or null. */
  season: Season | null
  /** Why it shows: a `?season=` preview, the reader's pick, or their birthday. */
  seasonSource: SeasonSource | null
  /** The run it shows for, so its last day can be named. Null for a preview. */
  seasonRun: SeasonRun | null
  /**
   * The seasonal themes Settings lists today: the festivals on offer, and the
   * birthday theme during the reader's birthday week.
   */
  offeredSeasons: { season: Season; run: SeasonRun }[]
  /** The next festival to be offered, for Settings to name when none is. */
  upcomingSeason: { season: Season; run: SeasonRun } | null
  /** Shows an offered seasonal theme until its last day. */
  pickSeason: (id: SeasonId) => void
  /**
   * A seasonal theme the reader has not been told about yet: a festival on
   * offer that is not on, or the birthday theme that just came on by itself.
   */
  seasonNotice: { season: Season; run: SeasonRun } | null
  /** Answers the notice, so it does not show again for that run. */
  dismissSeasonNotice: () => void
}

export const ThemeContext = createContext<ThemeContextValue | null>(null)

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext)
  if (!context) throw new Error('useTheme must be used inside <ThemeProvider>.')
  return context
}

export function readStoredPreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    if (stored && (THEME_PREFERENCES as readonly string[]).includes(stored)) {
      return stored as ThemePreference
    }
  } catch {
    // Private mode or blocked storage: fall back to following the system.
  }
  return 'system'
}

export function systemTheme(): ResolvedTheme {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  return preference === 'system' ? systemTheme() : preference
}
