// On Linux a scribe:// link only reaches the app if a .desktop file names it
// as the handler. The .deb installs one; running from source (`pnpm dev`) or as
// an AppImage does not, and Electron's setAsDefaultProtocolClient does nothing
// useful without one. So the app writes its own, in the user's own folder.

// Named after the window class (`scribe`) so the dock and taskbar match the
// window to this entry and show its icon instead of a generic one.
export const DESKTOP_FILE_NAME = "scribe.desktop";
export const OLD_DESKTOP_FILE_NAME = "scribe-link-handler.desktop";

// The Exec line is parsed by the desktop environment, so each word is quoted
// and the characters that are special inside quotes are escaped.
export function quoteExecArg(arg: string): string {
  return `"${arg.replace(/(["`$\\])/g, "\\$1").replace(/%/g, "%%")}"`;
}

export function desktopEntry(command: string[], icon = "scribe"): string {
  return [
    "[Desktop Entry]",
    "Type=Application",
    "Name=Scribe",
    "Comment=Read, write and share stories",
    `Icon=${icon}`,
    "StartupWMClass=scribe",
    "Categories=Office;Literature;",
    `Exec=${[...command.map(quoteExecArg), "%U"].join(" ")}`,
    "Terminal=false",
    "MimeType=x-scheme-handler/scribe;",
    "",
  ].join("\n");
}

/** True for an app the .deb put in /opt or /usr, whose own .desktop file handles links. */
export function isSystemInstall(execPath: string): boolean {
  return /^\/(opt|usr)\//.test(execPath);
}

/**
 * The command that starts this copy of the app: the AppImage file itself when
 * there is one, otherwise Electron and the app folder (development).
 */
export function launchCommand(opts: {
  appImage?: string;
  execPath: string;
  appPath?: string;
  argv: string[];
}): string[] {
  if (opts.appImage) return [opts.appImage];
  // Flags a copy needed to start are needed again when a link starts it, and a
  // copy with its own profile must open links in that profile.
  const flags = opts.argv.filter(
    (a) => a === "--no-sandbox" || a.startsWith("--user-data-dir="),
  );
  return [opts.execPath, ...flags, ...(opts.appPath ? [opts.appPath] : [])];
}
