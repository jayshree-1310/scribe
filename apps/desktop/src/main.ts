import { app, BrowserWindow, ipcMain, shell } from "electron";
import path from "node:path";
import {
  PROTOCOL,
  externalUrlToOpen,
  findScribeLink,
  isInternalUrl,
  resolveWebUrl,
} from "./links";
import { SignInCoordinator } from "./signin";
import { UPDATE_CHECK_INTERVAL_MS, shouldCheckForUpdates } from "./updates";

const webUrl = resolveWebUrl(process.env.SCRIBE_WEB_URL);

let mainWindow: BrowserWindow | null = null;
const signIn = new SignInCoordinator();

function openInBrowser(target: string): void {
  const safe = externalUrlToOpen(target);
  if (safe) void shell.openExternal(safe);
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 420,
    minHeight: 600,
    title: "Scribe",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  mainWindow = win;
  win.once("ready-to-show", () => win.show());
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
  signIn.accept(link);
  focusWindow();
}

// Google refuses to sign anyone in inside an app window, so the page asks for
// the person's own browser. The only message the page can send is this one.
function registerIpc(): void {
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

// One copy at a time. A second launch, or a scribe:// link on Windows and
// Linux, lands in the copy that is already open.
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
    registerIpc();
    createWindow();
    startUpdates();
    const link = findScribeLink(process.argv);
    if (link) handleScribeLink(link);
  });
}
