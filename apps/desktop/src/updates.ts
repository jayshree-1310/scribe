// Update decisions kept apart from Electron so they can be tested. The shell
// only changes when the app is reinstalled; the pages load live, so most
// changes never need an update at all.

export interface UpdateEnvironment {
  isPackaged: boolean;
  platform: NodeJS.Platform;
  // Set by the Linux and test builds that have nowhere to update from.
  disabled?: string;
  // Set inside an AppImage; a .deb is updated by the package manager instead.
  appImage?: string;
}

// A development run (`electron .`) has no installer to replace, and a Linux
// .deb install is left to the package manager, so neither looks for updates.
export function shouldCheckForUpdates(env: UpdateEnvironment): boolean {
  if (env.disabled === "1") return false;
  if (!env.isPackaged) return false;
  if (env.platform === "linux") return Boolean(env.appImage);
  return env.platform === "darwin" || env.platform === "win32";
}

// How often a long-running app asks again: at start, then every four hours.
export const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
