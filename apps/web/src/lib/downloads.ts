/**
 * Where the desktop installers are and which one to offer first.
 *
 * `desktop-release` (see `.github/workflows`) attaches the installers to a
 * GitHub Release under names with no version in them, so the "latest" address
 * always reaches the newest one. `VITE_DESKTOP_DOWNLOAD_BASE` points somewhere
 * else if the installers move (for example to a bucket).
 */

import { useEffect, useState } from "react";

export type DesktopPlatform = "mac" | "windows" | "linux";

const DEFAULT_BASE =
  "https://github.com/jayshree-1310/scribe/releases/latest/download";

export const DESKTOP_DOWNLOAD_BASE = (
  (import.meta.env.VITE_DESKTOP_DOWNLOAD_BASE as string | undefined) ||
  DEFAULT_BASE
).replace(/\/+$/, "");

/** Must match `artifactName` in apps/desktop/electron-builder.yml. */
export const DESKTOP_FILES: Record<DesktopPlatform, string> = {
  mac: "Scribe-mac-universal.dmg",
  windows: "Scribe-win-x64.exe",
  // The .deb is the one for Ubuntu and Debian; see DESKTOP_LINUX_APPIMAGE.
  linux: "Scribe-linux-amd64.deb",
};

/** Every other Linux: runs without installing, once marked as a program. */
export const DESKTOP_LINUX_APPIMAGE = "Scribe-linux-x64.AppImage";

export function desktopDownloadUrl(platform: DesktopPlatform): string {
  return `${DESKTOP_DOWNLOAD_BASE}/${DESKTOP_FILES[platform]}`;
}

/**
 * The visitor's computer, or null on a phone, a tablet or anything the app is
 * not made for (ChromeOS reports itself as Linux, and is left out). iPads report themselves as Macs, so touch screens are ruled
 * out first.
 */
export function detectDesktopPlatform(
  userAgent: string,
  maxTouchPoints = 0,
): DesktopPlatform | null {
  if (/android|iphone|ipad|ipod|mobile|cros/i.test(userAgent)) return null;
  if (/windows/i.test(userAgent)) return "windows";
  if (/linux|x11/i.test(userAgent)) return "linux";
  if (/macintosh|mac os x/i.test(userAgent)) {
    return maxTouchPoints > 1 ? null : "mac";
  }
  return null;
}

/**
 * What the download page knows about the newest release. "unavailable" means
 * there is none yet (GitHub answers 404), so the page says so instead of
 * handing out links that lead to an error page.
 */
export type ReleaseStatus =
  | { state: "checking" }
  | { state: "available"; version: string | null }
  | { state: "unavailable" };

/** The GitHub API address for the newest release of the repository the links point at. */
export function releaseApiUrl(base: string): string | null {
  const m =
    /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/latest\/download$/.exec(
      base,
    );
  return m
    ? `https://api.github.com/repos/${m[1]}/${m[2]}/releases/latest`
    : null;
}

export function useDesktopRelease(): ReleaseStatus {
  const apiUrl = releaseApiUrl(DESKTOP_DOWNLOAD_BASE);
  const [status, setStatus] = useState<ReleaseStatus>(
    // Installers hosted somewhere else are taken as being there.
    apiUrl ? { state: "checking" } : { state: "available", version: null },
  );

  useEffect(() => {
    if (!apiUrl) return;
    const controller = new AbortController();
    fetch(apiUrl, {
      signal: controller.signal,
      headers: { Accept: "application/vnd.github+json" },
    })
      .then(async (res) => {
        if (res.status === 404) return setStatus({ state: "unavailable" });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { tag_name?: string };
        const tag = body.tag_name ?? "";
        setStatus({
          state: "available",
          version: tag.replace(/^desktop-v/, "") || null,
        });
      })
      // Rate-limited or offline: show the links rather than hide them.
      .catch((err: unknown) => {
        if ((err as { name?: string }).name !== "AbortError") {
          setStatus({ state: "available", version: null });
        }
      });
    return () => controller.abort();
  }, [apiUrl]);

  return status;
}
