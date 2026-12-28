import { useId } from 'react'
import type { BadgeCategory } from '../../types/gamification'

/** One silhouette per category, on a 100×112 box centred at (50, 48). */
const SHAPES: Record<BadgeCategory, string> = {
  // Shield
  reading: 'M50 6 88 18V48C88 70 72 83 50 91 28 83 12 70 12 48V18Z',
  // Hexagon
  writing: 'M50 5 87 26.5V69.5L50 91 13 69.5V26.5Z',
  // Sixteen-point rosette
  community:
    'M50 4 58.2 10.8 68.4 7.6 73.5 17 84.1 17.9 85.1 28.5 94.4 33.6 91.2 43.8 98 52 91.2 60.2 94.4 70.4 85 75.5 84.1 86.1 73.5 87 68.4 96.4 58.2 93.2 50 100 41.8 93.2 31.6 96.4 26.5 87 15.9 86.1 14.9 75.5 5.6 70.4 8.8 60.2 2 52 8.8 43.8 5.6 33.6 15 28.5 15.9 17.9 26.5 17 31.6 7.6 41.8 10.8Z',
}

/** Ribbon, tier-metal rim and enamel centre. Colours come from the tile's CSS. */
export function BadgeMedal({ category }: { category: BadgeCategory }) {
  const id = useId()
  const metal = `${id}metal`
  const enamel = `${id}enamel`
  const shape = SHAPES[category]
  /** Shrinks the silhouette about its own centre. */
  const inset = (scale: number) => `translate(50 50) scale(${scale}) translate(-50 -50)`

  return (
    <svg className="medal" viewBox="0 0 100 112" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={metal} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" className="medal__metal-light" />
          <stop offset="0.45" className="medal__metal" />
          <stop offset="0.6" className="medal__metal-light" />
          <stop offset="1" className="medal__metal-dark" />
        </linearGradient>
        <linearGradient id={enamel} x1="0" y1="0" x2="0.6" y2="1">
          <stop offset="0" className="medal__enamel-light" />
          <stop offset="0.55" className="medal__enamel" />
          <stop offset="1" className="medal__enamel-dark" />
        </linearGradient>
      </defs>

      <path className="medal__ribbon" d="M24 62 8 104l15-4 9 12 18-42Z" />
      <path className="medal__ribbon medal__ribbon--alt" d="M76 62 92 104l-15-4-9 12-18-42Z" />

      <path d={shape} fill={`url(#${metal})`} />
      <path d={shape} fill={`url(#${metal})`} transform={`${inset(0.86)} rotate(180 50 50)`} />
      <path d={shape} fill={`url(#${enamel})`} transform={inset(0.74)} />
      <ellipse className="medal__gloss" cx="40" cy="32" rx="22" ry="11" transform="rotate(-28 40 32)" />
      <path className="medal__spark" d="M74 20l2.2 6.3 6.3 2.2-6.3 2.2-2.2 6.3-2.2-6.3-6.3-2.2 6.3-2.2Z" />
    </svg>
  )
}
