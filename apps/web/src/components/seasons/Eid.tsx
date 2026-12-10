/**
 * Eid: a night of twinkling stars behind the page with a crescent moon in
 * the corner and a faint star pattern below; little stars and crescents
 * along the top bar; a crescent with three lanterns hanging from it at the
 * foot of the sidebar; "Eid Mubarak" beside the greeting on Home; a crescent
 * and star on the logo and a lantern on empty pages.
 *
 * Loaded only while the season is on (see `season-art.ts`). The stars stay
 * behind the cards and the text, and stop in a hidden tab. With reduced
 * motion they shine steadily, and nothing sways.
 */

import type { CSSProperties } from 'react'
import { useLocation } from 'react-router-dom'
import { prefersReducedMotion } from '../../lib/motion'
import { loadScriptFont } from './season-font'
import './eid.css'

loadScriptFont()

/** Small seeded generator, so the sky is the same on every render. */
function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

const random = seeded(1448)

const STARS = Array.from({ length: 40 }, () => ({
  x: `${(random() * 100).toFixed(2)}%`,
  y: `${(random() * 70).toFixed(2)}%`,
  size: `${(1 + random() * 1.8).toFixed(1)}px`,
  delay: `${(-random() * 6).toFixed(1)}s`,
  duration: `${(3 + random() * 4).toFixed(1)}s`,
}))

/** Enough charms for the widest top bar; the string is clipped to it. */
const CHARMS = Array.from({ length: 60 }, (_, index) => index)

/** A crescent, as one path: the outer circle less an offset inner one. */
const CRESCENT = 'M20 2a18 18 0 1 0 14 29.5A14.5 14.5 0 1 1 25.5 3 18 18 0 0 0 20 2z'

/** A five-pointed star of radius 1 around 0,0. */
const STAR = 'M0-1 .29-.4.95-.31.47.15.59.81 0 .5-.59.81-.47.15-.95-.31-.29-.4z'

/** An eight-pointed star of two squares, as in the tile pattern. */
function Khatam({ x, y, r }: { x: number; y: number; r: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect className="eid-pattern__star" x={-r} y={-r} width={r * 2} height={r * 2} />
      <rect className="eid-pattern__star" x={-r} y={-r} width={r * 2} height={r * 2} transform="rotate(45)" />
    </g>
  )
}

export function Backdrop() {
  const still = prefersReducedMotion()
  return (
    <span className="eid-backdrop">
      <span className="eid-stars">
        {STARS.map((star, index) => (
          <span
            key={index}
            className={still ? 'eid-star eid-star--still' : 'eid-star'}
            style={
              {
                '--x': star.x,
                '--y': star.y,
                '--size': star.size,
                '--delay': star.delay,
                '--duration': star.duration,
              } as CSSProperties
            }
          />
        ))}
      </span>
      <svg className="eid-moon" viewBox="0 0 40 40" focusable="false">
        <path d={CRESCENT} />
      </svg>
      <svg className="eid-pattern" viewBox="0 0 480 60" preserveAspectRatio="xMidYMax slice" focusable="false">
        {Array.from({ length: 10 }, (_, index) => (
          <Khatam key={index} x={24 + index * 48} y={36} r={11} />
        ))}
        <path className="eid-pattern__line" d="M0 60V36h480v24" />
      </svg>
    </span>
  )
}

export function TopBar() {
  const { pathname } = useLocation()
  // The charms twinkle again on each new page, then shine steady.
  return (
    <span className="eid-charms" key={pathname}>
      <span className="eid-charms__wire" />
      {CHARMS.map((index) => (
        <span key={index} className="eid-charm" />
      ))}
    </span>
  )
}

/** A fanous lantern hanging from 0,0 by a chain of `chain`, about 14 wide. */
function Lantern({ x, chain, index = 0 }: { x: number; chain: number; index?: number }) {
  return (
    <g transform={`translate(${x} 0)`}>
      <g className="eid-lantern" style={{ '--i': index } as CSSProperties}>
        <path className="eid-lantern__chain" d={`M0 0v${chain}`} />
        <path className="eid-lantern__top" d={`M-2 ${chain}h4l5 7h-14z`} />
        <path className="eid-lantern__glass" d={`M-6 ${chain + 7}h12l2 14-8 6-8-6z`} />
        <path className="eid-lantern__frame" d={`M-6 ${chain + 7}h12l2 14-8 6-8-6zM0 ${chain + 7}v20M-7 ${chain + 15}h14`} />
        <path className="eid-lantern__finial" d={`M0 ${chain + 27}v4`} />
      </g>
    </g>
  )
}

/** A crescent and star with three lanterns hanging beside it. */
export function Sidebar() {
  return (
    <svg className="eid-court" viewBox="0 0 216 104" width="100%" height="100%" focusable="false">
      <path className="eid-court__beam" d="M60 3h150" />
      <g transform="translate(6 14) scale(1.9)">
        <path className="eid-moon__shape" d={CRESCENT} />
      </g>
      <path className="eid-court__star" d={STAR} transform="translate(62 40) scale(7)" />
      <path className="eid-court__star eid-court__star--small" d={STAR} transform="translate(46 70) scale(4)" />
      <g transform="translate(0 3)">
        <Lantern x={100} chain={22} index={0} />
        <Lantern x={140} chain={44} index={1} />
        <Lantern x={180} chain={14} index={2} />
      </g>
    </svg>
  )
}

/** A crescent with its star, and the season's wishes. */
export function Greeting() {
  return (
    <span className="eid-greeting">
      <svg className="eid-greeting__moon" viewBox="0 0 48 40" focusable="false">
        <path className="eid-moon__shape" d={CRESCENT} />
        <path className="eid-court__star" d={STAR} transform="translate(38 14) scale(5)" />
      </svg>
      <span className="eid-greeting__words">Eid Mubarak</span>
    </span>
  )
}

/** A crescent and star, perched on the logo's corner. */
export function Mark() {
  return (
    <svg className="eid-mark" viewBox="0 0 32 26" width="100%" height="100%" focusable="false">
      <g transform="translate(2 1) scale(0.6) rotate(-20 20 20)">
        <path className="eid-mark__moon" d={CRESCENT} />
      </g>
      <path className="eid-mark__star" d={STAR} transform="translate(22 9) scale(4.2)" />
    </svg>
  )
}

/** A small lantern in the corner of an empty page. */
export function Empty() {
  return (
    <svg className="eid-mini" viewBox="-20 0 40 48" width="100%" height="100%" focusable="false">
      <g transform="scale(1.35)">
        <Lantern x={0} chain={3} />
      </g>
    </svg>
  )
}
