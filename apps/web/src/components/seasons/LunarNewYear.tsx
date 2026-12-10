/**
 * Lunar New Year: gold clouds behind the page, a pair of red lanterns in the
 * top corner and plum blossom petals drifting down; red lanterns that sway
 * gently along the top bar; a blossoming branch with lanterns, a red
 * envelope and gold coins at the foot of the sidebar; "Happy Lunar New Year"
 * beside the greeting on Home; a lantern on the logo and a red envelope on
 * empty pages.
 *
 * Loaded only while the season is on (see `season-art.ts`). The petals stay
 * behind the cards and the text, and stop in a hidden tab. With reduced
 * motion nothing falls or sways; the rest is there, standing still.
 */

import type { CSSProperties } from 'react'
import { useLocation } from 'react-router-dom'
import { prefersReducedMotion } from '../../lib/motion'
import { loadScriptFont } from './season-font'
import './lunarnewyear.css'

loadScriptFont()

/** Small seeded generator, so the petals are the same on every render. */
function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

const random = seeded(206)

/** Each petal starts part-way down (a negative delay), so it is already falling. */
const PETALS = Array.from({ length: 22 }, () => {
  const duration = 18 + random() * 14
  return {
    x: `${(random() * 100).toFixed(2)}%`,
    size: `${(7 + random() * 5).toFixed(1)}px`,
    duration: `${duration.toFixed(1)}s`,
    delay: `${(-random() * duration).toFixed(1)}s`,
    drift: `${Math.round(random() * 140 - 40)}px`,
    spin: `${Math.round(180 + random() * 360) * (random() < 0.5 ? -1 : 1)}deg`,
  }
})

/** Enough lanterns for the widest top bar; the row is clipped to it. */
const LANTERNS = Array.from({ length: 50 }, (_, index) => index)

/** A round red lantern, hanging from 0,0 by a cord of `cord`, about 24 wide. */
function Lantern({ x, y, cord = 6, scale = 1, sway = 0 }: {
  x: number
  y: number
  cord?: number
  scale?: number
  sway?: number
}) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <g className="lny-lantern" style={{ '--i': sway } as CSSProperties}>
        <path className="lny-lantern__cord" d={`M0 0v${cord}`} />
        <rect className="lny-lantern__cap" x="-5" y={cord} width="10" height="3" rx="1" />
        <ellipse className="lny-lantern__body" cx="0" cy={cord + 14} rx="12" ry="11.5" />
        <path
          className="lny-lantern__rib"
          d={`M0 ${cord + 3}v23M-6 ${cord + 4}c-4 6-4 14 0 20M6 ${cord + 4}c4 6 4 14 0 20`}
        />
        <rect className="lny-lantern__cap" x="-5" y={cord + 24.5} width="10" height="3" rx="1" />
        <path className="lny-lantern__tassel" d={`M0 ${cord + 27.5}v4M-2 ${cord + 31.5}h4l1 8h-6z`} />
      </g>
    </g>
  )
}

/** A soft gold cloud with a curl, about 120 wide. */
function Cloud() {
  return (
    <>
      <g className="lny-cloud">
        <circle cx="30" cy="52" r="18" />
        <circle cx="56" cy="40" r="22" />
        <circle cx="82" cy="50" r="18" />
        <circle cx="100" cy="60" r="12" />
        <rect x="12" y="52" width="98" height="20" rx="10" />
      </g>
      <path className="lny-cloud__curl" d="M46 40a10 10 0 1 1 10 10a6 6 0 1 1-6-6M22 62a7 7 0 1 1 7 7" />
    </>
  )
}

export function Backdrop() {
  const still = prefersReducedMotion()
  return (
    <span className="lny-backdrop">
      <svg className="lny-clouds lny-clouds--start" viewBox="0 0 120 90" focusable="false">
        <Cloud />
      </svg>
      <svg className="lny-clouds lny-clouds--end" viewBox="0 0 120 90" focusable="false">
        <Cloud />
      </svg>
      <svg className="lny-pair" viewBox="0 0 80 110" focusable="false">
        <Lantern x={22} y={0} cord={34} sway={0} />
        <Lantern x={58} y={0} cord={58} scale={0.8} sway={1} />
      </svg>
      {still ? null : (
        <span className="lny-petals">
          {PETALS.map((petal, index) => (
            <span
              key={index}
              className="lny-petal"
              style={
                {
                  '--x': petal.x,
                  '--size': petal.size,
                  '--duration': petal.duration,
                  '--delay': petal.delay,
                  '--drift': petal.drift,
                  '--spin': petal.spin,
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
  // The lanterns sway again on each new page, then hang still.
  return (
    <span className="lny-row" key={pathname}>
      <span className="lny-row__cord" />
      {LANTERNS.map((index) => (
        <span key={index} className="lny-row__lantern" />
      ))}
    </span>
  )
}

/** Five round petals around a gold centre. */
function Blossom({ x, y, r = 4 }: { x: number; y: number; r?: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      {[0, 72, 144, 216, 288].map((turn) => (
        <circle key={turn} className="lny-blossom" cx="0" cy={-r * 0.8} r={r * 0.62} transform={`rotate(${turn})`} />
      ))}
      <circle className="lny-blossom__heart" r={r * 0.32} />
    </g>
  )
}

/** A plum branch with blossom and two lanterns, a red envelope and gold coins. */
export function Sidebar() {
  return (
    <svg className="lny-court" viewBox="0 0 216 104" width="100%" height="100%" focusable="false">
      <path className="lny-branch" d="M0 10c30 4 60 2 92 10s58 4 92-2m-120 0c6 6 10 12 10 22M130 20c4-8 12-12 22-12" />
      <Blossom x={20} y={10} />
      <Blossom x={52} y={13} r={3.4} />
      <Blossom x={74} y={42} r={3.6} />
      <Blossom x={110} y={22} />
      <Blossom x={152} y={8} r={3.4} />
      <Blossom x={176} y={16} />
      <Lantern x={40} y={12} cord={14} scale={0.95} sway={0} />
      <Lantern x={128} y={22} cord={20} scale={1.1} sway={1} />
      <Lantern x={196} y={17} cord={10} scale={0.75} sway={2} />

      <g transform="translate(150 66) rotate(-8)">
        <rect className="lny-envelope" width="22" height="30" rx="2" />
        <path className="lny-envelope__flap" d="M0 2a2 2 0 0 1 2-2h18a2 2 0 0 1 2 2v6c-6 4-16 4-22 0z" />
        <circle className="lny-envelope__seal" cx="11" cy="12" r="4" />
      </g>
      <g className="lny-coins">
        <circle cx="80" cy="96" r="6" />
        <circle cx="94" cy="98" r="5" />
        <circle cx="70" cy="99" r="4.5" />
        <path className="lny-coins__hole" d="M78 94h4v4h-4zM92.2 96.2h3.6v3.6h-3.6z" />
      </g>
    </svg>
  )
}

/** A lantern and the season's wishes. */
export function Greeting() {
  return (
    <span className="lny-greeting">
      <svg className="lny-greeting__lantern" viewBox="-16 0 32 56" focusable="false">
        <Lantern x={0} y={0} cord={10} />
      </svg>
      <span className="lny-greeting__words">Happy Lunar New Year</span>
    </span>
  )
}

/** A small red lantern, hanging from the logo's corner. */
export function Mark() {
  return (
    <svg className="lny-mark" viewBox="0 0 32 26" width="100%" height="100%" focusable="false">
      <path className="lny-mark__cord" d="M16 0v3" />
      <rect className="lny-mark__cap" x="12.5" y="3" width="7" height="2" rx="0.6" />
      <ellipse className="lny-mark__body" cx="16" cy="11.5" rx="9" ry="7.2" />
      <path className="lny-mark__rib" d="M16 5v13M11.5 5.6c-2.6 3.6-2.6 8.2 0 11.8M20.5 5.6c2.6 3.6 2.6 8.2 0 11.8" />
      <rect className="lny-mark__cap" x="12.5" y="18" width="7" height="2" rx="0.6" />
      <path className="lny-mark__tassel" d="M15 20h2l.6 5h-3.2z" />
    </svg>
  )
}

/** A red envelope in the corner of an empty page. */
export function Empty() {
  return (
    <svg className="lny-mini" viewBox="0 0 40 48" width="100%" height="100%" focusable="false">
      <g transform="translate(6 6) rotate(-6 14 18)">
        <rect className="lny-envelope" width="28" height="38" rx="2.5" />
        <path className="lny-envelope__flap" d="M0 2.5A2.5 2.5 0 0 1 2.5 0h23A2.5 2.5 0 0 1 28 2.5V10c-8 5-20 5-28 0z" />
        <circle className="lny-envelope__seal" cx="14" cy="15" r="5" />
      </g>
    </svg>
  )
}
