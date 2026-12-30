# Desktop app (Mac and Windows)

A plan; steps 1 to 3 (I-57, the shell; I-58, sign-in; I-59, installers and the release build) are written, but signing has never run with real certificates; the Download page (I-60) is built; nothing has been tried on a real Mac or PC. It says what the desktop app is, how it would be built,
what has to change in the web app and the API, and the order of the work.
Each step is an item in `docs/ISSUES.md` (I-57 to I-60).

---

## What

A Scribe app that people download from a **Download** page and install on a
Mac or a Windows PC. It opens in its own window, sits in the Dock or the Start
menu, keeps the reader signed in, and updates itself.

It is the same Scribe as the website: the same pages, the same account and
the same saved stories. Nothing about reading, writing or the AI features is
rebuilt for it.

## Why not just the installable web app

Scribe can already be installed from Chrome or Edge, through the install button
in the address bar, and that gives a window and an icon. It is still worth
having a real download, because:

- most people do not know a website can be installed, but they do know what a
  "Download for Mac" button means;
- Safari users get no install button in the same place, and Firefox has none;
- a real app can register `scribe://` links, which is what lets Google sign-in
  work (see [Google sign-in](#1-google-sign-in-goes-through-the-browser)).

## The choice: Electron, loading the live web app

### Electron rather than Tauri

|                          | Electron                                         | Tauri                                                  |
| ------------------------ | ------------------------------------------------ | ------------------------------------------------------ |
| Browser engine           | Chromium, bundled: the engine of Chrome and Edge | The system's own: Chromium on Windows, Safari's on Mac |
| Installer size           | About 100 MB                                     | About 10 MB                                            |
| Language for the shell   | TypeScript, like the rest of the repo            | Rust                                                   |
| Staying signed in on Mac | Works as it does in Chrome today                 | Needs the sign-in change from the mobile plan first    |

**Electron**, because Scribe is already tested in Chrome, and Electron is
Chrome. Every browser feature Scribe relies on behaves the same: the service
worker that lets the app open offline, IndexedDB for saved stories,
`speechSynthesis` for Listen mode, `<canvas>` for quote cards, and the
cross-site refresh cookie.

That last one is the deciding point. The refresh token is a cookie set by the
API's host with `SameSite=None` (`apps/api/src/lib/sessions.ts:48-50`).
Safari's engine, which Tauri uses on a Mac, blocks it as a third-party cookie,
so a Tauri app on a Mac would sign the reader out every time it is reopened
until the native sign-in change in `docs/MOBILE-APP.md` is done. A smaller
download is Tauri's only advantage here, and it is not worth that.

### The live site rather than a bundled copy

The window loads the deployed web app's URL, the same address a browser
would open. It does not ship its own copy of the pages.

- **It never falls behind the API.** Every web release reaches the desktop
  app the next time it opens. A new installer is only needed when the
  desktop shell itself changes, which should be rare.
- **No change to CORS or to cookies.** To the API, the app is just Chrome
  visiting the website.
- **It still opens offline.** The service worker (`apps/web/sw/service-worker.js`)
  stores the whole build on the first visit, so after the first launch the
  app opens with no connection, and saved stories read from IndexedDB
  (`apps/web/src/lib/offline-db.ts`) as they do in a browser.

The cost is that the very first launch needs a connection. A bundled copy
would avoid that, but each web release would then need a desktop release, and
the app would have its own origin (`app://…`) that the API has to allow.

## What already works with no change

- Signing in with email and password, and staying signed in for the 30-day
  session.
- Reading, writing, the author studio, uploads, and Scribble's streamed
  answers.
- Offline reading, Listen mode (with the voices that come with macOS and
  Windows), and quote cards. Electron shows a save dialog for the card's
  download.
- The notification bell, while the app is open.

## What has to change

### 1. Google sign-in goes through the browser

Google refuses to sign anyone in inside an embedded browser, and an Electron
window counts as one: the person sees _"This browser or app may not be
secure"_. `apps/web/src/lib/google-identity.ts` loads Google's sign-in script
inside the page, so the Google button would fail in the desktop app.

The usual answer, used by Slack, Figma and VS Code, is to sign in in the
person's own browser and hand the session back to the app:

1. The person presses **Continue with Google** in the app. The app makes a
   random `state` value and opens
   `https://<web app>/desktop-sign-in?state=…` in their default browser.
2. They sign in there as on the website. If they are already signed in to
   Scribe in that browser, the page just asks _"Open Scribe as Ana?"_.
3. The page asks the API for a **handoff code**
   (`POST /api/auth/handoff`): random, single use, valid for 60 seconds,
   stored in Redis through the existing `apps/api/src/lib/one-time-token.ts`.
   Asking for one takes the browser's session cookie as well as its access
   token, and a code dies if every session is revoked before it is used.
4. The page opens `scribe://auth?code=…&state=…`. The operating system passes
   that link to the app.
5. The app checks that `state` is the one it made (so no other page or app can
   push a session into it), then redeems the code from its window
   (`POST /api/auth/handoff/redeem`). The API starts a new session exactly as
   a sign-in does and sets the refresh cookie in the app's own cookie jar.

The code never contains the token itself and is useless after one use or a
minute. Email sign-in stays inside the app; only the Google button changes.

The page tells it is inside the desktop app by a small object the app exposes,
`window.scribeDesktop`. When that is there, the Google button calls
`scribeDesktop.openSignIn()` instead of loading Google's script.

### 2. Links

- Links to other websites open in the default browser, never in a new app
  window. The app only lets its window stay on the web app's own address.
- The app registers `scribe://` with the operating system. The handoff needs
  it; later it can also open a story from a link.

### 3. A Download page

A `/download` page on the website, with **Download for Mac** and **Download for
Windows**, the visitor's system picked first. It is built from the existing
components and styles, not a new design. It is linked from the footer and from
Settings, and hidden inside the desktop app itself.

## The desktop project

A new workspace package, next to `api` and `web`:

```text
apps/desktop/
├── src/
│   ├── main.ts          # the window, navigation rules, scribe:// links, updates
│   └── preload.ts       # window.scribeDesktop: { platform, openSignIn }
├── resources/           # the icon, Mac entitlements
├── electron-builder.yml # installers, signing, where updates are published
└── package.json
```

- The window loads the production web URL. In development,
  `SCRIBE_WEB_URL=http://localhost:1302` points it at the Vite dev server.
- The page is a website and gets no access to the computer:
  `contextIsolation` and `sandbox` on, `nodeIntegration` off. The only things
  it can reach are the two in `preload.ts`.
- One copy runs at a time. Opening the app again, or a `scribe://` link,
  focuses the window that is already open.

## Installers, signing and updates

**Mac.** A `.dmg` that runs on both Apple silicon and Intel Macs. It has to be
signed with a Developer ID certificate and **notarized** by Apple; otherwise
macOS refuses to open it. That needs the Apple Developer Program ($99 a year),
the same membership the iPhone app needs.

**Windows.** An `.exe` installer. An unsigned one opens with a _"Windows
protected your PC"_ warning that most people will not click past. Signing
needs a code-signing certificate, either from Microsoft's cloud signing
service (a monthly fee) or from a certificate authority (a yearly fee). Both
check the publisher's identity, which can take several days, so start early.

**Updates.** `electron-updater` checks for a new version when the app starts
and installs it when the app quits. Because the pages load live, this is only
for changes to the shell.

**Builds.** A GitHub Actions workflow, started by pushing a `desktop-v*` tag,
builds on a Mac runner and a Windows runner. It signs both builds and
publishes them where the Download page and the updater look for them. The
certificates live in the repository's secrets.

**Not in the first version:** the Mac App Store and the Microsoft Store. A
direct download needs no review. The Mac App Store reviews website-based apps
as strictly as the iPhone store does. The Microsoft Store is worth another
look later, because it signs the app for you.

## Order of work and effort

For one developer:

| Step | What                                                                                             | Effort   | Issue |
| ---- | ------------------------------------------------------------------------------------------------ | -------- | ----- |
| 0    | Settle the domain the app will load                                                              | Decision | I-54  |
| 1    | `apps/desktop`: the window, navigation rules, external links, one copy at a time, `scribe://`    | 2–3 days | I-57  |
| 2    | Google sign-in through the browser: two API endpoints, the `/desktop-sign-in` page, the app side | 2–3 days | I-58  |
| 3    | Installers, signing, notarizing, updates, and the GitHub Actions build                           | 3–5 days | I-59  |
| 4    | The Download page, then the checklist below on a real Mac and a real Windows PC                  | 1–2 days | I-60  |

**About 1½ to 2½ weeks.** On top of that is calendar time: Apple's account
and the Windows certificate both involve identity checks that can take days.

## How we would know it works

On a Mac with Apple silicon and a Windows 11 PC, starting from the file
downloaded from the Download page:

- It installs and opens without any security warning.
- Sign in with email, quit, reopen the next day: still signed in.
- Sign in with Google through the browser. Also cancel halfway, and try an
  old `scribe://` link a second time: neither signs anyone in.
- Save a story, turn the network off, quit and reopen: the app opens and the
  story reads.
- Listen mode speaks, and a quote card saves to a file.
- A link to another website opens in the default browser.
- Installing version N, then publishing N+1: the app updates itself.
- Sign out removes the saved stories, as it does on the website.

## Open questions

- **The domain (I-54).** The app has the web app's address built in. Moving to
  a custom domain later means a new desktop release, and anyone who has not
  updated is left pointing at the old one. Settle it first.
- **Where installers are published.** GitHub Releases is simplest, but only
  if the repository is public. A private repository needs another place, for
  example the S3-compatible bucket that already holds uploads.
- **Linux.** Built since I-85: a `.deb` and an AppImage.
- **System notifications.** The desktop app could show a system notification
  when a new row arrives in the bell while it is open. That is a small
  addition once the app exists. Notifications while it is closed need web push,
  which Scribe does not have yet.
