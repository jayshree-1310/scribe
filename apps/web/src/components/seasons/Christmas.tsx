/**
 * Christmas: snow falling behind the page over a line of snowy hills, a
 * string of lights along the top bar, a snowman with his presents at the
 * foot of the sidebar, a cottage and a "Merry Christmas" beside the greeting
 * on Home, Santa hats (on the logo, the reading streak and the chat button)
 * and a small tree on empty pages.
 *
 * Loaded only while the season is on (see `season-art.ts`). The snow falls
 * behind the cards and the text, never over them, and stops in a hidden
 * tab. With reduced motion everything is still there, standing still, and
 * there is no snow.
 */

import type { CSSProperties } from 'react'
import { useLocation } from 'react-router-dom'
import { prefersReducedMotion } from '../../lib/motion'
import { loadScriptFont } from './season-font'
import './christmas.css'

loadScriptFont()

/** Small seeded generator, so the scene is the same on every render. */
function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

const random = seeded(1225)

/** Each flake starts part-way down (a negative delay), so it is already snowing. */
const FLAKES = Array.from({ length: 56 }, () => {
  const duration = 10 + random() * 12
  return {
    x: `${(random() * 100).toFixed(2)}%`,
    size: `${(2 + random() * 3.5).toFixed(1)}px`,
    duration: `${duration.toFixed(1)}s`,
    delay: `${(-random() * duration).toFixed(1)}s`,
    drift: `${Math.round(random() * 90 - 45)}px`,
    opacity: (0.35 + random() * 0.5).toFixed(2),
  }
})

/** Pines along the hills: x, base y, height. */
const PINES = Array.from({ length: 22 }, (_, index) => {
  const x = 30 + index * 72 + random() * 40
  return { x, y: 150 + random() * 10, height: 22 + random() * 26 }
})

/** Enough bulbs for the widest screen; the string is clipped to the bar. */
const BULBS = Array.from({ length: 60 }, (_, index) => index)

export function Backdrop() {
  return (
    <span className="xmas-backdrop">
      {prefersReducedMotion() ? null : <Snowfall />}
      <Hills />
    </span>
  )
}

function Snowfall() {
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
              '--opacity': flake.opacity,
            } as CSSProperties
          }
        />
      ))}
    </span>
  )
}

/** Snow-dusted hills with pines, along the bottom of the window. */
function Hills() {
  return (
    <svg
      className="xmas-hills"
      viewBox="0 0 1600 180"
      preserveAspectRatio="xMidYMax slice"
      focusable="false"
    >
      <path
        className="xmas-hills__far"
        d="M0 128C160 92 300 96 450 112S760 82 930 96s320 30 460 4 170-8 210 2V180H0Z"
      />
      {PINES.map((pine, index) => (
        <g key={index} className="xmas-hills__pine">
          <path
            d={`M${pine.x} ${pine.y - pine.height}l${pine.height * 0.36} ${pine.height}h${-pine.height * 0.72}z`}
          />
          <path
            className="xmas-hills__pine-snow"
            d={`M${pine.x} ${pine.y - pine.height}l${pine.height * 0.12} ${pine.height * 0.33}q${-pine.height * 0.12} 3 ${-pine.height * 0.24} 0z`}
          />
        </g>
      ))}
      <path
        className="xmas-hills__near"
        d="M0 158C220 128 420 138 640 150S1060 124 1260 138s260 14 340 4V180H0Z"
      />
      <path
        className="xmas-hills__snowline"
        d="M0 158C220 128 420 138 640 150S1060 124 1260 138s260 14 340 4"
      />
    </svg>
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

/** A snowman in a scarf and hat, a small tree and a pile of presents, on snow. */
export function Sidebar() {
  return (
    <svg className="xmas-yard" viewBox="0 0 216 104" width="100%" height="100%" focusable="false">
      {/* Tree */}
      <path className="xmas-tree__trunk" d="M27 78h6v10h-6z" />
      <path className="xmas-tree__low" d="M30 40 48 80H12z" />
      <path className="xmas-tree__mid" d="M30 30 44 60H16z" />
      <path className="xmas-tree__top" d="M30 20 40 42H20z" />
      <circle className="xmas-tree__bauble--red" cx="24" cy="70" r="2" />
      <circle className="xmas-tree__bauble--gold" cx="37" cy="64" r="1.8" />
      <circle className="xmas-tree__bauble--red" cx="33" cy="50" r="1.6" />
      <path
        className="xmas-tree__star"
        d="m30 12.5 1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z"
      />

      {/* Snow on the ground */}
      <path
        className="xmas-yard__ground"
        d="M0 88c26-7 52-8 80-4s54 4 80-1 42-5 56-2v23H0Z"
      />

      {/* Snowman */}
      <g className="xmas-yard__snowman">
        <path className="xmas-yard__arm" d="M95 58 78 48m4 2.5-3-6M125 58l16-11m-4 2.8 1-6" />
        <circle className="xmas-yard__snow" cx="110" cy="77" r="16" />
        <circle className="xmas-yard__snow" cx="110" cy="53" r="12" />
        <circle className="xmas-yard__snow" cx="110" cy="33" r="9.5" />
        <circle className="xmas-yard__coal" cx="110" cy="50" r="1.4" />
        <circle className="xmas-yard__coal" cx="110" cy="57" r="1.4" />
        <circle className="xmas-yard__coal" cx="110" cy="72" r="1.5" />
        <circle className="xmas-yard__coal" cx="106.6" cy="31" r="1.2" />
        <circle className="xmas-yard__coal" cx="113.4" cy="31" r="1.2" />
        <path className="xmas-yard__nose" d="M110 34.2l9 2-9 1.6z" />
        <path className="xmas-yard__scarf" d="M100.5 41.5c6 3 13 3 19 0l.8 4.6c-6.4 3-14.2 3-20.6 0z" />
        <path className="xmas-yard__scarf" d="M115 44.5l2.5 11.5-4.5.8-1.6-11z" />
        <path className="xmas-yard__hat" d="M101 24.5h18v2.5h-18zM103.5 12h13v13h-13z" />
        <path className="xmas-yard__hat-band" d="M103.5 21h13v2.6h-13z" />
      </g>

      {/* Presents */}
      <g className="xmas-yard__gift xmas-yard__gift--red">
        <rect x="148" y="70" width="22" height="18" rx="1.5" />
        <path className="xmas-yard__ribbon" d="M157.5 70h3v18h-3zM148 77.5h22v3h-22z" />
        <path className="xmas-yard__bow" d="M159 70c-5-6-9-3-6 0zm0 0c5-6 9-3 6 0z" />
      </g>
      <g className="xmas-yard__gift xmas-yard__gift--green">
        <rect x="172" y="62" width="26" height="26" rx="1.5" />
        <path className="xmas-yard__ribbon" d="M183.5 62h3v26h-3zM172 73.5h26v3h-26z" />
        <path className="xmas-yard__bow" d="M185 62c-6-7-11-3-7 0zm0 0c6-7 11-3 7 0z" />
      </g>
      <g className="xmas-yard__gift xmas-yard__gift--gold">
        <rect x="160" y="78" width="16" height="12" rx="1.5" />
        <path className="xmas-yard__ribbon" d="M166.5 78h3v12h-3z" />
      </g>
    </svg>
  )
}

/** A snowed-in cottage with its window lit, and the season's wishes. */
export function Greeting() {
  return (
    <span className="xmas-greeting">
      <svg className="xmas-cottage" viewBox="0 0 120 84" focusable="false">
        <path className="xmas-cottage__smoke" d="M86 18c-4-5 4-7 0-12s3-6 1-6" />
        <path className="xmas-cottage__chimney" d="M80 22h10v16H80z" />
        <path className="xmas-cottage__wall" d="M26 44h68v32H26z" />
        <path className="xmas-cottage__roof" d="M18 46 60 18l42 28z" />
        <path className="xmas-cottage__roof-snow" d="M16 47 60 16l44 31-4 3c-4-3-8-1-12-3s-6 1-10-1-7 1-10-1-7 2-10 0-7 1-10-1-8 2-11 0-6 1-10-1-6 2-10 0z" />
        <rect className="xmas-cottage__window" x="36" y="52" width="14" height="12" rx="1" />
        <rect className="xmas-cottage__window" x="70" y="52" width="14" height="12" rx="1" />
        <path className="xmas-cottage__frame" d="M43 52v12M36 58h14M77 52v12M70 58h14" />
        <path className="xmas-cottage__door" d="M54 76V60a6 6 0 0 1 12 0v16z" />
        <circle className="xmas-cottage__wreath" cx="60" cy="63" r="2.6" />
        <path className="xmas-cottage__drift" d="M0 80c20-8 40-6 60-2s44 4 60-4v10H0Z" />
      </svg>
      <span className="xmas-greeting__words">Merry Christmas</span>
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
