/**
 * Christmas: light snow at the top of the page, a string of lights along the
 * top bar, a Santa hat on the logo and a small tree on empty pages.
 *
 * Loaded only while the season is on (see `season-art.ts`). Nothing loops
 * where the reader is looking: the snow falls for a few seconds after a page
 * opens and stops, and the lights twinkle a few times and then stay lit. With
 * reduced motion the hat, lights and tree are still there, standing still,
 * and there is no snow.
 */

import type { CSSProperties } from 'react'
import { useLocation } from 'react-router-dom'
import { prefersReducedMotion } from '../../lib/motion'
import './christmas.css'

/** Small seeded generator, so the flakes are the same on every render. */
function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

const random = seeded(1225)
const FLAKES = Array.from({ length: 36 }, () => ({
  x: `${(random() * 100).toFixed(1)}%`,
  size: `${(3 + random() * 4).toFixed(1)}px`,
  delay: `${(random() * 2.2).toFixed(2)}s`,
  duration: `${(3.2 + random() * 2.3).toFixed(2)}s`,
  drift: `${Math.round(random() * 48 - 24)}px`,
  fall: `${Math.round(28 + random() * 22)}vh`,
  opacity: (0.55 + random() * 0.4).toFixed(2),
}))

/** Enough bulbs for the widest screen; the string is clipped to the bar. */
const BULBS = Array.from({ length: 60 }, (_, index) => index)

export function Overlay() {
  const { pathname } = useLocation()
  if (prefersReducedMotion()) return null
  // Keyed on the page, so the snow falls again each time one opens.
  return <Snow key={pathname} />
}

function Snow() {
  return (
    <span className="xmas-snow">
      {FLAKES.map((flake, index) => (
        <span
          key={index}
          className="xmas-snow__flake"
          style={
            {
              '--x': flake.x,
              '--size': flake.size,
              '--delay': flake.delay,
              '--duration': flake.duration,
              '--drift': flake.drift,
              '--fall': flake.fall,
              '--opacity': flake.opacity,
            } as CSSProperties
          }
        />
      ))}
    </span>
  )
}

export function TopBar() {
  const { pathname } = useLocation()
  // The lights twinkle again on each new page, then stay lit.
  return (
    <span className="xmas-lights" key={pathname}>
      <span className="xmas-lights__wire" />
      {BULBS.map((index) => (
        <span key={index} className="xmas-lights__bulb" />
      ))}
    </span>
  )
}

/** A Santa hat, perched on the logo's corner. */
export function Mark() {
  return (
    <svg className="xmas-hat" viewBox="0 0 32 26" width="100%" height="100%" focusable="false">
      <path
        className="xmas-hat__cone"
        d="M5 19C6 10 11 3.5 18 3.5c5 0 8.5 3.5 10 9l-3 1c-1-2.5-2.5-3.5-4-3-1 2.5.5 6 4 8.5z"
      />
      <rect className="xmas-hat__fur" x="3" y="17.5" width="24" height="6" rx="3" />
      <circle className="xmas-hat__fur" cx="27.4" cy="13.6" r="3.1" />
    </svg>
  )
}

/** A small tree in the corner of an empty page. */
export function Empty() {
  return (
    <svg className="xmas-tree" viewBox="0 0 40 48" width="100%" height="100%" focusable="false">
      <path className="xmas-tree__trunk" d="M17.5 39h5v6.5a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1z" />
      <path className="xmas-tree__low" d="M20 18 35 38.5a1 1 0 0 1-.8 1.5H5.8a1 1 0 0 1-.8-1.5z" />
      <path className="xmas-tree__mid" d="M20 11 31 26.5a1 1 0 0 1-.8 1.5H9.8a1 1 0 0 1-.8-1.5z" />
      <path className="xmas-tree__top" d="M20 5.5 27.5 16a1 1 0 0 1-.8 1.5H13.3a1 1 0 0 1-.8-1.5z" />
      <circle className="xmas-tree__bauble xmas-tree__bauble--red" cx="14" cy="34" r="1.9" />
      <circle className="xmas-tree__bauble xmas-tree__bauble--gold" cx="25.5" cy="31.5" r="1.7" />
      <circle className="xmas-tree__bauble xmas-tree__bauble--red" cx="22" cy="22.5" r="1.6" />
      <circle className="xmas-tree__bauble xmas-tree__bauble--gold" cx="16.5" cy="15.5" r="1.4" />
      <path
        className="xmas-tree__star"
        d="m20 .8 1.5 3.1 3.4.4-2.5 2.3.7 3.4-3.1-1.7-3.1 1.7.7-3.4-2.5-2.3 3.4-.4z"
      />
    </svg>
  )
}
