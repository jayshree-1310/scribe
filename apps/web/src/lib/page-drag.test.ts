import { describe, expect, it } from 'vitest'
import { dragAngle, dragProgress, MAX_DRAG_ANGLE, shouldCommit, startsDrag } from './page-drag'

describe('page drag', () => {
  it('starts on a mostly sideways move, in its direction', () => {
    expect(startsDrag(-20, 2)).toBe('forward')
    expect(startsDrag(20, -3)).toBe('back')
    expect(startsDrag(5, 0)).toBeNull()
    expect(startsDrag(-20, 30)).toBeNull()
  })

  it('measures progress along the turn only', () => {
    expect(dragProgress(-100, 400, 'forward')).toBeCloseTo(0.25)
    expect(dragProgress(100, 400, 'forward')).toBe(0)
    expect(dragProgress(300, 400, 'back')).toBeCloseTo(0.75)
    expect(dragProgress(-900, 400, 'forward')).toBe(1)
    expect(dragProgress(-10, 0, 'forward')).toBe(0)
  })

  it('swings further the further the finger goes', () => {
    expect(dragAngle(0)).toBe(0)
    expect(dragAngle(1)).toBe(MAX_DRAG_ANGLE)
  })

  it('finishes the turn past halfway or on a flick, and falls back otherwise', () => {
    expect(shouldCommit(0.6, 0)).toBe(true)
    expect(shouldCommit(0.3, 0.1)).toBe(false)
    expect(shouldCommit(0.3, 0.8)).toBe(true)
    expect(shouldCommit(0.02, 2)).toBe(false)
  })
})
