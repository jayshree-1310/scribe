/**
 * Where the desktop installers are and which one to offer first.
 *
 * `desktop-release` (see `.github/workflows`) attaches the installers to a
 * GitHub Release under names with no version in them, so the "latest" address
 * always reaches the newest one. `VITE_DESKTOP_DOWNLOAD_BASE` points somewhere
 * else if the installers move (for example to a bucket).
 */

export type DesktopPlatform = "mac" | "windows";

const DEFAULT_BASE =
  "https://github.com/jsargusoft/scribe/releases/latest/download";

export const DESKTOP_DOWNLOAD_BASE = (
  (import.meta.env.VITE_DESKTOP_DOWNLOAD_BASE as string | undefined) ||
  DEFAULT_BASE
).replace(/\/+$/, "");

/** Must match `artifactName` in apps/desktop/electron-builder.yml. */
export const DESKTOP_FILES: Record<DesktopPlatform, string> = {
  mac: "Scribe-mac-universal.dmg",
  windows: "Scribe-win-x64.exe",
};

export function desktopDownloadUrl(platform: DesktopPlatform): string {
  return `${DESKTOP_DOWNLOAD_BASE}/${DESKTOP_FILES[platform]}`;
}

/**
 * The visitor's computer, or null on a phone, a tablet or anything the app is
 * not made for. iPads report themselves as Macs, so touch screens are ruled
 * out first.
 */
export function detectDesktopPlatform(
  userAgent: string,
  maxTouchPoints = 0,
): DesktopPlatform | null {
  if (/android|iphone|ipad|ipod|mobile/i.test(userAgent)) return null;
  if (/windows/i.test(userAgent)) return "windows";
  if (/macintosh|mac os x/i.test(userAgent)) {
    return maxTouchPoints > 1 ? null : "mac";
  }
  return null;
}
