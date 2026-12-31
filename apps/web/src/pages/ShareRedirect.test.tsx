import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { shareLink } from '../lib/share-link'
import { ShareRedirect } from './ShareRedirect'

function Where() {
  const { pathname, search } = useLocation()
  return <p>{pathname + search}</p>
}

function open(address: string) {
  render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/s/:slug" element={<ShareRedirect />} />
        <Route path="/s/:slug/:chapter" element={<ShareRedirect />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('ShareRedirect', () => {
  it('opens the story', () => {
    open(shareLink('', 'the-lamplighter'))
    expect(screen.getByText('/story/the-lamplighter')).toBeTruthy()
  })

  it('opens the chapter at the shared passage', () => {
    open(`${shareLink('', 'the-lamplighter', 2)}?quote=The%20lamp`)
    expect(screen.getByText('/read/the-lamplighter/2?quote=The%20lamp')).toBeTruthy()
  })
})
