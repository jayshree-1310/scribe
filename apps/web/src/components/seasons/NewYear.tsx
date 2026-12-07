/**
 * New Year: a night sky behind the page with stars, fireworks and drifting
 * gold confetti over a city skyline, a gold garland along the top bar, a
 * glowing "Happy New Year!" beside the greeting on Home, two glasses raised
 * to the new year at the foot of the sidebar, a starburst on the logo and a
 * glass of champagne on empty pages.
 *
 * Loaded only while the season is on (see `season-art.ts`). The fireworks
 * and confetti stay behind the cards and the text, and stop in a hidden
 * tab. With reduced motion the sky, the city and the words are still there,
 * standing still, with no fireworks and no confetti.
 */

import { useEffect, useRef, type CSSProperties } from 'react'
import { useLocation } from 'react-router-dom'
import { prefersReducedMotion } from '../../lib/motion'
import { loadScriptFont } from './season-font'
import './newyear.css'

loadScriptFont()

/** Small seeded generator, so the sky and the city are the same on every render. */
function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

const random = seeded(2027)

const STARS = Array.from({ length: 48 }, () => ({
  x: `${(random() * 100).toFixed(2)}%`,
  y: `${(random() * 62).toFixed(2)}%`,
  size: `${(1 + random() * 1.6).toFixed(1)}px`,
  delay: `${(-random() * 6).toFixed(1)}s`,
  duration: `${(3 + random() * 4).toFixed(1)}s`,
}))

/** Each piece starts part-way down (a negative delay), so it is already falling. */
const CONFETTI = Array.from({ length: 30 }, () => {
  const duration = 14 + random() * 12
  return {
    x: `${(random() * 100).toFixed(2)}%`,
    width: `${(4 + random() * 3).toFixed(1)}px`,
    height: `${(8 + random() * 5).toFixed(1)}px`,
    duration: `${duration.toFixed(1)}s`,
    delay: `${(-random() * duration).toFixed(1)}s`,
    drift: `${Math.round(random() * 120 - 60)}px`,
    spin: `${Math.round(360 + random() * 540) * (random() < 0.5 ? -1 : 1)}deg`,
  }
})

/** The skyline, as one path for the buildings and one for the lit windows. */
const SKYLINE = (() => {
  const base = 140
  let buildings = ''
  let windows = ''
  let x = -10
  while (x < 1610) {
    const width = 34 + random() * 58
    const height = 34 + random() * 84
    const top = base - height
    buildings += `M${x.toFixed(1)} ${base}V${top.toFixed(1)}h${width.toFixed(1)}V${base}Z`
    if (random() < 0.18) {
      const middle = x + width / 2
      buildings += `M${(middle - 3).toFixed(1)} ${top.toFixed(1)}l3 -16 3 16Z`
    }
    for (let wx = x + 6; wx < x + width - 8; wx += 9) {
      for (let wy = top + 8; wy < base - 8; wy += 12) {
        if (random() < 0.22) windows += `M${wx.toFixed(1)} ${wy.toFixed(1)}h4v6h-4Z`
      }
    }
    x += width + random() * 5
  }
  return { buildings, windows }
})()

/** Enough ornaments for the widest screen; the garland is clipped to the bar. */
const ORNAMENTS = Array.from({ length: 60 }, (_, index) => index)

/** Raised to the coming year from July, to the one just begun until then. */
function celebratedYear(now: Date) {
  return now.getMonth() >= 6 ? now.getFullYear() + 1 : now.getFullYear()
}

export function Backdrop() {
  const still = prefersReducedMotion()
  return (
    <span className="ny-backdrop">
      <span className="ny-stars">
        {STARS.map((star, index) => (
          <span
            key={index}
            className="ny-stars__star"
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
      {still ? null : <Fireworks />}
      {still ? null : <Confetti />}
      <svg
        className="ny-city"
        viewBox="0 0 1600 140"
        preserveAspectRatio="xMidYMax slice"
        focusable="false"
      >
        <path className="ny-city__buildings" d={SKYLINE.buildings} />
        <path className="ny-city__windows" d={SKYLINE.windows} />
      </svg>
    </span>
  )
}

function Confetti() {
  return (
    <span className="ny-confetti">
      {CONFETTI.map((piece, index) => (
        <span
          key={index}
          className="ny-confetti__piece"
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

function Fireworks() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    return startFireworks(canvas, context)
  }, [])

  return <canvas ref={ref} className="ny-fireworks" />
}

interface Rocket {
  x: number
  y: number
  top: number
  speed: number
  colour: string
  wait: number
}

interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  age: number
  life: number
  size: number
  colour: string
}

/**
 * A rocket every few seconds, bursting into sparks that fall and fade. Draws
 * only while something is in the air, and nothing at all in a hidden tab.
 * Returns the cleanup.
 */
function startFireworks(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) {
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  let width = 0
  let height = 0
  const resize = () => {
    width = canvas.clientWidth
    height = canvas.clientHeight
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
  }
  resize()
  window.addEventListener('resize', resize)

  const rockets: Rocket[] = []
  const sparks: Spark[] = []
  let frame = 0
  let timer = 0
  let last = 0

  // Read from the stylesheet, so the colours follow light and dark.
  const palette = () => {
    const style = getComputedStyle(canvas)
    const colours = ['--season-gold', '--season-champagne', '--season-silver']
      .map((name) => style.getPropertyValue(name).trim())
      .filter(Boolean)
    return colours.length ? colours : ['#e8b95b']
  }

  const launch = () => {
    const colours = palette()
    const count = Math.random() < 0.35 ? 2 : 1
    for (let index = 0; index < count; index++) {
      rockets.push({
        x: width * (0.1 + Math.random() * 0.8),
        y: height * 0.92,
        top: height * (0.1 + Math.random() * 0.3),
        speed: Math.max(height, 400) * (0.75 + Math.random() * 0.3),
        colour: colours[Math.floor(Math.random() * colours.length)],
        wait: index * 0.45,
      })
    }
    play()
    schedule()
  }

  const schedule = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(launch, 1800 + Math.random() * 2800)
  }

  const burst = (rocket: Rocket) => {
    const count = 44 + Math.floor(Math.random() * 26)
    const power = 70 + Math.random() * 80
    for (let index = 0; index < count; index++) {
      const angle = (index / count) * Math.PI * 2 + Math.random() * 0.15
      const speed = power * (0.55 + Math.random() * 0.45)
      sparks.push({
        x: rocket.x,
        y: rocket.top,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        age: 0,
        life: 1.1 + Math.random() * 0.9,
        size: 1 + Math.random() * 1.1,
        colour: rocket.colour,
      })
    }
  }

  const step = (time: number) => {
    const dt = Math.min((time - last) / 1000, 0.05)
    last = time

    // Fade what is already drawn, which leaves each spark a short trail.
    context.globalCompositeOperation = 'destination-out'
    context.fillStyle = 'rgba(0, 0, 0, 0.24)'
    context.fillRect(0, 0, width, height)
    context.globalCompositeOperation = 'source-over'

    for (let index = rockets.length - 1; index >= 0; index--) {
      const rocket = rockets[index]
      if (rocket.wait > 0) {
        rocket.wait -= dt
        continue
      }
      rocket.y -= rocket.speed * dt
      context.globalAlpha = 0.85
      context.fillStyle = rocket.colour
      context.fillRect(rocket.x - 1, rocket.y, 2, 9)
      if (rocket.y <= rocket.top) {
        burst(rocket)
        rockets.splice(index, 1)
      }
    }

    const drag = 1 - 1.5 * dt
    for (let index = sparks.length - 1; index >= 0; index--) {
      const spark = sparks[index]
      spark.age += dt
      if (spark.age >= spark.life) {
        sparks.splice(index, 1)
        continue
      }
      spark.vx *= drag
      spark.vy = spark.vy * drag + 52 * dt
      spark.x += spark.vx * dt
      spark.y += spark.vy * dt
      const left = 1 - spark.age / spark.life
      // A little flicker as each one burns out.
      context.globalAlpha = left > 0.35 ? left : left * (0.55 + Math.random() * 0.45)
      context.fillStyle = spark.colour
      context.beginPath()
      context.arc(spark.x, spark.y, spark.size, 0, Math.PI * 2)
      context.fill()
    }
    context.globalAlpha = 1

    if (rockets.length || sparks.length) {
      frame = requestAnimationFrame(step)
    } else {
      frame = 0
      context.clearRect(0, 0, width, height)
    }
  }

  const play = () => {
    if (frame) return
    last = performance.now()
    frame = requestAnimationFrame(step)
  }

  const stop = () => {
    window.clearTimeout(timer)
    cancelAnimationFrame(frame)
    frame = 0
    rockets.length = 0
    sparks.length = 0
    context.clearRect(0, 0, width, height)
  }

  const onVisibility = () => {
    if (document.hidden) stop()
    else schedule()
  }

  document.addEventListener('visibilitychange', onVisibility)
  timer = window.setTimeout(launch, 600)

  return () => {
    stop()
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('resize', resize)
  }
}

export function TopBar() {
  const { pathname } = useLocation()
  // The garland glints again on each new page, then stays lit.
  return (
    <span className="ny-garland" key={pathname}>
      <span className="ny-garland__wire" />
      {ORNAMENTS.map((index) => (
        <span key={index} className="ny-garland__ornament" />
      ))}
    </span>
  )
}

/** Four-pointed sparkle, centred on (0, 0) with radius 12. */
const SPARKLE = 'M0-12C.8-4 4-.8 12 0 4 .8.8 4 0 12-.8 4-4 .8-12 0-4-.8-.8-4 0-12Z'

/** The wishes, written in light. */
export function Greeting() {
  return (
    <span className="ny-greeting">
      <svg className="ny-greeting__sparkles" viewBox="0 0 300 88" focusable="false">
        <path className="ny-sparkle" style={{ '--i': 0 } as CSSProperties} transform="translate(18 22) scale(.7)" d={SPARKLE} />
        <path className="ny-sparkle" style={{ '--i': 1 } as CSSProperties} transform="translate(282 18) scale(.55)" d={SPARKLE} />
        <path className="ny-sparkle" style={{ '--i': 2 } as CSSProperties} transform="translate(258 74) scale(.4)" d={SPARKLE} />
        <path className="ny-sparkle" style={{ '--i': 3 } as CSSProperties} transform="translate(40 76) scale(.35)" d={SPARKLE} />
      </svg>
      <span className="ny-greeting__words">Happy New Year!</span>
    </span>
  )
}

/** Two glasses raised to the year, at the foot of the sidebar. */
export function Sidebar() {
  return (
    <span className="ny-toast">
      <svg className="ny-toast__glasses" viewBox="0 0 96 100" focusable="false">
        <g transform="rotate(14 30 92)">
          <path className="ny-glass__wine" d="M20 22h20l-1.4 18a8.6 8.6 0 0 1-17.2 0z" />
          <path className="ny-glass__bowl" d="M18 10h24l-2 30a10 10 0 0 1-20 0z" />
          <path className="ny-glass__stem" d="M30 50v32M20 86h20" />
        </g>
        <g transform="rotate(-14 66 92)">
          <path className="ny-glass__wine" d="M56 22h20l-1.4 18a8.6 8.6 0 0 1-17.2 0z" />
          <path className="ny-glass__bowl" d="M54 10h24l-2 30a10 10 0 0 1-20 0z" />
          <path className="ny-glass__stem" d="M66 50v32M56 86h20" />
        </g>
        <circle className="ny-bubble" style={{ '--i': 0 } as CSSProperties} cx="31" cy="34" r="1.3" />
        <circle className="ny-bubble" style={{ '--i': 1 } as CSSProperties} cx="64" cy="32" r="1.1" />
        <circle className="ny-bubble" style={{ '--i': 2 } as CSSProperties} cx="35" cy="28" r="0.9" />
        <path className="ny-sparkle" style={{ '--i': 1 } as CSSProperties} transform="translate(48 6) scale(.5)" d={SPARKLE} />
      </svg>
      <span className="ny-toast__words">
        <span className="ny-toast__cheers">Cheers to</span>
        <span className="ny-toast__year">{celebratedYear(new Date())}</span>
      </span>
    </span>
  )
}

/** A starburst on the logo's corner. */
export function Mark() {
  return (
    <svg className="ny-mark" viewBox="0 0 32 26" width="100%" height="100%" focusable="false">
      <path className="ny-mark__star" transform="translate(13 14) scale(.95)" d={SPARKLE} />
      <path className="ny-mark__star" transform="translate(26 5.5) scale(.38)" d={SPARKLE} />
      <circle className="ny-mark__dot" cx="27" cy="19" r="1.3" />
    </svg>
  )
}

/** A glass of champagne in the corner of an empty page. */
export function Empty() {
  return (
    <svg className="ny-flute" viewBox="0 0 40 48" width="100%" height="100%" focusable="false">
      <path className="ny-glass__wine" d="M13 12h14l-1 13a6 6 0 0 1-12 0z" />
      <path className="ny-glass__bowl" d="M11.5 3h17l-1.5 22a7 7 0 0 1-14 0z" />
      <path className="ny-glass__stem" d="M20 32v12M13.5 45h13" />
      <circle className="ny-glass__fizz" cx="18" cy="20" r="1" />
      <circle className="ny-glass__fizz" cx="22" cy="16" r="0.8" />
      <path className="ny-sparkle" transform="translate(34 7) scale(.4)" d={SPARKLE} />
    </svg>
  )
}
