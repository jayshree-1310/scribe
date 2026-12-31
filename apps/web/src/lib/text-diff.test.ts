import { describe, expect, it } from 'vitest'
import { diffText, type DiffPart } from './text-diff'

const before = (parts: DiffPart[]) =>
  parts.filter((part) => part.kind !== 'added').map((part) => part.text).join('')
const after = (parts: DiffPart[]) =>
  parts.filter((part) => part.kind !== 'removed').map((part) => part.text).join('')
const changed = (parts: DiffPart[]) => parts.filter((part) => part.kind !== 'same')

describe('diffText', () => {
  it('finds nothing to mark in equal texts', () => {
    expect(changed(diffText('One.\n\nTwo.', 'One.\n\nTwo.'))).toEqual([])
    expect(changed(diffText('', ''))).toEqual([])
  })

  it('marks only the word that changed', () => {
    const parts = diffText('The tide came in slowly.', 'The tide went in slowly.')
    expect(changed(parts)).toEqual([
      { kind: 'removed', text: 'came' },
      { kind: 'added', text: 'went' },
    ])
  })

  it('marks a rewritten sentence as one phrase out and one in', () => {
    const parts = diffText('Say it: nobody spoke at all.', 'Say it: Mara counted lamps.')
    expect(changed(parts)).toEqual([
      { kind: 'removed', text: 'nobody spoke at all.' },
      { kind: 'added', text: 'Mara counted lamps.' },
    ])
  })

  it('marks a removed paragraph and leaves its neighbours alone', () => {
    const parts = diffText('First.\n\nMiddle.\n\nLast.', 'First.\n\nLast.')
    expect(changed(parts).every((part) => part.kind === 'removed')).toBe(true)
    expect(changed(parts).map((part) => part.text).join('')).toContain('Middle.')
  })

  it('rebuilds both texts exactly', () => {
    const pairs: [string, string][] = [
      ['', 'New text.'],
      ['Old text.', ''],
      ['a b c\nd e f\n', 'a c\n\nd  e g'],
      ['Same start, then this', 'Same start, then that\nand more'],
    ]
    for (const [from, to] of pairs) {
      const parts = diffText(from, to)
      expect(before(parts)).toBe(from)
      expect(after(parts)).toBe(to)
    }
  })

  it('still rebuilds both texts when they are too large to compare word by word', () => {
    const from = Array.from({ length: 4000 }, (_, i) => `old${i}`).join(' ')
    const to = Array.from({ length: 4000 }, (_, i) => `new${i}`).join(' ')
    const parts = diffText(from, to)
    expect(before(parts)).toBe(from)
    expect(after(parts)).toBe(to)
  })
})
