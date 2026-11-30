/**
 * The row's wording for the notifications with no actor, whose text comes
 * from the server: level-ups and the two moderation notices. Each used to
 * draw a blank line and an empty icon, because the web did not know the type.
 */

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Notification, NotificationType } from '../../types/notifications'
import { NotificationRow } from './NotificationRow'

function row(type: NotificationType, title: string, excerpt: string | null): Notification {
  return {
    id: `n-${type}`,
    type,
    title,
    excerpt,
    href: '/notifications',
    readAt: null,
    createdAt: '2026-11-30T10:00:00.000Z',
    actor: null,
  }
}

function draw(notification: Notification) {
  const { container } = render(<NotificationRow notification={notification} onOpen={() => {}} />)
  return {
    line: container.querySelector('.notification__line')?.textContent,
    excerpt: container.querySelector('.notification__excerpt')?.textContent,
    // An icon with nothing inside it is the blank square this used to draw.
    iconDrawn: (container.querySelector('.notification__icon svg')?.childElementCount ?? 0) > 0,
  }
}

describe('NotificationRow', () => {
  it('says which level was reached, and why underneath', () => {
    const drawn = draw(row('LEVEL_UP', 'Reader level 3', 'You have read 25 chapters.'))
    expect(drawn.line).toBe('You reached Reader level 3')
    expect(drawn.excerpt).toBe('You have read 25 chapters.')
    expect(drawn.iconDrawn).toBe(true)
  })

  it.each([
    ['CONTENT_HIDDEN', 'Your comment was hidden', 'A moderator hid it for spam.'],
    ['REPORT_RESOLVED', 'Your report on a comment was reviewed', 'The content was hidden.'],
  ] as const)('shows a %s notice as the server wrote it', (type, title, excerpt) => {
    const drawn = draw(row(type, title, excerpt))
    expect(drawn.line).toBe(title)
    expect(drawn.excerpt).toBe(excerpt)
    expect(drawn.iconDrawn).toBe(true)
  })

  it('falls back to the title and a bell for a type this build does not know', () => {
    const drawn = draw(row('SOMETHING_NEW' as NotificationType, 'Something happened', null))
    expect(drawn.line).toBe('Something happened')
    expect(drawn.iconDrawn).toBe(true)
  })

  it('opens on click', () => {
    let opened: string | null = null
    render(
      <NotificationRow
        notification={row('LEVEL_UP', 'Author level 2', null)}
        onOpen={(n) => {
          opened = n.id
        }}
      />,
    )
    screen.getByRole('button').click()
    expect(opened).toBe('n-LEVEL_UP')
  })
})
