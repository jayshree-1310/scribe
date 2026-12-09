/**
 * Birthday: balloons drifting up behind the page, a string of little
 * balloons along the top bar, a cake with its candles lit and a bunch of
 * balloons at the foot of the sidebar, the wishes beside the greeting on
 * Home, a party hat on the logo and a cake on empty pages. On the day itself
 * confetti falls once, and the wishes change from "Your birthday is coming
 * up" to "Happy birthday, {name}".
 *
 * Only for the signed-in reader's own birthday week (see `lib/seasons.ts`),
 * and loaded only then (see `season-art.ts`). The balloons and confetti stay
 * behind the cards and the text, and stop in a hidden tab. With reduced
 * motion nothing drifts or falls; the rest is there, standing still.
 */

import { useEffect, useState, type CSSProperties } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { prefersReducedMotion } from '../../lib/motion'
import { birthdayGreeting, birthdayName, isPeakDay, localDateKey } from '../../lib/seasons'
import { useTheme } from '../../lib/theme'
import { loadScriptFont } from './season-font'
import './birthday.css'

loadScriptFont()

/** Small seeded generator, so the scene is the same on every render. */
function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

const random = seeded(1103)

const COLOURS = ['pink', 'teal', 'yellow', 'violet'] as const

/** A few big balloons, each starting part-way up (a negative delay). */
const BALLOONS = Array.from({ length: 7 }, (_, index) => {
  const duration = 30 + random() * 18
  return {
    x: `${(4 + ((index * 14 + random() * 7) % 92)).toFixed(1)}%`,
    size: `${(1.9 + random() * 1).toFixed(2)}rem`,
    duration: `${duration.toFixed(1)}s`,
    delay: `${(-random() * duration).toFixed(1)}s`,
    sway: `${Math.round(18 + random() * 26)}px`,
    colour: COLOURS[index % COLOURS.length],
  }
})

/** Confetti for the day itself: falls once, from the top, then is gone. */
const CONFETTI = Array.from({ length: 70 }, (_, index) => ({
  x: `${(random() * 100).toFixed(2)}%`,
  width: `${(5 + random() * 4).toFixed(1)}px`,
  height: `${(8 + random() * 6).toFixed(1)}px`,
  duration: `${(4.5 + random() * 3).toFixed(2)}s`,
  delay: `${(random() * 1.4).toFixed(2)}s`,
  drift: `${Math.round(random() * 160 - 80)}px`,
  spin: `${Math.round(360 + random() * 720) * (random() < 0.5 ? -1 : 1)}deg`,
  colour: COLOURS[index % COLOURS.length],
}))

/** Enough balloons for the widest top bar; the string is clipped to it. */
const STRING = Array.from({ length: 60 }, (_, index) => index)

/** Remembers the day the confetti fell, so it falls once on the day, not on every load. */
const CONFETTI_KEY = 'scribe:birthday-confetti'

/** Whether today is the birthday itself (always false in a preview). */
function useIsTheDay() {
  const { seasonRun } = useTheme()
  return seasonRun ? isPeakDay(new Date(), seasonRun) : false
}

export function Backdrop() {
  const still = prefersReducedMotion()
  const theDay = useIsTheDay()
  return (
    <span className="bday-backdrop">
      {still ? null : <Balloons />}
      {still || !theDay ? null : <Confetti />}
    </span>
  )
}

function Balloons() {
  return (
    <span className="bday-balloons">
      {BALLOONS.map((balloon, index) => (
        <span
          key={index}
          className={`bday-balloon bday--${balloon.colour}`}
          style={
            {
              '--x': balloon.x,
              '--size': balloon.size,
              '--duration': balloon.duration,
              '--delay': balloon.delay,
              '--sway': balloon.sway,
            } as CSSProperties
          }
        >
          <Balloon />
        </span>
      ))}
    </span>
  )
}

/** One balloon with its knot and a length of string, in `currentColor`. */
function Balloon() {
  return (
    <svg viewBox="0 0 40 92" width="100%" height="100%" focusable="false">
      <path className="bday-balloon__string" d="M20 52c-4 8 4 14 0 22s4 12 0 18" />
      <path className="bday-balloon__knot" d="M17 50h6l-3 5z" />
      <ellipse className="bday-balloon__body" cx="20" cy="26" rx="17" ry="22" />
      <ellipse className="bday-balloon__shine" cx="13" cy="17" rx="3.2" ry="6" transform="rotate(-24 13 17)" />
    </svg>
  )
}

/** Falls once on the day, then takes itself away. */
function Confetti() {
  const [falling, setFalling] = useState(() => {
    try {
      return localStorage.getItem(CONFETTI_KEY) !== localDateKey(new Date())
    } catch {
      return true
    }
  })

  useEffect(() => {
    if (!falling) return
    try {
      localStorage.setItem(CONFETTI_KEY, localDateKey(new Date()))
    } catch {
      // Then it may fall again on the next load; no harm done.
    }
    const timer = window.setTimeout(() => setFalling(false), 9000)
    return () => window.clearTimeout(timer)
  }, [falling])

  if (!falling) return null

  return (
    <span className="bday-confetti">
      {CONFETTI.map((piece, index) => (
        <span
          key={index}
          className={`bday-confetti__piece bday--${piece.colour}`}
          style={
            {
              '--x': piece.x,
              '--w': piece.width,
              '--h': piece.height,
              '--duration': piece.duration,
              '--delay': piece.delay,
              '--drift': piece.drift,
              '--spin': piece.spin,
            } as CSSProperties
          }
        />
      ))}
    </span>
  )
}

export function TopBar() {
  const { pathname } = useLocation()
  // The balloons bob again on each new page, then hang still.
  return (
    <span className="bday-string" key={pathname}>
      <span className="bday-string__wire" />
      {STRING.map((index) => (
        <span key={index} className={`bday-string__balloon bday--${COLOURS[index % COLOURS.length]}`} />
      ))}
    </span>
  )
}

/** A cake with its candles lit, a bunch of balloons and a present. */
export function Sidebar() {
  return (
    <svg className="bday-party" viewBox="0 0 216 104" width="100%" height="100%" focusable="false">
      {/* Balloons, tied together */}
      <path className="bday-party__string" d="M34 50c2 14 6 26 12 40M54 42c-2 16-4 30-8 48M74 52c-6 14-14 26-28 38" />
      <g className="bday-party__float">
        <g className="bday--violet">
          <ellipse className="bday-balloon__body" cx="34" cy="34" rx="12" ry="15" />
          <path className="bday-balloon__knot" d="M32 48.5h4l-2 3z" />
        </g>
        <g className="bday--teal">
          <ellipse className="bday-balloon__body" cx="74" cy="36" rx="12" ry="15" />
          <path className="bday-balloon__knot" d="M72 50.5h4l-2 3z" />
        </g>
        <g className="bday--pink">
          <ellipse className="bday-balloon__body" cx="54" cy="24" rx="13" ry="16.5" />
          <path className="bday-balloon__knot" d="M52 40h4l-2 3z" />
          <ellipse className="bday-balloon__shine" cx="49" cy="17" rx="2.4" ry="4.6" transform="rotate(-24 49 17)" />
        </g>
      </g>

      {/* The cake */}
      <g className="bday-cake">
        <path className="bday-cake__plate" d="M104 92h84" />
        <rect className="bday-cake__sponge" x="110" y="68" width="72" height="23" rx="3" />
        <path className="bday-cake__icing" d="M110 71c0-3 1.5-3 3-3h66c1.5 0 3 0 3 3v4c-3 0-3 5-6 5s-3-5-6-5-3 6-6 6-3-6-6-6-3 5-6 5-3-5-6-5-3 6-6 6-3-6-6-6-3 5-6 5-3-5-6-5-3 5-6 5-3-5-6-5z" />
        <rect className="bday-cake__sponge" x="122" y="50" width="48" height="18" rx="3" />
        <path className="bday-cake__icing" d="M122 53c0-3 1.5-3 3-3h42c1.5 0 3 0 3 3v3c-3 0-3 4-6 4s-3-4-6-4-3 5-6 5-3-5-6-5-3 4-6 4-3-4-6-4-3 4-6 4-3-4-6-4z" />
        <circle className="bday-cake__sprinkle bday--teal" cx="130" cy="82" r="1.3" />
        <circle className="bday-cake__sprinkle bday--yellow" cx="146" cy="85" r="1.3" />
        <circle className="bday-cake__sprinkle bday--violet" cx="162" cy="81" r="1.3" />
        <circle className="bday-cake__sprinkle bday--teal" cx="174" cy="86" r="1.3" />
        {[134, 146, 158].map((x, index) => (
          <g key={x}>
            <rect className={`bday-cake__candle bday--${COLOURS[(index + 1) % 4]}`} x={x - 1.5} y="38" width="3" height="12" rx="1" />
            <path
              className="bday-flame"
              style={{ '--i': index } as CSSProperties}
              d={`M${x} 29c2.6 3.4 3 5.4 3 6.6a3 3 0 0 1-6 0c0-1.2.4-3.2 3-6.6z`}
            />
          </g>
        ))}
      </g>

      {/* A present */}
      <g className="bday-gift">
        <rect className="bday-gift__box" x="190" y="74" width="20" height="18" rx="1.5" />
        <path className="bday-gift__ribbon" d="M198.5 74h3v18h-3zM190 81.5h20v3h-20z" />
        <path className="bday-gift__bow" d="M200 74c-5-6-9-3-6 0zm0 0c5-6 9-3 6 0z" />
      </g>
    </svg>
  )
}

/** The wishes beside the greeting on Home, with two balloons. */
export function Greeting() {
  const { seasonRun } = useTheme()
  const { session } = useAuth()
  const words = birthdayGreeting(new Date(), seasonRun, birthdayName(session?.user ?? null))
  return (
    <span className="bday-greeting">
      <svg className="bday-greeting__balloons" viewBox="0 0 44 88" focusable="false">
        <path className="bday-balloon__string" d="M14 38c-2 14 6 26 8 46M32 44c0 14-6 26-10 40" />
        <g className="bday--pink">
          <ellipse className="bday-balloon__body" cx="14" cy="22" rx="11" ry="14" />
          <path className="bday-balloon__knot" d="M12 35.5h4l-2 3z" />
        </g>
        <g className="bday--teal">
          <ellipse className="bday-balloon__body" cx="32" cy="29" rx="10" ry="13" />
          <path className="bday-balloon__knot" d="M30 41.5h4l-2 3z" />
        </g>
      </svg>
      <span className="bday-greeting__words">{words}</span>
    </span>
  )
}

/** A striped party hat with a pompom, perched on the logo's corner. */
export function Mark() {
  return (
    <svg className="bday-hat" viewBox="0 0 32 26" width="100%" height="100%" focusable="false">
      <g transform="rotate(-18 16 20)">
        <path className="bday-hat__cone" d="M8 23 16 3l8 20z" />
        <path className="bday-hat__stripe" d="M13.6 9h4.8l1.2 3h-7.2zM11.2 15h9.6l1.2 3H10z" />
        <path className="bday-hat__brim" d="M6.5 22.5c3 1.6 16 1.6 19 0" />
        <circle className="bday-hat__pompom" cx="16" cy="3" r="2.6" />
      </g>
    </svg>
  )
}

/** A small cake with one candle, in the corner of an empty page. */
export function Empty() {
  return (
    <svg className="bday-mini" viewBox="0 0 40 48" width="100%" height="100%" focusable="false">
      <path className="bday-cake__plate" d="M3 45h34" />
      <rect className="bday-cake__sponge" x="6" y="28" width="28" height="16" rx="2.5" />
      <path className="bday-cake__icing" d="M6 31c0-2 1-3 2.5-3h23c1.5 0 2.5 1 2.5 3v3c-2.3 0-2.3 4-4.6 4s-2.3-4-4.6-4-2.3 4-4.6 4-2.3-4-4.6-4-2.3 4-4.6 4-2.3-4-4.6-4z" />
      <circle className="bday-cake__sprinkle bday--teal" cx="12" cy="40" r="1" />
      <circle className="bday-cake__sprinkle bday--yellow" cx="22" cy="41" r="1" />
      <rect className="bday-cake__candle bday--teal" x="18.5" y="16" width="3" height="12" rx="1" />
      <path className="bday-flame" d="M20 6c2.6 3.4 3 5.4 3 6.6a3 3 0 0 1-6 0c0-1.2.4-3.2 3-6.6z" />
    </svg>
  )
}
