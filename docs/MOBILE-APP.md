# Mobile apps (iPhone and Android)

A plan, not yet built. It says what the phone apps are, how they would be
built, what has to change in the web app and the API, what the app stores
require, and the order of the work. Each step is an item in `docs/ISSUES.md`
(I-55, I-56 and I-61 to I-67).

---

## What

Scribe in the App Store and on Google Play. It has the same pages, the same
account and the same features as the website, plus what people expect from a
phone app: notifications that arrive when the app is closed, Scribe links that
open in the app, and the phone's own share sheet.

## The choice: Capacitor, with the web build inside the app

[Capacitor](https://capacitorjs.com) wraps a web app in a native iPhone and
Android app and gives it plugins for native features. The web app
(`apps/web`, about 42,000 lines across 48 pages) carries over as it is. Only
the places listed under [What has to change](#what-has-to-change) are new.

**Rejected:**

- **Rebuilding in React Native, or in Swift and Kotlin.** Every page would be
  written again: three to six months or more for one developer, then two
  codebases to keep in step with every feature.
- **An app that only loads the live website**, as the desktop app does. Apple
  rejects apps that are a website in a frame (App Store guideline 4.2), and
  the app could not open without a connection.

So the phone apps **ship a copy of the web build**, unlike the desktop app.
They open offline from the very first launch. The cost is that a web change
reaches phones only with an app update.

**That makes old app versions a lasting concern.** People do not all update,
so the API has to keep answering versions that are months old. Two rules
follow from that:

- API changes stay backward compatible: add fields, never rename or remove
  one an app version still reads.
- The app sends its version in a header (`X-Scribe-App-Version`). When a change
  cannot be made compatible, the API can answer an old version with "please
  update" instead of breaking it.

## Where the app's pages live and what they talk to

- Inside the app the pages are served from `capacitor://localhost` on iPhone
  and `https://localhost` on Android. The API sees those as the origin, so
  both go into `CORS_ORIGIN` on Render (`apps/api/src/app.ts:68-80`).
- The app's build sets `VITE_API_URL` to the production API
  (`apps/web/src/lib/api-client.ts:72`).
- Uploaded images and media load as they do now. Production upload URLs are
  absolute S3 URLs (`S3_PUBLIC_BASE_URL` in `apps/api/src/lib/storage.ts`).
  Check that no old root-relative `/uploads/…` URL is left in the database,
  because inside the app it would point at the phone itself.
- **No service worker in the app.** `apps/web/src/main.tsx:15` registers one in
  every production build. The app should skip it: the files already ship
  inside the app, and on Android a worker could serve old files after an
  update. Offline reading does not depend on it, because saved stories are in
  IndexedDB (`apps/web/src/lib/offline-db.ts`).
- The web code tells it is inside the app with `Capacitor.isNativePlatform()`,
  wrapped once in a small `apps/web/src/lib/platform.ts`. Code that only the app
  uses is loaded with a dynamic `import()`, so the website does not get bigger.

## What has to change

### 1. Staying signed in — required

Today the access token is kept in memory and the refresh token is an
`httpOnly` cookie set by the API's host with `SameSite=None`
(`apps/api/src/lib/sessions.ts:48-50`), sent with `credentials: 'include'`
(`apps/web/src/lib/api-client.ts:229`).

Inside the app, the page's origin is `localhost`, so the API's cookie is a
**third-party cookie**. The iPhone's WebView blocks those, and Android's
WebView blocks them by default. The refresh would arrive without the cookie,
so **the reader would be signed out every time the app is reopened**, and
after every 15 minutes, when the access token runs out.

**The fix: the app carries the refresh token itself.**

- **API.** For requests from the app, sign-up, sign-in, Google, Apple and
  `POST /api/auth/refresh` also return `refreshToken` in the JSON body, and
  refresh and sign-out accept it in the body. Rotation, replay detection
  (`revokeFamily`) and the 30-day limit stay exactly as they are; only the way
  the token travels changes.
- **App.** The token is stored in the iPhone's Keychain or Android's Keystore
  through a secure-storage plugin. It is never put in `localStorage`, for the
  same reason the access token is not (`apps/web/src/lib/access-token.ts:4`).
- **Keep the website as safe as it is.** A script injected into the website
  must not be able to ask for the token in a body. So the API returns a token
  in the body only when the request's `Origin` is one of the app's origins,
  which page scripts cannot fake. It also follows one rule: a token that
  arrived as a cookie leaves as a cookie, and one that arrived in the body
  leaves in the body.

**Rejected: Capacitor's native HTTP mode (`CapacitorHttp`).** It sends requests
through the phone's own networking, which handles cookies, but it does not
stream responses, and Scribble's answers are streamed.

### 2. Google sign-in and Sign in with Apple — required

- **Google.** Google's web sign-in script (`apps/web/src/lib/google-identity.ts`)
  is refused inside an app's WebView. A native Google sign-in plugin returns
  the same kind of ID token, which goes to the existing
  `POST /api/auth/google` (`apps/api/src/routes/auth.ts:381`). The API
  checks the token against a single client ID
  (`apps/api/src/lib/google.ts:55`). It has to accept the iPhone and Android
  client IDs as well, since Google Cloud issues one per platform.
- **Apple.** App Store guideline 4.8: an app that offers Google sign-in must
  also offer an equivalent option that limits data collection. Sign in with
  Apple is the usual one. It needs:
  - a new `POST /api/auth/apple` that checks Apple's identity token, and an
    `appleId` on the user, beside the existing `googleId`;
  - revoking the Apple sign-in when an account is deleted, which Apple
    requires (`DELETE /api/account/me`, `apps/api/src/routes/account.ts:136`);
  - registering Scribe's sending domain with Apple's email relay, because a
    person can hide their address behind it. Mail goes through Brevo with no
    domain of our own yet, so this needs one first.
- **Sign in with Apple on the website too.** Someone who joins on an iPhone
  with Apple has no password and no Google account. Without the Apple button
  on the website, they could not sign in there.

### 3. What the stores require of an app where people post — required

Both stores require apps with content written by users to filter
objectionable content, let people report it, **let people block abusive
users**, and act on reports. Apple also requires that accounts can be deleted
inside the app.

Scribe already has most of this: AI moderation of new comments, reporting with
a moderation queue, hiding content, suspensions, account deletion, and the
`/terms` and `/privacy` pages. Two pieces are missing:

- **Blocking a user (I-55).** Block from someone's profile
  and from the "…" menu on anything they wrote. After that, the blocker no
  longer sees their comments, posts and replies, and the blocked person cannot
  follow the blocker or comment on the blocker's stories. Notification fan-out
  skips them. Settings lists blocked people, so they can be unblocked. This
  needs a `Block` table and a filter in the read queries. It is useful on the
  website as much as in the app.
- **Reporting an AI answer (I-56).** Google Play's policy on generative AI
  requires a way to report offensive output. Scribble, Ask This Book, Explain
  this passage, recaps and the writing assistant have no report button. Each
  answer gets one, feeding the existing moderation queue as a new kind of
  target. The report has to keep the question and the answer, because neither
  is stored anywhere else.

Also check that sign-up links the terms and that the terms say objectionable
content is not tolerated. Apple asks for both.

### 4. Browser features that behave differently inside the app

| Feature                                                          | In a phone browser today | In the app                                                                              | What to do                                                                                                              |
| ---------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Listen mode (`speechSynthesis`, `apps/web/src/lib/narration.ts`) | Works                    | Works on iPhone. Android's WebView is not expected to provide it                        | A native text-to-speech plugin behind `narration.ts` on Android. It can also give lock-screen controls later (I-22)     |
| Sharing (`navigator.share`)                                      | Works                    | Missing in Android's WebView                                                            | The Capacitor Share plugin                                                                                              |
| Saving a quote card (`QuoteCardDialog.tsx`)                      | A download               | WebViews do not download files                                                          | Write the image to a file and open the share sheet, which has "Save image"                                              |
| Links to other sites                                             | A new tab                | Would replace Scribe in the app                                                         | Open them in the in-app browser (Capacitor Browser plugin)                                                              |
| Choosing a photo or file (avatar, cover, chapter media)          | File picker              | Works, but the iPhone app crashes without the camera and photo-library permission texts | Add the texts to the iPhone project                                                                                     |
| Android's back button                                            | Browser back             | Closes the app                                                                          | Go back in the app's history instead                                                                                    |
| Notch, status bar, keyboard                                      | Handled by the browser   | The page reaches the screen edges                                                       | Some screens already use `env(safe-area-inset-*)` (`ui.css`, `tour.css`); check the rest, and set the status bar colour |

Confirm each row on a real device in step 1 before building anything for it.
The Android speech row in particular is worth seeing for yourself.

### 5. Push notifications — expected, not required

Today a notification is a row behind the bell (`apps/api/src/services/notifications.ts`),
with mutes per type and an `href` saying where it leads. Push adds:

- **App.** The Capacitor push plugin. It asks for permission at a sensible
  moment, such as after the first follow or shelved story rather than at
  first launch, and registers the device with the API. Tapping a notification
  opens its `href`.
- **API.** A `DeviceToken` table (user, platform, token, last seen) and
  `POST` / `DELETE /api/devices`. When the fan-out writes a notification, a
  job on the existing queue (`apps/api/src/lib/jobs.ts`) sends it to the user's
  devices through Firebase Cloud Messaging, which covers Android and, with an
  Apple key, iPhone. The same mutes apply. Tokens Firebase reports as dead are
  deleted. Signing out removes that device's token.

Push is also the clearest answer if Apple's review asks what the app does
that the website does not (guideline 4.2).

### 6. Scribe links open the app — expected

With Universal Links on iPhone and App Links on Android, a Scribe link tapped
in Messages, WhatsApp or an email opens the app on that page. That covers
story links, beta-reader invites and the link on a quote card. The web app has
to serve two files: `/.well-known/apple-app-site-association` and
`/.well-known/assetlinks.json`, from `apps/web/public/.well-known/`, with a
content-type header for Apple's file in `render.yaml`. Both are tied to the
domain (I-54).

## The mobile project

A new workspace package:

```text
apps/mobile/
├── capacitor.config.ts  # app ID, name, webDir: ../web/dist
├── ios/                 # the Xcode project (generated once, then checked in)
├── android/             # the Android Studio project (generated once, then checked in)
├── resources/           # source images for icons and splash screens
└── package.json         # build the web app for the phone, sync, open in Xcode / Android Studio
```

- Capacitor plugins are listed in both `apps/mobile` and `apps/web`, at the
  same version: the web code imports their JavaScript, and Capacitor's sync
  reads `apps/mobile` to install their native half. Check that this works with
  pnpm in step 1.
- **Building the iPhone app needs a Mac with Xcode**, or a cloud build service
  that supports Capacitor. The Android app builds with Android Studio on any
  system, Linux included.

## Store submission

**Apple**

- The Apple Developer Program, $99 a year. The same membership signs the Mac
  desktop app.
- An App Store listing: name, description, screenshots, the privacy policy
  (`/privacy`) and support URLs, the age-rating questionnaire, and the privacy
  labels (account details, email, content people write, usage data, and the
  device token once push exists).
- A demo account with some content in it, for Apple's reviewers.
- TestFlight first, for testing on real phones before release.
- Review usually takes a day or two. A first submission of an app built on web
  pages, with content written by users, often comes back with questions, so
  allow a week or two.

**Google**

- A Play Console account, $25 once.
- A new personal account has to run a **closed test with at least 12 testers
  for 14 days** before it can publish. Check the current rule when
  registering.
- The data safety form, the content-rating questionnaire, the privacy policy
  URL, and targeting the Android version Google currently requires.

## Order of work and effort

For one developer:

| Step | What                                                                                                                                                                                                    | Effort       | Issue      |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ---------- |
| 0    | Settle the domain and the app ID                                                                                                                                                                        | Decision     | I-54       |
| 1    | `apps/mobile`: Capacitor project, builds against the production API, CORS origins, no service worker, icons and splash; runs on a simulator and a real phone; the table in section 4 checked on devices | 2–3 days     | I-61       |
| 2    | Staying signed in: the refresh token in the body for the app, and secure storage                                                                                                                        | 2–4 days     | I-62       |
| 3    | Native Google sign-in and Sign in with Apple, on the website too                                                                                                                                        | 3–5 days     | I-63       |
| 4    | Blocking users, and reporting AI answers                                                                                                                                                                | 4–7 days     | I-55, I-56 |
| 5    | The browser features in section 4                                                                                                                                                                       | 3–5 days     | I-64       |
| 6    | Push notifications                                                                                                                                                                                      | About 5 days | I-65       |
| 7    | Scribe links open the app                                                                                                                                                                               | 1–2 days     | I-66       |
| 8    | Store listings, TestFlight and Google's closed test, submission                                                                                                                                         | 3–5 days     | I-67       |

**About 4 to 6 weeks for what the stores require** (steps 0 to 5, and 8), and
**about 5 to 8 weeks with push and links**. On top of that is calendar time:
Apple's account verification, Google's 14-day closed test, and review.

Steps 2 and 3 come first. Every other step has to be tested signed in, and
both may need a decision or an account from outside the code (Apple, Google
Cloud).

## How we would know it works

On a real iPhone and a real Android phone, installed from TestFlight and from
Google's closed test:

- Sign in with email, close the app completely, reopen the next day: still
  signed in. The same with Google and with Apple.
- Sign out, then make sure the old refresh token is refused by the API.
- Save a story, turn on airplane mode, reopen the app: it opens and the story
  reads.
- Listen mode speaks on both phones.
- Share a story, save a quote card to the photo library, change the avatar
  from the camera and from the library.
- Block someone: their comments disappear and they can no longer comment on
  your stories. Unblock them in Settings.
- Report a Scribble answer: it appears in the moderation queue with the
  question and the answer.
- With push: a new chapter from a followed author arrives while the app is
  closed, and tapping it opens the chapter. A muted type does not arrive.
- A story link tapped in Messages opens the app on that story.
- Android's back button goes back through pages, not out of the app.

## Open questions

- **The domain (I-54).** Universal Links, App Links, the Google client IDs
  and the store listings all name the domain. Moving later breaks links in
  every installed app. Settle it before step 7 at the latest.
- **The app ID**, for example `com.<name>.scribe`. It can never change once
  the app is published.
- **iPhone only, or iPad too?** iPad support means iPad screenshots and
  checking the layouts at iPad sizes.
- **A Mac for iPhone builds:** one you own, or a cloud build service.
- **Hosting.** The free API sleeps after 15 idle minutes and takes a while to
  wake up. In a browser that is a slow first page; in an app it looks broken,
  and reviewers may see it. A paid instance before submission is worth
  considering.
