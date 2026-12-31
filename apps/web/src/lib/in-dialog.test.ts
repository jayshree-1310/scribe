import { expect, it } from 'vitest'
import { inDialog } from './in-dialog'

it('tells an event inside a dialog from one in the page around it', () => {
  document.body.innerHTML = '<main><p>Prose</p><dialog open><label>Spam</label></dialog></main>'

  expect(inDialog({ target: document.querySelector('label') })).toBe(true)
  expect(inDialog({ target: document.querySelector('p') })).toBe(false)
  expect(inDialog({ target: document })).toBe(false)
  expect(inDialog({ target: null })).toBe(false)
})
