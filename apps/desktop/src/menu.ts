import {
  Menu,
  shell,
  type BrowserWindow,
  type MenuItemConstructorOptions,
} from "electron";
import { externalUrlToOpen } from "./links";

// The application menu. On a Mac it is the bar at the top of the screen; on
// Windows and Linux it stays hidden until Alt is pressed, so the window looks
// like an app and not a document. It also carries the keyboard shortcuts
// (copy, paste, zoom, back, reload) that people expect to keep working.
export function buildMenu(
  getWindow: () => BrowserWindow | null,
  webUrl: string,
): Menu {
  const isMac = process.platform === "darwin";
  const nav = () => getWindow()?.webContents.navigationHistory;

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? ([
          {
            label: "Scribe",
            submenu: [
              { role: "about" },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ] as MenuItemConstructorOptions[])
      : []),
    {
      label: "File",
      submenu: [
        {
          label: "Home",
          accelerator: "CmdOrCtrl+Shift+H",
          click: () => void getWindow()?.loadURL(`${webUrl}/home`),
        },
        { type: "separator" },
        isMac ? { role: "close" } : { role: "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Go",
      submenu: [
        {
          label: "Back",
          accelerator: isMac ? "Cmd+[" : "Alt+Left",
          click: () => {
            if (nav()?.canGoBack()) nav()?.goBack();
          },
        },
        {
          label: "Forward",
          accelerator: isMac ? "Cmd+]" : "Alt+Right",
          click: () => {
            if (nav()?.canGoForward()) nav()?.goForward();
          },
        },
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        {
          label: "Scribe on the web",
          click: () => {
            const safe = externalUrlToOpen(webUrl);
            if (safe) void shell.openExternal(safe);
          },
        },
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}
