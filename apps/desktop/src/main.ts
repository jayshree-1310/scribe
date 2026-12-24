import {
  app,
  BrowserWindow,
  ipcMain,
  nativeTheme,
  screen,
  shell,
  Menu,
} from "electron";
import fs from "node:fs";
import os from "node:os";
import { execFile } from "node:child_process";
import path from "node:path";
import {
  PROTOCOL,
  externalUrlToOpen,
  findScribeLink,
  isInternalUrl,
  resolveWebUrl,
} from "./links";
import { SignInCoordinator } from "./signin";
import { buildMenu } from "./menu";
import {
  DESKTOP_FILE_NAME,
  OLD_DESKTOP_FILE_NAME,
  desktopEntry,
  isSystemInstall,
  launchCommand,
} from "./linux-protocol";
import { TITLEBAR_HEIGHT, parseTitleBarColors } from "./titlebar";
import { MIN_SIZE, restoreBounds } from "./window-state";
import { UPDATE_CHECK_INTERVAL_MS, shouldCheckForUpdates } from "./updates";

const webUrl = resolveWebUrl(process.env.SCRIBE_WEB_URL);

let mainWindow: BrowserWindow | null = null;
const signIn = new SignInCoordinator();

function openInBrowser(target: string): void {
  const safe = externalUrlToOpen(target);
  if (safe) void shell.openExternal(safe);
}

const stateFile = () => path.join(app.getPath("userData"), "window-state.json");

function readWindowState(): unknown {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), "utf8"));
  } catch {
    return null;
  }
}

function saveWindowState(win: BrowserWindow): void {
  try {
    const b = win.getNormalBounds();
    fs.writeFileSync(
      stateFile(),
      JSON.stringify({ ...b, maximized: win.isMaximized() }),
    );
  } catch {
    // Not remembering where the window was is not worth an error.
  }
}

function createWindow(): void {
  const restored = restoreBounds(
    readWindowState(),
    screen.getAllDisplays().map((d) => d.workArea),
  );
  const win = new BrowserWindow({
    ...restored.size,
    ...restored.position,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    title: "Scribe",
    // Linux takes the dock/taskbar icon from the window (the packaged .deb also
    // installs it); Mac and Windows get theirs from the installer.
    icon: path.join(__dirname, "..", "resources", "icon.png"),
    // Matches the page's own background so there is no white flash while it loads.
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0b1610" : "#ebf4ee",
    // Windows and Linux: the menu bar stays out of sight until Alt is pressed.
    autoHideMenuBar: true,
    // No system title bar: the page draws its own (apps/web styles/desktop.css).
    // A Mac keeps its traffic-light buttons, set in from the corner; Windows and
    // Linux get their buttons drawn over the right end of the page's bar.
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const }
      : {
          titleBarStyle: "hidden" as const,
          titleBarOverlay: {
            color: "#00000000",
            symbolColor: nativeTheme.shouldUseDarkColors
              ? "#e8efe9"
              : "#1a2a20",
            height: TITLEBAR_HEIGHT,
          },
        }),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  mainWindow = win;
  win.once("ready-to-show", () => {
    if (restored.maximized) win.maximize();
    win.show();
  });
  win.on("close", () => saveWindowState(win));
  win.on("closed", () => {
    mainWindow = null;
  });

  // The window stays on the web app's own address; everything else goes to the
  // default browser. A new window is never opened.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isInternalUrl(url, webUrl)) {
      void win.loadURL(url);
    } else {
      openInBrowser(url);
    }
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (!isInternalUrl(url, webUrl)) {
      event.preventDefault();
      openInBrowser(url);
    }
  });

  void win.loadURL(webUrl);
}

function focusWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

// scribe:// links arrive here. The sign-in handoff takes the ones it is
// waiting for; any other link only brings the window forward.
function handleScribeLink(link: string): void {
  if (process.env.SCRIBE_DEBUG_LINKS)
    console.log("scribe link received:", link.slice(0, 40));
  signIn.accept(link);
  focusWindow();
}

// Google refuses to sign anyone in inside an app window, so the page asks for
// the person's own browser. The only message the page can send is this one.
function registerIpc(): void {
  // The page tells the window which colours its title bar buttons sit on.
  ipcMain.on("scribe:title-bar-colors", (event, colors: unknown) => {
    if (!isInternalUrl(event.senderFrame?.url ?? "", webUrl)) return;
    const parsed = parseTitleBarColors(colors);
    if (!parsed || !mainWindow || process.platform === "darwin") return;
    mainWindow.setTitleBarOverlay({ ...parsed, height: TITLEBAR_HEIGHT });
    mainWindow.setBackgroundColor(parsed.color);
  });

  ipcMain.handle("scribe:open-sign-in", (event) => {
    // Only the web app's own pages may start a sign-in.
    if (!isInternalUrl(event.senderFrame?.url ?? "", webUrl)) {
      throw new Error("Not allowed.");
    }
    return signIn.begin((state) => {
      void shell.openExternal(
        `${webUrl}/desktop-sign-in?state=${encodeURIComponent(state)}`,
      );
    });
  });
}

// electron-updater checks for a new shell, downloads it quietly and installs it
// when the app quits. A failed check is only logged: the app works without it.
function startUpdates(): void {
  if (
    !shouldCheckForUpdates({
      isPackaged: app.isPackaged,
      platform: process.platform,
      disabled: process.env.SCRIBE_DISABLE_UPDATES,
      appImage: process.env.APPIMAGE,
    })
  ) {
    return;
  }
  // Loaded here so development runs and tests never touch it.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { autoUpdater } =
    require("electron-updater") as typeof import("electron-updater");
  autoUpdater.autoInstallOnAppQuit = true;
  const check = () =>
    void autoUpdater.checkForUpdates().catch((err: unknown) => {
      console.warn("Update check failed:", err);
    });
  check();
  setInterval(check, UPDATE_CHECK_INTERVAL_MS).unref();
}

// Linux: tell the desktop that this app opens scribe:// links, unless the .deb
// already did. Without it Google sign-in finishes in the browser and goes nowhere.
function registerLinuxLinkHandler(): void {
  if (process.platform !== "linux") return;
  const appImage = process.env.APPIMAGE;
  if (!appImage && isSystemInstall(process.execPath)) return; // the .deb's own entry handles links
  try {
    const dir = path.join(
      process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"),
      "applications",
    );
    fs.mkdirSync(dir, { recursive: true });
    // Desktop shells cannot read inside the app archive, so the icon is copied
    // out to the user's icon folder, where the entry names it as "scribe".
    const iconDir = path.join(
      path.dirname(dir),
      "icons",
      "hicolor",
      "512x512",
      "apps",
    );
    fs.mkdirSync(iconDir, { recursive: true });
    const iconFile = path.join(iconDir, "scribe.png");
    fs.copyFileSync(
      path.join(__dirname, "..", "resources", "icon.png"),
      iconFile,
    );
    fs.rmSync(path.join(dir, OLD_DESKTOP_FILE_NAME), { force: true });
    const file = path.join(dir, DESKTOP_FILE_NAME);
    const entry = desktopEntry(
      launchCommand({
        appImage,
        execPath: process.execPath,
        appPath:
          process.defaultApp && process.argv[1]
            ? path.resolve(process.argv[1])
            : undefined,
        argv: process.argv,
      }),
      iconFile, // a file path, so no icon-theme lookup or cache is involved
    );
    let current = "";
    try {
      current = fs.readFileSync(file, "utf8");
    } catch {
      // first run
    }
    if (current !== entry) fs.writeFileSync(file, entry);
    execFile(
      "xdg-mime",
      ["default", DESKTOP_FILE_NAME, `x-scheme-handler/${PROTOCOL}`],
      () => {},
    );
    execFile("update-desktop-database", [dir], () => {});
  } catch (err) {
    console.warn("Could not register scribe:// links:", err);
  }
}

// One copy at a time. A second launch, or a scribe:// link on Windows and
// Linux, lands in the copy that is already open.
// Wayland and X11 identify the window by this name; it must match scribe.desktop.
if (process.platform === "linux") app.setDesktopName("scribe.desktop");

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const link = findScribeLink(argv);
    if (link) handleScribeLink(link);
    else focusWindow();
  });

  // macOS delivers scribe:// links through this event instead.
  app.on("open-url", (event, url) => {
    event.preventDefault();
    handleScribeLink(url);
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("activate", () => {
    if (!mainWindow) createWindow();
  });

  // Name shown in the dock and window switcher (otherwise the package name,
  // "desktop", when run from source).
  app.setName("Scribe");
  void app.whenReady().then(() => {
    // In development the app is started as `electron .`, which needs the script
    // path to register the scheme.
    if (process.defaultApp && process.argv[1]) {
      app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [
        path.resolve(process.argv[1]),
      ]);
    } else {
      app.setAsDefaultProtocolClient(PROTOCOL);
    }
    registerLinuxLinkHandler();
    registerIpc();
    Menu.setApplicationMenu(buildMenu(() => mainWindow, webUrl));
    createWindow();
    startUpdates();
    const link = findScribeLink(process.argv);
    if (link) handleScribeLink(link);
  });
}
