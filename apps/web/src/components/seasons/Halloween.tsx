/**
 * Halloween: a moon over a hill of crooked headstones behind the page, with
 * a few bats crossing now and then; pennants along the top bar, and a little
 * ghost that drifts along it every few minutes; jack-o'-lanterns and a ghost
 * at the foot of the sidebar; "Happy Halloween" beside the greeting on Home;
 * a pumpkin on the logo and a cobweb on empty pages.
 *
 * Loaded only while the season is on (see `season-art.ts`). The bats and the
 * ghost stay behind the cards and the text, and stop in a hidden tab. With
 * reduced motion nothing flies or drifts; the rest is there, standing still.
 */

import type { CSSProperties } from 'react'
import { useLocation } from 'react-router-dom'
import { prefersReducedMotion } from '../../lib/motion'
import { loadScriptFont } from './season-font'
import './halloween.css'

loadScriptFont()

/** Three bats, each crossing at its own height and time. */
const BATS = [
  { y: '14%', size: '2.2rem', duration: '38s', delay: '-6s' },
  { y: '26%', size: '1.5rem', duration: '46s', delay: '-27s' },
  { y: '9%', size: '1.2rem', duration: '54s', delay: '-41s' },
]

/** Enough pennants for the widest top bar; the string is clipped to it. */
const PENNANTS = Array.from({ length: 80 }, (_, index) => index)

export function Backdrop() {
  const still = prefersReducedMotion()
  return (
    <span className="hw-backdrop">
      <span className="hw-moon" />
      <svg className="hw-hill" viewBox="0 0 1200 160" preserveAspectRatio="none" focusable="false">
        <path d="M0 160V96c120-30 250-44 380-30s260 30 400 14 300-40 420-24v104Z" />
      </svg>
      <svg className="hw-graves" viewBox="0 0 400 90" focusable="false">
        <path className="hw-graves__tree" d="M312 90V44c-2-10-10-18-22-22m22 12c6-10 14-14 26-14m-26 30c-8-4-16-4-24 0m24-14 6-20" />
        <path className="hw-graves__stone" d="M60 90V62a12 12 0 0 1 24 0v28z" transform="rotate(-6 72 90)" />
        <path className="hw-graves__stone" d="M104 90V70a9 9 0 0 1 18 0v20z" transform="rotate(5 113 90)" />
        <path className="hw-graves__stone" d="M160 90V58h6v-8h6v8h6v6h-6v26z" />
        <g className="hw-graves__pumpkin">
          <ellipse cx="226" cy="82" rx="12" ry="9" />
          <path className="hw-graves__face" d="M220 80l2-3 2 3zm8 0 2-3 2 3zm-7 4h10l-2 2h-6z" />
        </g>
      </svg>
      {still ? null : (
        <span className="hw-bats">
          {BATS.map((bat, index) => (
            <span
              key={index}
              className="hw-bat"
              style={
                {
                  '--y': bat.y,
                  '--size': bat.size,
                  '--duration': bat.duration,
                  '--delay': bat.delay,
                } as CSSProperties
              }
            >
              <Bat />
            </span>
          ))}
        </span>
      )}
    </span>
  )
}

/** A bat, its wings flapping. */
function Bat() {
  return (
    <svg viewBox="0 0 48 24" width="100%" height="100%" focusable="false">
      <path
        className="hw-bat__body"
        d="M24 8c1.5 0 2.4 1 2.6 2.2l1.4-2 .2 3.2C31 8 36 5 44 6c-3 2-4 5-3.5 8-2.5-1.5-5-1.5-7 .5-1.5-1.5-4-1.5-5.5 0L24 18l-4-3.5c-1.5-1.5-4-1.5-5.5 0-2-2-4.5-2-7-.5.5-3-.5-6-3.5-8 8-1 13 2 15.8 5.4l.2-3.2 1.4 2C21.6 9 22.5 8 24 8z"
      />
    </svg>
  )
}

export function TopBar() {
  const { pathname } = useLocation()
  // The pennants swing again on each new page, then hang still. The ghost
  // keeps its own time, so a new page does not restart it.
  return (
    <>
      <span className="hw-pennants" key={pathname}>
        <span className="hw-pennants__wire" />
        {PENNANTS.map((index) => (
          <span key={index} className="hw-pennant" />
        ))}
      </span>
      {prefersReducedMotion() ? null : (
        <span className="hw-drifter">
          <Ghost />
        </span>
      )}
    </>
  )
}

/** A small ghost with a wavy hem. */
function Ghost() {
  return (
    <svg className="hw-ghost" viewBox="0 0 24 28" width="100%" height="100%" focusable="false">
      <GhostShape />
    </svg>
  )
}

/** The ghost's shapes, 24 by 28, for drawing inside another picture. */
function GhostShape() {
  return (
    <>
      <path
        className="hw-ghost__body"
        d="M3 26V12a9 9 0 0 1 18 0v14l-3-2.5-3 2.5-3-2.5-3 2.5-3-2.5z"
      />
      <ellipse className="hw-ghost__eye" cx="9" cy="12" rx="1.4" ry="2" />
      <ellipse className="hw-ghost__eye" cx="15" cy="12" rx="1.4" ry="2" />
      <ellipse className="hw-ghost__eye" cx="12" cy="17.5" rx="1.6" ry="1.9" />
    </>
  )
}

/** A jack-o'-lantern: the face glows from the candle inside. */
function Lantern({ x, y, scale = 1, flicker = 0 }: { x: number; y: number; scale?: number; flicker?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <path className="hw-pumpkin__stem" d="M-2 -21c0-4 1-7 4-8l2 2c-2 1-2.5 3-2.5 6z" />
      <ellipse className="hw-pumpkin__body" cx="-9" cy="0" rx="12" ry="17" />
      <ellipse className="hw-pumpkin__body" cx="9" cy="0" rx="12" ry="17" />
      <ellipse className="hw-pumpkin__body hw-pumpkin__body--front" cx="0" cy="0" rx="12" ry="18" />
      <path
        className="hw-pumpkin__face"
        style={{ '--i': flicker } as CSSProperties}
        d="M-8 -3l3-6 3 6zM2 -3l3-6 3 6zM-9 3Q0 14 9 3L6 5.5 4 3 2 5.5 0 3-2 5.5-4 3-6 5.5z"
      />
    </g>
  )
}

/** Two jack-o'-lanterns on a hill, a ghost floating by and a bat in a bare tree. */
export function Sidebar() {
  return (
    <svg className="hw-patch" viewBox="0 0 216 104" width="100%" height="100%" focusable="false">
      <path className="hw-patch__tree" d="M24 92V56c-1-8-7-14-16-17m16 9c4-8 10-12 20-12m-20 22c-6-3-11-3-16 0m16-12 4-16" />
      <g className="hw-patch__bat">
        <path
          className="hw-bat__body"
          transform="translate(32 18) scale(0.5)"
          d="M24 8c1.5 0 2.4 1 2.6 2.2l1.4-2 .2 3.2C31 8 36 5 44 6c-3 2-4 5-3.5 8-2.5-1.5-5-1.5-7 .5-1.5-1.5-4-1.5-5.5 0L24 18l-4-3.5c-1.5-1.5-4-1.5-5.5 0-2-2-4.5-2-7-.5.5-3-.5-6-3.5-8 8-1 13 2 15.8 5.4l.2-3.2 1.4 2C21.6 9 22.5 8 24 8z"
        />
      </g>
      <path className="hw-patch__ground" d="M0 92c30-8 70-10 110-6s80 4 106-2v20H0Z" />
      <path className="hw-patch__vine" d="M62 92c8-4 18-2 24-6s14-2 20 2m50 4c6-5 16-6 22-2" />
      <Lantern x={92} y={72} scale={1.05} flicker={0} />
      <Lantern x={150} y={80} scale={0.72} flicker={1} />
      <g className="hw-patch__ghost">
        <g transform="translate(178 20) scale(1.3)">
          <GhostShape />
        </g>
      </g>
    </svg>
  )
}

/** A jack-o'-lantern and the season's wishes. */
export function Greeting() {
  return (
    <span className="hw-greeting">
      <svg className="hw-greeting__pumpkin" viewBox="-26 -32 52 54" focusable="false">
        <Lantern x={0} y={0} />
      </svg>
      <span className="hw-greeting__words">Happy Halloween</span>
    </span>
  )
}

/** A small pumpkin, perched on the logo's corner. */
export function Mark() {
  return (
    <svg className="hw-mark" viewBox="0 0 32 26" width="100%" height="100%" focusable="false">
      <g transform="rotate(-10 16 16)">
        <path className="hw-pumpkin__stem" d="M15 7c0-3 1-5 3.5-5.5l1 1.6c-1.6.6-2 2-2 4z" />
        <ellipse className="hw-pumpkin__body" cx="11" cy="15" rx="7" ry="8" />
        <ellipse className="hw-pumpkin__body" cx="21" cy="15" rx="7" ry="8" />
        <ellipse className="hw-pumpkin__body hw-pumpkin__body--front" cx="16" cy="15" rx="6.5" ry="8.5" />
        <path className="hw-pumpkin__crease" d="M16 7.5v15M11 8.5c-2 4-2 9 0 13M21 8.5c2 4 2 9 0 13" />
      </g>
    </svg>
  )
}

/** A cobweb in the corner of an empty page, with its spider. */
export function Empty() {
  return (
    <svg className="hw-web" viewBox="0 0 40 48" width="100%" height="100%" focusable="false">
      <path
        className="hw-web__thread"
        d="M40 0 4 0M40 0 8 22M40 0 22 34M40 0v40M14 0c0 4 2 8 4 9 2 4 7 7 10 7 2 4 6 6 12 6M26 0c0 3 1 5 3 6 1 3 4 4 6 4 1 3 3 4 5 4"
      />
      <g className="hw-web__spider">
        <path className="hw-web__thread" d="M31 0v24" />
        <circle className="hw-web__body" cx="31" cy="27" r="3" />
        <path className="hw-web__legs" d="M28.5 25.5 25 23m3.5 4-4 0m4.5 1.5-3.5 3M33.5 25.5 37 23m-3.5 4 4 0m-4.5 1.5 3.5 3" />
      </g>
    </svg>
  )
}
