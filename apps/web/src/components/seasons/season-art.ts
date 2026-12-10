/**
 * A season's decorations, and how to load them.
 *
 * Kept apart from the components in `SeasonDecor.tsx` so both stay
 * Fast-Refresh friendly.
 *
 * Each season is one module (`Christmas.tsx`, ...) that exports the pieces it
 * draws, by slot. It is loaded with a dynamic `import()` only while that
 * season is on, so the rest of the year the decorations cost nothing: no
 * script, no styles. They are SVG and CSS animations that move with
 * `transform` and `opacity`; there is no animation library.
 */

import { createContext, type ComponentType } from 'react'
import type { Season, SeasonId } from '../../lib/seasons'

export interface SeasonArt {
  /**
   * Behind everything in the app's frame (a snowy hillside, a night sky).
   * Fixed to the window, under the content: it shows between the cards.
   */
  Backdrop?: ComponentType
  /** Along the top bar, behind its controls (lights, lanterns). */
  TopBar?: ComponentType
  /** At the foot of the sidebar's navigation, when there is room. */
  Sidebar?: ComponentType
  /** Beside the greeting at the top of Home, on wide screens. */
  Greeting?: ComponentType
  /** On the logo; tapping it opens the season's popover. Every season has one. */
  Mark: ComponentType
  /** In the corner of an empty page. */
  Empty?: ComponentType
}

export type SeasonSlotName = 'Backdrop' | 'TopBar' | 'Sidebar' | 'Greeting' | 'Empty'

export const SEASON_ART: Record<SeasonId, () => Promise<SeasonArt>> = {
  halloween: () => import('./Halloween'),
  diwali: () => import('./Diwali'),
  christmas: () => import('./Christmas'),
  newyear: () => import('./NewYear'),
  lunarnewyear: () => import('./LunarNewYear'),
  eid: () => import('./Eid'),
  birthday: () => import('./Birthday'),
}

export interface SeasonDecorValue {
  season: Season
  art: SeasonArt
}

/**
 * Null wherever decorations must not appear: outside the app shell, on the
 * pages `decoratesPath` rules out, and inside dialogs.
 */
export const SeasonDecorContext = createContext<SeasonDecorValue | null>(null)
