import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { transitionTheme } from '../../lib/motion'
import {
  SEASONS_STORAGE_KEY,
  clearSeasonPreview,
  nextMidnight,
  readSeasonPreview,
  nextSeason,
  readSeasonsEnabled,
  resolveSeason,
  seasonOn,
} from '../../lib/seasons'
import {
  DEFAULT_THEME_COLOR,
  THEME_STORAGE_KEY,
  ThemeContext,
  readStoredPreference,
  systemTheme,
  type ResolvedTheme,
  type ThemePreference,
} from '../../lib/theme'

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readStoredPreference)
  const [system, setSystem] = useState<ResolvedTheme>(systemTheme)
  // Read by the OS listener below, which is registered once.
  const preferenceRef = useRef(preference)
  useEffect(() => {
    preferenceRef.current = preference
  }, [preference])

  // Track the OS setting so `system` stays live without a reload.
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (event: MediaQueryListEvent) => {
      const next: ResolvedTheme = event.matches ? 'dark' : 'light'
      // Only fade when the page is actually following the OS.
      if (preferenceRef.current !== 'system') {
        setSystem(next)
        return
      }
      changeTheme(next, () => setSystem(next))
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  const resolved: ResolvedTheme = preference === 'system' ? system : preference

  useEffect(() => {
    document.documentElement.dataset.theme = resolved
  }, [resolved])

  const setPreference = useCallback((next: ThemePreference) => {
    changeTheme(next === 'system' ? systemTheme() : next, () => setPreferenceState(next))
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // Storage can be unavailable; the choice still applies for this session.
    }
  }, [])

  const toggle = useCallback(() => {
    setPreference(resolved === 'dark' ? 'light' : 'dark')
  }, [resolved, setPreference])

  /* Festival seasons ---------------------------------------------------- */

  const [seasonsEnabled, setSeasonsEnabledState] = useState(readSeasonsEnabled)
  // Read once: a `?season=` link sets it, and it lasts for the tab (or until
  // the reader uses the switch).
  const [preview, setPreview] = useState(() => readSeasonPreview(window.location.search))
  // The local day the calendar is read for; moves on at midnight.
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const wait = nextMidnight(now).getTime() - Date.now() + 1000
    const timer = window.setTimeout(() => setNow(new Date()), Math.max(wait, 1000))
    return () => window.clearTimeout(timer)
  }, [now])

  const season = resolveSeason(now, seasonsEnabled, preview)
  // Memoised so the context value keeps its identity between renders.
  const live = useMemo(() => seasonOn(now), [now])
  const seasonRun = season && live?.season.id === season.id ? live.run : null
  const upcomingSeason = useMemo(() => nextSeason(now), [now])

  // Before paint, so the first frame React draws already has the season's
  // colours. (The page before React mounts is only the background, which no
  // season changes.)
  useLayoutEffect(() => {
    const root = document.documentElement
    if (season) root.dataset.season = season.id
    else delete root.dataset.season
  }, [season])

  // The installed app's title bar follows the colours.
  useEffect(() => {
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', season?.themeColor ?? DEFAULT_THEME_COLOR)
  }, [season])

  const setSeasonsEnabled = useCallback(
    (next: boolean) => {
      try {
        localStorage.setItem(SEASONS_STORAGE_KEY, next ? 'on' : 'off')
      } catch {
        // Storage can be unavailable; the choice still applies for this session.
      }
      // Using the switch ends any preview, so it always does what it says.
      clearSeasonPreview()
      const apply = () => {
        setPreview(null)
        setSeasonsEnabledState(next)
      }
      if (resolveSeason(now, next, null)?.id === season?.id) {
        apply()
        return
      }
      // The layout effect above stamps `data-season` inside the flush, so the
      // cross-fade captures the new colours as its end state.
      transitionTheme(() => flushSync(apply))
    },
    [now, season],
  )

  const value = useMemo(
    () => ({
      preference,
      resolved,
      setPreference,
      toggle,
      season,
      seasonRun,
      upcomingSeason,
      seasonsEnabled,
      setSeasonsEnabled,
    }),
    [
      preference,
      resolved,
      setPreference,
      toggle,
      season,
      seasonRun,
      upcomingSeason,
      seasonsEnabled,
      setSeasonsEnabled,
    ],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

/**
 * Applies a theme change as a cross-fade rather than a flip. The state update
 * is flushed and `data-theme` stamped inside the transition, so everything that
 * reads the theme -- the stylesheet and components like the charts -- lands in
 * the same frame the fade captures as its end state. The effect above stamps
 * the same value again afterwards, harmlessly.
 */
function changeTheme(nextResolved: ResolvedTheme, update: () => void) {
  const root = document.documentElement
  if (root.dataset.theme === nextResolved) {
    update()
    return
  }

  transitionTheme(() => {
    flushSync(update)
    root.dataset.theme = nextResolved
  })
}
