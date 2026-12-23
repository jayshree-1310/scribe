// Remembering where the window was. The decisions are kept apart from Electron
// so they can be tested: a saved position on a monitor that is no longer
// plugged in must not put the window off screen.

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SavedWindow extends Partial<Bounds> {
  maximized?: boolean;
}

export const DEFAULT_SIZE = { width: 1280, height: 860 };
export const MIN_SIZE = { width: 420, height: 600 };

function finite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/** Overlap of two rectangles, in pixels squared. */
function overlap(a: Bounds, b: Bounds): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * What to open the window with. Size is always honoured (within limits); the
 * position only if enough of the window would still be visible on some screen,
 * otherwise the system centres it.
 */
export function restoreBounds(
  saved: unknown,
  screens: Bounds[],
): {
  size: { width: number; height: number };
  position?: { x: number; y: number };
  maximized: boolean;
} {
  const s = (saved && typeof saved === "object" ? saved : {}) as SavedWindow;
  const width = finite(s.width)
    ? Math.max(MIN_SIZE.width, Math.round(s.width))
    : DEFAULT_SIZE.width;
  const height = finite(s.height)
    ? Math.max(MIN_SIZE.height, Math.round(s.height))
    : DEFAULT_SIZE.height;
  const result: ReturnType<typeof restoreBounds> = {
    size: { width, height },
    maximized: s.maximized === true,
  };
  if (finite(s.x) && finite(s.y)) {
    const box = { x: Math.round(s.x), y: Math.round(s.y), width, height };
    const visible = screens.some((screen) => overlap(box, screen) >= 200 * 200);
    if (visible) result.position = { x: box.x, y: box.y };
  }
  return result;
}
