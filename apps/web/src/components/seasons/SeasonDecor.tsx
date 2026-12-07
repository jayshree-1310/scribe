import { useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { decoratesPath, formatSeasonDay, type SeasonId } from '../../lib/seasons'
import { useTheme } from '../../lib/theme'
import { useToast } from '../../lib/toast'
import { DropdownMenu, MenuItem, MenuSeparator } from '../ui/DropdownMenu'
import { Icon } from '../ui/Icon'
import {
  SEASON_ART,
  SeasonDecorContext,
  type SeasonArt,
  type SeasonSlotName,
} from './season-art'
import './seasons.css'

/**
 * Loads the season's decorations while it is on, and says where they may go.
 * Mounted once, around the app shell: decorations belong to the app's frame,
 * never the reader, the editor, moderation or admin pages.
 */
export function SeasonDecorProvider({ children }: { children: ReactNode }) {
  const { season } = useTheme()
  const { pathname } = useLocation()
  const art = useSeasonArt(season?.id ?? null)
  const decorates = decoratesPath(pathname)

  // Nothing keeps moving in a tab nobody is looking at.
  useEffect(() => {
    if (!season) return
    const root = document.documentElement
    const sync = () => root.toggleAttribute('data-season-paused', document.hidden)
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      document.removeEventListener('visibilitychange', sync)
      root.removeAttribute('data-season-paused')
    }
  }, [season])

  const value = useMemo(
    () => (season && art && decorates ? { season, art } : null),
    [season, art, decorates],
  )

  // For a season's stylesheet to dress things it has no slot in (a hat on
  // the chat button), only where decorations are allowed.
  useEffect(() => {
    if (!value) return
    const root = document.documentElement
    root.dataset.seasonDecor = value.season.id
    return () => {
      delete root.dataset.seasonDecor
    }
  }, [value])

  return <SeasonDecorContext.Provider value={value}>{children}</SeasonDecorContext.Provider>
}

function useSeasonArt(id: SeasonId | null): SeasonArt | null {
  const [loaded, setLoaded] = useState<{ id: SeasonId; art: SeasonArt } | null>(null)

  useEffect(() => {
    if (!id) return
    let active = true
    SEASON_ART[id]()
      .then((art) => {
        if (active) setLoaded({ id, art })
      })
      .catch(() => {
        // Decorations are a nicety: if the chunk fails to load (offline, a
        // deploy in between), the season's colours still apply.
      })
    return () => {
      active = false
    }
  }, [id])

  return loaded && loaded.id === id ? loaded.art : null
}

/** Turns decorations off for everything inside, such as a dialog. */
export function NoSeasonDecor({ children }: { children: ReactNode }) {
  return <SeasonDecorContext.Provider value={null}>{children}</SeasonDecorContext.Provider>
}

/**
 * Where a season may draw. Hidden from assistive technology and from the
 * pointer: decorations never cover text or a control, and never take a click.
 */
export function SeasonSlot({ name }: { name: SeasonSlotName }) {
  const decor = useContext(SeasonDecorContext)
  const Art = decor?.art[name]
  if (!decor || !Art) return null

  return (
    <span className={`season-art season-art--${name.toLowerCase()}`} data-season-art={decor.season.id} aria-hidden="true">
      <Art />
    </span>
  )
}

/**
 * The season's mark on the logo (a Santa hat at Christmas, a starburst at
 * New Year). Tapping it opens a
 * small popover with the season's greeting and the way to turn seasons off.
 */
export function SeasonMark() {
  const decor = useContext(SeasonDecorContext)
  const { seasonRun, seasonSource, turnOffSeasons } = useTheme()
  const { showToast } = useToast()
  const navigate = useNavigate()
  if (!decor) return null

  const { season, art } = decor
  const Mark = art.Mark

  return (
    <span className="season-mark" data-season-art={season.id}>
      <DropdownMenu
        label={`${season.name} at Scribe`}
        align="start"
        escapesOverflow
        trigger={(props) => (
          <button
            {...props}
            type="button"
            className="season-mark__button"
            aria-label={`${season.name} at Scribe`}
          >
            <Mark />
          </button>
        )}
      >
        <div className="dropdown__header">
          <p className="dropdown__name">{season.greeting}</p>
          <p className="dropdown__handle">
            {seasonRun
              ? `Until ${formatSeasonDay(seasonRun.end)}`
              : seasonSource === 'picked'
                ? 'Your seasonal theme'
                : 'Preview'}
          </p>
        </div>
        <MenuSeparator />
        <MenuItem
          icon={<Icon name="settings" size="1rem" />}
          onSelect={() => navigate('/settings?section=appearance')}
        >
          Appearance settings
        </MenuItem>
        <MenuItem
          icon={<Icon name="eye-off" size="1rem" />}
          onSelect={() => {
            turnOffSeasons()
            showToast({
              message: 'Seasonal themes are off. Pick one again in Settings, under Appearance.',
            })
          }}
        >
          Turn off seasonal themes
        </MenuItem>
      </DropdownMenu>
    </span>
  )
}
