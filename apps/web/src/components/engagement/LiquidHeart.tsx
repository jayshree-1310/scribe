import { useId } from 'react'
import { cn } from '../../lib/cn'

/** The same heart as `Icon`'s `heart`, so the two never drift apart. */
const HEART =
  'M12 20s-7.5-4.4-7.5-9.3A4.2 4.2 0 0 1 12 8a4.2 4.2 0 0 1 7.5 2.7C19.5 15.6 12 20 12 20z'

/*
 * A wavy surface four periods wide (each 6 units), filled down past the
 * heart's bottom. The animation slides it one period sideways, so the
 * motion loops without a seam.
 */
const WAVE = 'M-6 6q1.5-1.6 3 0t3 0t3 0t3 0t3 0t3 0t3 0t3 0t3 0t3 0t3 0t3 0V26H-6z'

/** Where the splash droplets fly to, from the heart's top. */
const DROPS = [
  { dx: -7, dy: -5, r: 1.1 },
  { dx: -3.5, dy: -8, r: 0.9 },
  { dx: 0.5, dy: -9, r: 1.2 },
  { dx: 4, dy: -7.5, r: 0.9 },
  { dx: 7.5, dy: -4, r: 1.1 },
]

export type HeartMotion = 'fill' | 'drain' | null

/**
 * The like button's heart. Empty or full on its own; given a `motion`, it
 * shows the change: liquid rising to the brim and splashing when liked,
 * draining out when the like is taken back.
 *
 * Colour is `currentColor`, so the button's own colours (the theme's accent,
 * the reading theme inside the reader) decide what the liquid is.
 * Re-mount with a new `key` to play the motion again.
 */
export function LiquidHeart({
  full,
  motion,
  size = '1em',
}: {
  full: boolean
  motion: HeartMotion
  size?: string
}) {
  const clip = `lheart-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  return (
    <svg
      className={cn(
        'lheart',
        full && 'is-full',
        motion === 'fill' && 'is-filling',
        motion === 'drain' && 'is-draining',
      )}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <clipPath id={clip}>
          <path d={HEART} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        <g className="lheart__level">
          <path className="lheart__wave lheart__wave--back" d={WAVE} />
          <path className="lheart__wave" d={WAVE} />
        </g>
      </g>
      <path
        className="lheart__outline"
        d={HEART}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {motion === 'fill' ? (
        <g className="lheart__drops">
          {DROPS.map((drop, index) => (
            <circle
              key={index}
              className="lheart__drop"
              cx={12}
              cy={8.5}
              r={drop.r}
              style={{ '--dx': `${drop.dx}px`, '--dy': `${drop.dy}px` } as React.CSSProperties}
            />
          ))}
        </g>
      ) : null}
    </svg>
  )
}
