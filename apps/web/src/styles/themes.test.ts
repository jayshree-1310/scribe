/**
 * Every palette has to be readable: the default violet, each colour theme and
 * each season's colours, in light and in dark, from the page itself to the
 * sidebar and the buttons. Reads the stylesheets
 * themselves, so a new theme or season (or a changed value) is checked
 * without anyone listing it here.
 */

import { describe, expect, it } from 'vitest'
import { SEASONS, SEASON_IDS } from '../lib/seasons'
import { ACCENTS, DEFAULT_ACCENT } from '../lib/theme'
import baseCss from '../index.css?raw'
import themesCss from './themes.css?raw'

type Vars = Record<string, string>
type Mode = 'light' | 'dark'

/** The custom properties declared in a top-level rule with exactly this selector. */
function block(css: string, selector: string): Vars | null {
  const start = css.indexOf(`${selector} {`)
  if (start === -1) return null
  const end = css.indexOf('}', start)
  const vars: Vars = {}
  for (const match of css.slice(start, end).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    vars[match[1]] = match[2].trim()
  }
  return vars
}

const root = block(baseCss, "[data-theme='light']")
const dark = block(baseCss, "[data-theme='dark']")

function basePalette(mode: Mode): Vars {
  return mode === 'light' ? { ...root } : { ...root, ...dark }
}

function accentBlock(mode: Mode, id: string): Vars | null {
  return block(themesCss, `[data-theme='${mode}'][data-accent='${id}']`)
}

function seasonBlock(mode: Mode, id: string): Vars | null {
  return block(themesCss, `[data-theme='${mode}'][data-season='${id}']`)
}

/**
 * What every colour theme and every season has to set: the whole page, not
 * just the accent, so nothing of another palette shows through.
 */
const PALETTE_VARS = [
  '--bg',
  '--bg-tint',
  '--surface',
  '--surface-2',
  '--surface-3',
  '--surface-hover',
  '--border',
  '--border-strong',
  '--text',
  '--text-secondary',
  '--text-muted',
  '--brand',
  '--brand-hover',
  '--brand-fg',
  '--brand-soft',
  '--brand-border',
  '--brand-ring',
  '--plum',
  '--plum-soft',
  '--skeleton-base',
  '--skeleton-sheen',
]

/** What a block may set besides: a stronger frame, and a season's artwork. */
const OPTIONAL_VARS = ['--sidebar-bg', '--nav-active-bg', '--nav-active-fg', '--star']
const isKnown = (name: string) =>
  PALETTE_VARS.includes(name) || OPTIONAL_VARS.includes(name) || name.startsWith('--season-')

const OTHER_ACCENTS = ACCENTS.filter((accent) => accent.id !== DEFAULT_ACCENT)

/* WCAG 2 relative luminance and contrast ---------------------------------- */

function rgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '')
  const full = value.length === 3 ? [...value].map((c) => c + c).join('') : value
  if (!/^[0-9a-f]{6}$/i.test(full)) throw new Error(`Not a hex colour: ${hex}`)
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number]
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((channel) => {
    const c = channel / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const PAGE = ['--bg', '--bg-tint', '--surface', '--surface-2', '--surface-3', '--surface-hover']

/** [text, background, minimum ratio]: every pair a palette must reach. */
const PAIRS: [string, string, number][] = [
  // Body text and secondary text, on the page and on every surface.
  ...PAGE.flatMap((background): [string, string, number][] => [
    ['--text', background, 4.5],
    ['--text-secondary', background, 4.5],
  ]),
  // Muted text (timestamps, counts) on the page and on cards. A touch under
  // AA, as the default palette has always been.
  ['--text-muted', '--bg', 4],
  ['--text-muted', '--surface', 4],
  ['--text-muted', '--surface-2', 4],
  // Text on a filled button, at rest and hovered.
  ['--brand-fg', '--brand', 4.5],
  ['--brand-fg', '--brand-hover', 4.5],
  // The brand colour as link text, on the page and on every surface.
  ['--brand', '--bg', 4.5],
  ['--brand', '--bg-tint', 4.5],
  ['--brand', '--surface', 4.5],
  ['--brand', '--surface-2', 4.5],
  ['--brand', '--surface-3', 4.5],
  ['--brand', '--brand-soft', 4.5],
  // The second accent, on its own tint and on a card.
  ['--plum', '--plum-soft', 4.5],
  ['--plum', '--surface', 4.5],
]

/** The colours a `--sidebar-bg` gradient passes through. */
function stops(value: string): string[] {
  return value.match(/#[0-9a-f]{3,6}\b/gi) ?? []
}

function checkPalette(palette: Vars) {
  const failures: string[] = []
  const check = (text: string, background: string, label: string, minimum: number) => {
    const ratio = contrast(text, background)
    if (ratio < minimum) failures.push(`${label}: ${ratio.toFixed(2)}`)
  }
  for (const [text, background, minimum] of PAIRS) {
    check(palette[text], palette[background], `${text} on ${background}`, minimum)
  }
  // The current page in the sidebar, when a theme fills it in.
  if (palette['--nav-active-bg'] || palette['--nav-active-fg']) {
    check(palette['--nav-active-fg'], palette['--nav-active-bg'], '--nav-active-fg on --nav-active-bg', 4.5)
  }
  // The sidebar's links, wherever they sit on its gradient.
  for (const stop of stops(palette['--sidebar-bg'] ?? '')) {
    check(palette['--text-secondary'], stop, `--text-secondary on --sidebar-bg ${stop}`, 4.5)
  }
  return failures
}

describe('the stylesheets', () => {
  it('can be read', () => {
    expect(root?.['--brand']).toMatch(/^#/)
    expect(dark?.['--brand']).toMatch(/^#/)
  })
})

describe('the default palette', () => {
  for (const mode of ['light', 'dark'] as const) {
    it(`is readable in ${mode}`, () => {
      expect(checkPalette(basePalette(mode))).toEqual([])
    })
  }

  it("colours the installed app's title bar with its brand colour", () => {
    const violet = ACCENTS.find((accent) => accent.id === DEFAULT_ACCENT)
    expect(violet?.themeColor).toBe(basePalette('light')['--brand'])
  })

  it('has no block of its own, since index.css already says it', () => {
    expect(accentBlock('light', DEFAULT_ACCENT)).toBeNull()
    expect(accentBlock('dark', DEFAULT_ACCENT)).toBeNull()
  })
})

describe.each(OTHER_ACCENTS)('the $name colour theme', (accent) => {
  it('sets the whole palette, in light and in dark', () => {
    for (const mode of ['light', 'dark'] as const) {
      const names = Object.keys(accentBlock(mode, accent.id) ?? {})
      expect(names, mode).toEqual(expect.arrayContaining(PALETTE_VARS))
      expect(names.filter((name) => !isKnown(name)), mode).toEqual([])
    }
  })

  for (const mode of ['light', 'dark'] as const) {
    it(`is readable in ${mode}`, () => {
      const palette = { ...basePalette(mode), ...accentBlock(mode, accent.id) }
      expect(checkPalette(palette)).toEqual([])
    })
  }

  it("colours the installed app's title bar with its brand colour", () => {
    expect(accent.themeColor).toBe(accentBlock('light', accent.id)?.['--brand'])
  })
})

it('lists every colour theme and season in the inline script that applies it before paint', async () => {
  const html = (await import('../../index.html?raw')).default
  for (const accent of OTHER_ACCENTS) {
    expect(html, accent.id).toContain(`accent === '${accent.id}'`)
  }
  for (const id of SEASON_IDS) {
    expect(html, id).toContain(`id === '${id}'`)
  }
})

describe.each(SEASON_IDS)('the %s palette', (id) => {
  it('has a light block and a dark block that set the same colours', () => {
    const light = seasonBlock('light', id)
    const darkBlock = seasonBlock('dark', id)
    expect(light, 'light block').not.toBeNull()
    expect(darkBlock, 'dark block').not.toBeNull()
    expect(Object.keys(darkBlock ?? {}).sort()).toEqual(Object.keys(light ?? {}).sort())
  })

  // So none of the reader's colour theme shows through a season.
  it('sets the whole palette, and nothing it should not', () => {
    const names = Object.keys(seasonBlock('light', id) ?? {})
    expect(names).toEqual(expect.arrayContaining(PALETTE_VARS))
    expect(names.filter((name) => !isKnown(name))).toEqual([])
  })

  for (const mode of ['light', 'dark'] as const) {
    it(`is readable in ${mode}`, () => {
      const palette = { ...basePalette(mode), ...seasonBlock(mode, id) }
      expect(checkPalette(palette)).toEqual([])
    })
  }

  it("colours the installed app's title bar from its own palette", () => {
    const season = SEASONS.find((entry) => entry.id === id)
    const colours = [
      ...Object.values(seasonBlock('light', id) ?? {}),
      ...Object.values(seasonBlock('dark', id) ?? {}),
    ]
    expect(colours).toContain(season?.themeColor)
  })
})
