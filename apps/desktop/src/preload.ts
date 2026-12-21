import { contextBridge, ipcRenderer } from "electron";

// The page is a website and gets nothing but this.
contextBridge.exposeInMainWorld("scribeDesktop", {
  platform: process.platform,
  /** Signs in through the default browser; resolves with { code, state }. */
  openSignIn: (): Promise<{ code: string; state: string }> =>
    ipcRenderer.invoke("scribe:open-sign-in"),
});
