import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { transitionTheme, type WipeOrigin } from '../../lib/motion'
import { useAuth } from '../../lib/auth'
import {
  BIRTHDAY_SEASON,
  BIRTHDAY_SKIP_KEY,
  RETIRED_SEASON_KEYS,
  SEASON_PICK_KEY,
  SEASON_SHOWN_KEY,
  SEASON_TOLD_KEY,
  addSeasonTold,
  birthdayRunOn,
  clearSeasonPreview,
  findSeason,
  formatSeasonPick,
  localDateKey,
  nextMidnight,
  nextSeason,
  offeredRun,
  readBirthdaySkip,
  readSeasonPick,
  readSeasonPreview,
  readSeasonTold,
  resolveSeason,
  runKey,
  seasonToTell,
  seasonsOffered,
  type Season,
  type SeasonId,
  type SeasonRun,
} from '../../lib/seasons'
import { loadSeasonsOff, useSeasonsOff } from '../../lib/seasons-off'
import {
  ACCENT_STORAGE_KEY,
  DEFAULT_ACCENT,
  THEME_STORAGE_KEY,
  ThemeContext,
  findAccent,
  readStoredAccent,
  readStoredPreference,
  systemTheme,
  type Accent,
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

  const setPreference = useCallback((next: ThemePreference, origin?: WipeOrigin) => {
    changeTheme(next === 'system' ? systemTheme() : next, () => setPreferenceState(next), origin)
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // Storage can be unavailable; the choice still applies for this session.
    }
  }, [])

  const toggle = useCallback(
    (origin?: WipeOrigin) => {
      setPreference(resolved === 'dark' ? 'light' : 'dark', origin)
    },
    [resolved, setPreference],
  )

  /* Colour theme -------------------------------------------------------- */

  const [accent, setAccentState] = useState<Accent>(readStoredAccent)

  // Violet is what the stylesheet says with no attribute at all.
  useLayoutEffect(() => {
    const root = document.documentElement
    if (accent === DEFAULT_ACCENT) delete root.dataset.accent
    else root.dataset.accent = accent
  }, [accent])

  /* Seasonal themes ----------------------------------------------------- */

  // The birthday belongs to the account, so it follows the reader to every
  // device they sign in on; signed out, there is none.
  const { session } = useAuth()
  const birthdayMonth = session?.user.birthday?.month ?? null
  const birthdayDay = session?.user.birthday?.day ?? null
  const birthday = useMemo(
    () => (birthdayMonth && birthdayDay ? { month: birthdayMonth, day: birthdayDay } : null),
    [birthdayMonth, birthdayDay],
  )

  const [seasonPick, setSeasonPick] = useState(readSeasonPick)
  const [birthdaySkip, setBirthdaySkip] = useState(readBirthdaySkip)
  // Read once: a `?season=` link sets it, and it lasts for the tab (or until
  // the reader changes anything in Settings).
  const [preview, setPreview] = useState(() => readSeasonPreview(window.location.search))
  // The local day the calendar is read for; moves on at midnight.
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const wait = nextMidnight(now).getTime() - Date.now() + 1000
    const timer = window.setTimeout(() => setNow(new Date()), Math.max(wait, 1000))
    return () => window.clearTimeout(timer)
  }, [now])

  // Seasons used to come on by themselves, with a switch to stop them. That
  // switch, and the run a reader skipped, mean nothing now.
  useEffect(() => {
    for (const key of RETIRED_SEASON_KEYS) store(key, null)
  }, [])

  // Festivals an administrator has switched off (I-74); read once per load.
  const seasonsOff = useSeasonsOff()
  useEffect(() => {
    void loadSeasonsOff()
  }, [])

  const showing = useMemo(
    () => resolveSeason(now, { preview, pick: seasonPick, birthday, birthdaySkip }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `seasonsOff` changes what `resolveSeason` reads
    [now, preview, seasonPick, birthday, birthdaySkip, seasonsOff],
  )
  const season = showing?.season ?? null
  const seasonSource = showing?.source ?? null
  const seasonRun = showing?.run ?? null
  const birthdayRun = useMemo(() => (birthday ? birthdayRunOn(now, birthday) : null), [now, birthday])
  const offeredSeasons = useMemo(
    () => [
      ...(birthdayRun ? [{ season: BIRTHDAY_SEASON, run: birthdayRun }] : []),
      ...seasonsOffered(now),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see `showing`
    [now, birthdayRun, seasonsOff],
  )
  // eslint-disable-next-line react-hooks/exhaustive-deps -- see `showing`
  const upcomingSeason = useMemo(() => nextSeason(now), [now, seasonsOff])

  // Before paint, so the first frame React draws already has the season's
  // colours. (Before React, the script in `public/theme-init.js` has painted the
  // page from the hint below.)
  useLayoutEffect(() => {
    const root = document.documentElement
    if (season) root.dataset.season = season.id
    else delete root.dataset.season
  }, [season])

  // The hint for next time, with the last day it holds for. A preview is only
  // for this tab, so it leaves the hint as it was.
  useEffect(() => {
    if (seasonSource === 'preview') return
    store(SEASON_SHOWN_KEY, season && seasonRun ? `${season.id}|${localDateKey(seasonRun.end)}` : null)
  }, [season, seasonSource, seasonRun])

  // The installed app's title bar follows the colours.
  useEffect(() => {
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', season?.themeColor ?? findAccent(accent)?.themeColor ?? '')
  }, [season, accent])

  /* The notice when a theme is ready ------------------------------------ */

  const [seasonTold, setSeasonTold] = useState(readSeasonTold)

  const markTold = useCallback((told: { season: Season; run: SeasonRun }) => {
    const key = runKey(told.season, told.run)
    setSeasonTold((current) => {
      if (current.includes(key)) return current
      const next = addSeasonTold(current, key)
      store(SEASON_TOLD_KEY, next.join(' '))
      return next
    })
  }, [])

  const seasonNotice = useMemo(
    () => seasonToTell(offeredSeasons, showing, seasonTold),
    [offeredSeasons, showing, seasonTold],
  )

  const dismissSeasonNotice = useCallback(() => {
    if (seasonNotice) markTold(seasonNotice)
  }, [seasonNotice, markTold])

  const setAccent = useCallback(
    (next: Accent) => {
      store(ACCENT_STORAGE_KEY, next)
      store(SEASON_PICK_KEY, null)
      clearSeasonPreview()
      // Picking a colour in the birthday week ends this year's birthday theme;
      // next year's still comes on by itself.
      const skipping = birthdayRun ? runKey(BIRTHDAY_SEASON, birthdayRun) : birthdaySkip
      if (skipping !== birthdaySkip) store(BIRTHDAY_SKIP_KEY, skipping)
      // A festival the reader picked and then left needs no notice after.
      if (season && seasonSource === 'picked' && seasonRun) markTold({ season, run: seasonRun })
      // The layout effects above stamp the attributes inside the flush, so
      // the cross-fade captures the new colours as its end state.
      fade(() => {
        setPreview(null)
        setSeasonPick(null)
        setBirthdaySkip(skipping)
        setAccentState(next)
      })
    },
    [birthdayRun, birthdaySkip, season, seasonSource, seasonRun, markTold],
  )

  const pickSeason = useCallback(
    (id: SeasonId) => {
      clearSeasonPreview()
      if (id === BIRTHDAY_SEASON.id) {
        // Back to the birthday theme: drop a picked festival and the skip.
        if (!birthdayRun) return
        store(SEASON_PICK_KEY, null)
        store(BIRTHDAY_SKIP_KEY, null)
        fade(() => {
          setPreview(null)
          setSeasonPick(null)
          setBirthdaySkip(null)
        })
        return
      }
      const run = offeredRun(now, id)
      if (!run) return
      const pick = {
        id,
        run: runKey({ id }, run),
        since: localDateKey(now),
      }
      store(SEASON_PICK_KEY, formatSeasonPick(pick))
      // Picked, in Settings or from the notice: nothing more to tell.
      const festival = findSeason(id)
      if (festival) markTold({ season: festival, run })
      fade(() => {
        setPreview(null)
        setSeasonPick(pick)
      })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `offeredRun` reads `seasonsOff`
    [now, birthdayRun, markTold, seasonsOff],
  )

  const value = useMemo(
    () => ({
      preference,
      resolved,
      setPreference,
      toggle,
      accent,
      setAccent,
      season,
      seasonSource,
      seasonRun,
      offeredSeasons,
      upcomingSeason,
      pickSeason,
      seasonNotice,
      dismissSeasonNotice,
    }),
    [
      preference,
      resolved,
      setPreference,
      toggle,
      accent,
      setAccent,
      season,
      seasonSource,
      seasonRun,
      offeredSeasons,
      upcomingSeason,
      pickSeason,
      seasonNotice,
      dismissSeasonNotice,
    ],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

/** Keeps a reader's choice; `null` forgets it. Storage can be unavailable. */
function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // The choice still applies for this session.
  }
}

/**
 * A change of colours as a cross-fade. The layout effects stamp the
 * attributes inside the flush, so the fade's end state has the new colours.
 */
function fade(update: () => void) {
  transitionTheme(() => flushSync(update))
}

/**
 * Applies a theme change as a cross-fade rather than a flip. The state update
 * is flushed and `data-theme` stamped inside the transition, so everything that
 * reads the theme -- the stylesheet and components like the charts -- lands in
 * the same frame the fade captures as its end state. The effect above stamps
 * the same value again afterwards, harmlessly.
 *
 * With an `origin` (a control the reader pressed) the change is a circular
 * wipe out of it instead; the OS flipping on its own has none, and fades.
 */
function changeTheme(nextResolved: ResolvedTheme, update: () => void, origin?: WipeOrigin) {
  const root = document.documentElement
  if (root.dataset.theme === nextResolved) {
    update()
    return
  }

  transitionTheme(() => {
    flushSync(update)
    root.dataset.theme = nextResolved
  }, origin)
}
