import { contextBridge } from "electron";

// The page is a website and gets nothing but this. The Google sign-in call
// (openSignIn) is added with I-58.
contextBridge.exposeInMainWorld("scribeDesktop", {
  platform: process.platform,
});
