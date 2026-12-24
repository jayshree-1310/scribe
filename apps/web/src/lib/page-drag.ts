/**
 * The maths of dragging a page with a finger (Pages mode, touch only). The
 * leaf swings about its spine as far as the finger has gone across the page;
 * letting go past halfway, or with a quick flick, finishes the turn.
 */

/** How far the page swings at most while the finger is down, in degrees. */
export const MAX_DRAG_ANGLE = 100

const START_DISTANCE = 10
const FLICK_SPEED = 0.5

export type DragDirection = 'forward' | 'back'

/** A drag begins once the finger has gone a little way and mostly sideways. */
export function startsDrag(dx: number, dy: number): DragDirection | null {
  if (Math.abs(dx) < START_DISTANCE || Math.abs(dx) < Math.abs(dy) * 1.5) return null
  return dx < 0 ? 'forward' : 'back'
}

/** 0 at rest to 1 with the finger across the page, in the direction of the turn. */
export function dragProgress(dx: number, width: number, direction: DragDirection): number {
  if (width <= 0) return 0
  const along = direction === 'forward' ? -dx : dx
  return Math.min(1, Math.max(0, along / width))
}

export function dragAngle(progress: number): number {
  return progress * MAX_DRAG_ANGLE
}

/** Past halfway, or fast enough (pixels per millisecond) in the direction of the turn. */
export function shouldCommit(progress: number, velocity: number): boolean {
  return progress >= 0.5 || (progress > 0.08 && velocity >= FLICK_SPEED)
}
