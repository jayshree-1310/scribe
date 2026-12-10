/**
 * Diwali: a warm glow behind the page with sky lanterns rising slowly and a
 * rangoli in each corner; diyas along the top bar that glow; a rangoli with
 * three lit diyas under a marigold garland at the foot of the sidebar;
 * "Happy Diwali" beside the greeting on Home; a diya on the logo and a small
 * rangoli on empty pages.
 *
 * Loaded only while the season is on (see `season-art.ts`). The lanterns stay
 * behind the cards and the text, and stop in a hidden tab. With reduced
 * motion nothing rises; the lamps are still lit, standing still.
 */

import type { CSSProperties } from 'react'
import { useLocation } from 'react-router-dom'
import { prefersReducedMotion } from '../../lib/motion'
import { loadScriptFont } from './season-font'
import './diwali.css'

loadScriptFont()

/** Small seeded generator, so the sky is the same on every render. */
function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

const random = seeded(1108)

/** Sky lanterns, each starting part-way up (a negative delay). */
const LANTERNS = Array.from({ length: 8 }, (_, index) => {
  const duration = 34 + random() * 20
  return {
    x: `${(3 + ((index * 12.5 + random() * 6) % 94)).toFixed(1)}%`,
    size: `${(0.9 + random() * 0.7).toFixed(2)}rem`,
    duration: `${duration.toFixed(1)}s`,
    delay: `${(-random() * duration).toFixed(1)}s`,
    sway: `${Math.round(14 + random() * 22)}px`,
  }
})

/** Enough diyas for the widest top bar; the row is clipped to it. */
const DIYAS = Array.from({ length: 60 }, (_, index) => index)

/** Petals around a centre: a rangoli of `count` petals at radius `r`. */
function Petals({ count, r, length, width, className, turn = 0 }: {
  count: number
  r: number
  length: number
  width: number
  className: string
  turn?: number
}) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <ellipse
          key={index}
          className={className}
          cx="0"
          cy={-r}
          rx={width}
          ry={length}
          transform={`rotate(${(360 / count) * index + turn})`}
        />
      ))}
    </>
  )
}

/** A rangoli, centred on 0,0, about 100 across. */
function Rangoli() {
  return (
    <>
      <circle className="dw-rangoli__ring" r="48" />
      <Petals count={16} r={38} length={9} width={4.5} className="dw-rangoli__outer" />
      <Petals count={12} r={26} length={8} width={4.5} className="dw-rangoli__middle" turn={15} />
      <Petals count={8} r={14} length={7} width={4} className="dw-rangoli__inner" />
      <circle className="dw-rangoli__eye" r="6" />
      <circle className="dw-rangoli__dot" r="2.4" />
    </>
  )
}

export function Backdrop() {
  const still = prefersReducedMotion()
  return (
    <span className="dw-backdrop">
      <svg className="dw-corner dw-corner--start" viewBox="-50 -50 100 100" focusable="false">
        <Rangoli />
      </svg>
      <svg className="dw-corner dw-corner--end" viewBox="-50 -50 100 100" focusable="false">
        <Rangoli />
      </svg>
      {still ? null : (
        <span className="dw-sky">
          {LANTERNS.map((lantern, index) => (
            <span
              key={index}
              className="dw-sky__lantern"
              style={
                {
                  '--x': lantern.x,
                  '--size': lantern.size,
                  '--duration': lantern.duration,
                  '--delay': lantern.delay,
                  '--sway': lantern.sway,
                } as CSSProperties
              }
            />
          ))}
        </span>
      )}
    </span>
  )
}

export function TopBar() {
  const { pathname } = useLocation()
  // The flames flicker again on each new page, then burn steady.
  return (
    <span className="dw-diyas" key={pathname}>
      {DIYAS.map((index) => (
        <span key={index} className="dw-diyas__lamp" />
      ))}
    </span>
  )
}

/** A clay lamp with its flame, centred on `x`, standing on `y`. */
function Diya({ x, y, scale = 1, index = 0 }: { x: number; y: number; scale?: number; index?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <circle className="dw-diya__glow" cx="15" cy="-15" r="12" />
      <path className="dw-diya__bowl" d="M-14-8h28c-1 6-7 8-14 8s-13-2-14-8z" />
      <path className="dw-diya__rim" d="M-14-8c4 2 24 2 28 0" />
      <path className="dw-diya__spout" d="M12-8.5c3-1.5 5-1 6 0-2 1.6-4 1.6-6 1.2z" />
      <path
        className="dw-flame"
        style={{ '--i': index } as CSSProperties}
        d="M15-24c4 5 5 8 5 10a5 5 0 0 1-10 0c0-2 1-5 5-10z"
      />
      <path className="dw-flame__core" d="M15-17c1.6 2 2 3 2 3.8a2 2 0 0 1-4 0c0-.8.4-1.8 2-3.8z" />
    </g>
  )
}

/** A marigold garland across the top, a rangoli and three lit diyas. */
export function Sidebar() {
  return (
    <svg className="dw-courtyard" viewBox="0 0 216 104" width="100%" height="100%" focusable="false">
      <path className="dw-toran__string" d="M4 4Q108 30 212 4" />
      {Array.from({ length: 13 }, (_, index) => {
        const t = (index + 0.5) / 13
        const x = 4 + 208 * t
        const y = 4 + 2 * (1 - t) * t * 26
        return (
          <g key={index}>
            <circle className={index % 2 ? 'dw-toran__bloom dw-toran__bloom--alt' : 'dw-toran__bloom'} cx={x} cy={y} r="4.2" />
            {index % 3 === 1 ? <path className="dw-toran__leaf" d={`M${x} ${y + 4}c-2 4-1 8 0 10 1-2 2-6 0-10z`} /> : null}
          </g>
        )
      })}
      <g transform="translate(108 82) scale(0.8 0.24)">
        <Rangoli />
      </g>
      <Diya x={60} y={94} scale={1} index={0} />
      <Diya x={100} y={96} scale={1.15} index={1} />
      <Diya x={148} y={94} scale={1} index={2} />
    </svg>
  )
}

/** A lit diya and the season's wishes. */
export function Greeting() {
  return (
    <span className="dw-greeting">
      <svg className="dw-greeting__diya" viewBox="-18 -30 42 32" focusable="false">
        <Diya x={0} y={0} />
      </svg>
      <span className="dw-greeting__words">Happy Diwali</span>
    </span>
  )
}

/** A small diya, perched on the logo's corner. */
export function Mark() {
  return (
    <svg className="dw-mark" viewBox="0 0 32 26" width="100%" height="100%" focusable="false">
      <path className="dw-mark__bowl" d="M3 15h22c-1 5-5.5 7-11 7S4 20 3 15z" />
      <path className="dw-mark__rim" d="M3 15c3 1.6 19 1.6 22 0" />
      <path className="dw-mark__spout" d="M23 14.6c2.4-1.2 4.4-.9 5.4 0-1.6 1.3-3.4 1.4-5.4 1z" />
      <path className="dw-mark__flame" d="M26 2c3.4 4 4.2 6.6 4.2 8.2a4.2 4.2 0 0 1-8.4 0c0-1.6.8-4.2 4.2-8.2z" />
      <path className="dw-mark__core" d="M26 7.6c1.2 1.5 1.6 2.4 1.6 3a1.6 1.6 0 0 1-3.2 0c0-.6.4-1.5 1.6-3z" />
    </svg>
  )
}

/** A small rangoli in the corner of an empty page. */
export function Empty() {
  return (
    <svg className="dw-mini" viewBox="-50 -60 100 120" width="100%" height="100%" focusable="false">
      <Rangoli />
    </svg>
  )
}
