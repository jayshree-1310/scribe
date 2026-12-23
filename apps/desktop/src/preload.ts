import { contextBridge, ipcRenderer } from "electron";

// The page is a website and gets nothing but this.
contextBridge.exposeInMainWorld("scribeDesktop", {
  platform: process.platform,
  /** Signs in through the default browser; resolves with { code, state }. */
  openSignIn: (): Promise<{ code: string; state: string }> =>
    ipcRenderer.invoke("scribe:open-sign-in"),
  /** Tells the window what colours its title bar buttons sit on. */
  setTitleBarColors: (colors: { color: string; symbolColor: string }): void =>
    ipcRenderer.send("scribe:title-bar-colors", colors),
});
