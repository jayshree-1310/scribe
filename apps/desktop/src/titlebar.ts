// The window has no system title bar; the page draws its own and tells the
// window what colours the Windows/Linux buttons should sit on. The page is
// untrusted input to the main process, so only plain colours get through.

export const TITLEBAR_HEIGHT = 40;

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB =
  /^rgba?\(\s*\d{1,3}\s*[, ]\s*\d{1,3}\s*[, ]\s*\d{1,3}\s*(?:[,/]\s*(?:0|1|0?\.\d+|\d{1,3}%)\s*)?\)$/i;

export function safeCssColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return v.length <= 40 && (HEX.test(v) || RGB.test(v)) ? v : null;
}

export function parseTitleBarColors(
  value: unknown,
): { color: string; symbolColor: string } | null {
  if (!value || typeof value !== "object") return null;
  const { color, symbolColor } = value as Record<string, unknown>;
  const c = safeCssColor(color);
  const s = safeCssColor(symbolColor);
  return c && s ? { color: c, symbolColor: s } : null;
}
