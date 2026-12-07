/**
 * Every palette has to be readable: the default violet and each season's
 * colours, in light and in dark. Reads the stylesheets themselves, so a new
 * season (or a changed value) is checked without anyone listing it here.
 */

import { describe, expect, it } from 'vitest'
import { SEASON_IDS } from '../lib/seasons'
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

const root = block(baseCss, ':root')
const dark = block(baseCss, "[data-theme='dark']")

function basePalette(mode: Mode): Vars {
  return mode === 'light' ? { ...root } : { ...root, ...dark }
}

function seasonBlock(mode: Mode, id: string): Vars | null {
  return block(themesCss, `[data-theme='${mode}'][data-season='${id}']`)
}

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

/** [text, background]: every pair that must reach 4.5:1. */
const PAIRS: [string, string][] = [
  // Text on a filled button, at rest and hovered.
  ['--brand-fg', '--brand'],
  ['--brand-fg', '--brand-hover'],
  // The brand colour as link text, on the page and on every surface.
  ['--brand', '--bg'],
  ['--brand', '--bg-tint'],
  ['--brand', '--surface'],
  ['--brand', '--surface-2'],
  ['--brand', '--surface-3'],
  ['--brand', '--brand-soft'],
  // The second accent, on its own tint and on a card.
  ['--plum', '--plum-soft'],
  ['--plum', '--surface'],
]

function checkPalette(palette: Vars) {
  const failures: string[] = []
  for (const [text, background] of PAIRS) {
    const ratio = contrast(palette[text], palette[background])
    if (ratio < 4.5) failures.push(`${text} on ${background}: ${ratio.toFixed(2)}`)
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
})

describe.each(SEASON_IDS)('the %s palette', (id) => {
  it('has a light block and a dark block that set the same colours', () => {
    const light = seasonBlock('light', id)
    const darkBlock = seasonBlock('dark', id)
    expect(light, 'light block').not.toBeNull()
    expect(darkBlock, 'dark block').not.toBeNull()
    expect(Object.keys(darkBlock ?? {}).sort()).toEqual(Object.keys(light ?? {}).sort())
  })

  it('sets every brand colour', () => {
    const light = seasonBlock('light', id) ?? {}
    for (const name of ['--brand', '--brand-hover', '--brand-fg', '--brand-soft', '--brand-border', '--brand-ring']) {
      expect(light[name], name).toBeDefined()
    }
  })

  for (const mode of ['light', 'dark'] as const) {
    it(`is readable in ${mode}`, () => {
      const palette = { ...basePalette(mode), ...seasonBlock(mode, id) }
      expect(checkPalette(palette)).toEqual([])
    })
  }
})
