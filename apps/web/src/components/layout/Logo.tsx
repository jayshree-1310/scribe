import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { cn } from '../../lib/cn'

interface LogoProps {
  to?: string
  size?: 'sm' | 'md' | 'lg' | 'xl'
  /** Renders the mark alone, without the wordmark — for tight chrome. */
  markOnly?: boolean
  className?: string
  /**
   * Drawn on the mark's corner, beside the link rather than inside it (a
   * button cannot sit in a link): the season's mark in the app shell. The
   * lockup is then wrapped in `.logo-anchor`, which takes `className`.
   */
  adornment?: ReactNode
}

/**
 * The Scribe mark: a bookmark that ends in a pen nib, drawn as one solid shape
 * with the nib's breather hole and slit cut out.
 *
 * It is deliberately a single bold silhouette with no interior detail — the
 * mark has to survive a 16px favicon and a monochrome print, and thin strokes
 * or punched-out details turn to mush at that size. The bookmark also says
 * what Scribe is for (stories you keep and come back to) without resorting to
 * the open-book glyph every reading app already uses.
 */
export function ScribeMark({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width="100%"
      height="100%"
      role="presentation"
      focusable="false"
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M7.1 6.15a2.25 2.25 0 0 1 2.25-2.25h5.3a2.25 2.25 0 0 1 2.25 2.25v5.6c0 3.15-2.5 5.25-4.9 8.4C9.6 17.3 7.1 15.7 7.1 11.75z M12 9a1.3 1.3 0 1 0 0 2.6A1.3 1.3 0 0 0 12 9z M11.55 11.7h.9v7.5h-.9z"
      />
    </svg>
  )
}

/** Scribe lockup: the bookmark mark in a brand tile beside an editorial wordmark. */
export function Logo({ to = '/', size = 'md', markOnly = false, className, adornment }: LogoProps) {
  const content = (
    <>
      <span className="logo__mark" aria-hidden="true">
        <ScribeMark />
      </span>
      {markOnly ? (
        <span className="visually-hidden">Scribe</span>
      ) : (
        <span className="logo__word">Scribe</span>
      )}
    </>
  )

  const classes = cn(
    'logo',
    `logo--${size}`,
    markOnly && 'logo--mark-only',
    adornment === undefined && className,
  )

  const lockup = to ? (
    <Link className={classes} to={to} aria-label={markOnly ? 'Scribe' : undefined}>
      {content}
    </Link>
  ) : (
    <span className={classes}>{content}</span>
  )

  if (adornment === undefined) return lockup

  return (
    <span className={cn('logo-anchor', `logo-anchor--${size}`, className)}>
      {lockup}
      {adornment}
    </span>
  )
}
