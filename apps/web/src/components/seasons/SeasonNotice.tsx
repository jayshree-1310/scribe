import { useLocation, useNavigate } from 'react-router-dom'
import { BIRTHDAY_SEASON, decoratesPath, formatSeasonDay } from '../../lib/seasons'
import { useTheme } from '../../lib/theme'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'
import './seasons.css'

/**
 * Says when a seasonal theme is ready: "The Christmas theme is here, until
 * 26 December", with Try it (which puts it on) and Not now. During the
 * reader's birthday week the theme is already on, so it says so instead,
 * with Change (to Settings → Appearance) and Keep it.
 *
 * Once per run per browser, whichever button is pressed (`scribe:season-told`,
 * see `seasonToTell` in `lib/seasons.ts`); until one is, it waits on each page
 * in the app's frame. Never in the reader, the editor, moderation or admin.
 */
export function SeasonNotice() {
  const { seasonNotice, dismissSeasonNotice, pickSeason } = useTheme()
  const { pathname } = useLocation()
  const navigate = useNavigate()

  if (!seasonNotice || !decoratesPath(pathname)) return null

  const { season, run } = seasonNotice
  const isBirthday = season.id === BIRTHDAY_SEASON.id

  return (
    <div className="season-notice" role="status" data-season-notice={season.id}>
      <span className="season-notice__icon">
        <Icon name="sparkle" size="1rem" />
      </span>

      <p className="season-notice__text">
        {isBirthday ? (
          <>
            <strong>Happy birthday week!</strong> Scribe dressed up for you.
          </>
        ) : (
          <>
            <strong>{`The ${season.name} theme is here,`}</strong>
            {` until ${formatSeasonDay(run.end)}.`}
          </>
        )}
      </p>

      <div className="season-notice__actions">
        {isBirthday ? (
          <>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                dismissSeasonNotice()
                navigate('/settings?section=appearance')
              }}
            >
              Change
            </Button>
            <Button size="sm" variant="ghost" onClick={dismissSeasonNotice}>
              Keep it
            </Button>
          </>
        ) : (
          <>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                dismissSeasonNotice()
                pickSeason(season.id)
              }}
            >
              Try it
            </Button>
            <Button size="sm" variant="ghost" onClick={dismissSeasonNotice}>
              Not now
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
