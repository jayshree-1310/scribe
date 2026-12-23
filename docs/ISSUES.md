# Scribe — Issues to fix

Everything known to be open, in one list, numbered so each can be fixed and
ticked off on its own. Work top to bottom: the sections are in priority order,
and so are the items inside each one.

**How to use it.** Take the lowest-numbered open item. When it is fixed, move
its line to [Done](#done) with the date and the commit. A new issue gets the
next free number and goes in the section it belongs to. Numbers are never
reused, so a commit message can say "Fixes I-6" and still mean the same thing
a year later.

This file replaced the old trackers on 2026-12-03: `BACKLOG.md`,
`AI-BACKLOG.md`, `AI-NEXT.md`, `NEW-FEATURES.md`, `REVIEW-FINDINGS.md` and
`E2E-FINDINGS.md`. Every task in them had landed; whatever they still held
open is below. Their full text, including why each piece was built the way it
was, is in git: `git show 2fef015:docs/BACKLOG.md` (same for the others).

**Production, checked 2026-12-03.** The web app is on commit `2fef015`, the
latest on `main` at the time. `/health` reports chat on Groq
(`openai/gpt-oss-120b`), embeddings on Cloudflare Workers AI
(`@cf/baai/bge-base-en-v1.5`, 768 dimensions), storage on Supabase S3, and
mail on the `log` transport (see I-2).

---

## 1. Bugs

### I-1 · Story bible extraction fails on production — High

- **What happens:** `POST /api/ai/bible/:storyId/refresh` answers **502**
  _"The model could not complete that request"_ every time. The background
  `bible.read` job dead-letters after three attempts with `upstream_error`.
  Every chapter stays `missing`, so the Story bible is empty for every story
  on production.
- **Locally it works:** the same three chapters, with the same provider, model
  and `AI_REASONING_EFFORT=low`, extracted 22, 13 and 12 facts. Other
  structured calls (summaries, idea generation) work on production.
- **Ruled out:** a per-request token limit is unlikely (extraction asks for at
  most 3,000 output tokens on a ~600-token chapter), and a rate limit would be
  a 429, not a 502.
- **Next step:** open the Render logs for `scribe-new` and find the
  `Request failed` line for a refresh (one ran on 2026-11-20 at 06:20:49
  UTC). It carries `upstream.status` and `upstream.code`.
  - `413` / `request_too_large`: send smaller sections per extraction call in
    `apps/api/src/services/ai/story-bible.ts`, or use a key with a higher limit.
  - `json_validate_failed`: the model's reply did not fit the fact schema.
    Loosen the schema the provider enforces, or validate and repair on our
    side (`services/ai/bible-facts.ts`).
- **Needs:** access to the Render dashboard.

---

## 2. Production setup (no code)

### I-2 · Emails are not delivered — High

`/health` reports `mail.transport: "log"`, so "Forgot password" and email
verification send nothing to real users. The code is done (Resend over HTTP,
no new dependency).

- **To do:** create a Resend account, verify a sending domain, and set
  `MAIL_TRANSPORT=resend`, `RESEND_API_KEY` and `MAIL_FROM` on the
  `scribe-new` service in Render.
- **Then test:** a password reset and an email verification by link, end to
  end. Neither has ever been tried on production.

### I-3 · Uploads depend on a free Supabase project that pauses — Medium

Development and production use the same Supabase project. Free projects pause
after a period of inactivity, and a paused project answers HTTP 540, so every
upload (avatars, covers, chapter media) fails until somebody unpauses it. This
happened once in development (November 2026). It works today.

- **Options:** keep the project active, move to a paid plan, or move storage
  to Cloudflare R2 as `render.yaml` suggests (no code change: any
  S3-compatible store works through the `S3_*` variables).
- Give production its own bucket either way, so testing in development cannot
  touch production files.

### I-4 · Production has no catalogue books and no challenges — Low

`GET /api/books` and `GET /api/challenges` both come back empty on production,
so the Discover book sections, the library's catalogue and the Challenges page
are empty for real users.

- **To do:** run `pnpm --filter api seed:books` against production, and either
  run `seed:challenges` or host a first challenge from the app as an admin.

### I-5 · One Render edge address is unreachable from the dev network — Low

`*.onrender.com` resolves to two addresses. From the network used for testing,
`216.24.57.16` never answers and `216.24.57.18` does, so browsers can wait out
a timeout (about 45 s) before the first page loads.

- **To do:** check from a different network (a phone hotspot). If it fails
  there too, raise it with Render support. Nothing to change in the code.

---

## 3. Decisions needed

A product choice, not a bug. It needs a yes or no; the code that follows from
either answer is small.

### I-6 · Should a reader's library be visible on their profile?

Other people can see someone's clubs and public reading lists, but not their
shelves. Showing shelves publicly changes what Scribe discloses about its
users, so it was left for you to decide.

- **If yes:** it is the same shape as `GET /api/users/:username/clubs`: a
  public endpoint and a profile tab.

### I-53 · Should readers be able to seal predictions before a scheduled chapter?

A proposed feature: caught-up readers write a sealed guess at the next
chapter, and the guesses open when it is released. The author marks the ones
that got it right. The full proposal, with its open questions, is section 1
of `docs/FEATURE-PROPOSALS.md`.

- **If yes:** phase 1 needs no AI and is about the size of beta readers.

### I-68 · Should Scribe show readers a Year in Reading recap?

A proposed feature: a private recap of each reader's year (chapters, genres,
streak, highlights, badges), with a summary image they can share, and extra
cards for authors. It uses only data Scribe already records. The proposal is
section 2 of `docs/FEATURE-PROPOSALS.md`.

- **If yes, it has a deadline:** it needs to be live by about 20 December to
  be worth doing this year. Otherwise hold it for December 2027.

### I-54 · Which domain and app ID will the desktop and mobile apps carry?

The desktop app has the web app's address built in, and the phone apps'
Scribe links, Google client IDs and store listings all name it. Today that
address is `scribe-web-7mpz.onrender.com`. Moving to a custom domain after the
apps ship means a new release of each, and links in apps nobody updated stop
working. The phone apps also need an app ID (for example
`com.<name>.scribe`), which can never change once published.

- **To decide:** keep the Render address or buy a domain, and pick the app ID,
  before the work in [section 7](#7-desktop-and-mobile-apps) starts.

---

## 4. Unfinished parts of shipped features

Each feature works as shipped; these are the pieces each one left out. All are
small features in their own right.

### Colour and seasonal themes

Decided on 2026-12-07 (I-69): yes, with the proposal's own answers to its open
questions. Everyone sees the same calendar, seasons are on by default with an
off switch, the choices are kept per browser, and a season's colours win over
the reader's colour theme while it runs. Section 3 of
`docs/FEATURE-PROPOSALS.md` is the design.

**Changed later on 2026-12-07 (I-76 to I-78).** Seasons stop coming on by
themselves. A seasonal theme is offered in Settings only around its dates,
the reader decides whether to use it, and a notice says when one is ready.
The one theme that still comes on by itself is the reader's own birthday.
I-76 and I-78 were done on 2026-12-09, and the notice (I-77) and the other
festivals (I-72) on 2026-12-10 (see [Done](#done)).

- **I-82** · **Eid al-Adha.** The Eid theme follows Eid al-Fitr only. Eid
  al-Adha (about ten weeks later) would be a second run of the same season,
  but a season's runs are named by year (`runKey`: `eid:1448`, the Hijri
  year), and both Eids fall in the same Hijri year. Either a second season
  (`eidadha`) sharing `Eid.tsx` and the palette, or run names that can tell
  two runs in one year apart.
- **I-73** · No seasonal shelf on Discover ("Cosy winter reads" and so on),
  and so no shelf link in the season's popover.
- **I-74** · No admin switch to turn a season on or off without a deploy
  (built the way `ai/switches.ts` is).

### Public reading lists

### Offline reading

### Listen mode

- **I-23** · Only the device's own voices. Hosted text-to-speech is the
  upgrade; `content.Multimedia` already has an `AUDIO` type for it.

### Turning pages like a book

Asked for on 2026-12-07: a book-flip effect when turning pages, both between
chapters and inside a chapter. Today a chapter is one long scrolling page, so
moving between chapters is the only page turn there is. All of it can be done
in the web app; nothing on the server changes. Build in order: I-80 uses
I-79's flip, and I-81 is optional.

- **I-79** · **Changing chapter turns the page.** _About 1 day._
  - _Now:_ Next chapter, Previous, the chapter picker, ← and →, and listen
    mode moving on at the end of a chapter all replace the page in one frame
    and jump to the top.
  - _Should be:_ the old page swings over around the spine and the new
    chapter is underneath, with a soft shadow on the turning page. It turns
    forward to a later chapter and back to an earlier one. With reduced
    motion it is a plain cross-fade, as a theme change is. The same flip is
    used in both scroll mode and I-80's paged mode.
  - _How:_ the View Transitions API, which `transitionTheme` in
    `lib/motion.ts` already uses for theme changes. Animate
    `::view-transition-old` with `rotateY` around the spine, above
    `::view-transition-new`. Chrome and Edge 111+, Safari 18+ and Firefox
    144+ support it, and so do the planned Electron app and both Capacitor
    WebViews. Where it is missing, the page changes as it does today.
  - _Watch out:_ the new chapter is fetched after the navigation
    (`useAsync` resets to `loading`), so the flip would show a skeleton
    underneath. The browser also freezes the page while a transition waits,
    and a cold API takes about 43 seconds to wake. So prefetch
    `nextNumber` and `previousNumber` while the reader reads, and flip only
    when the next chapter is already in hand. Without one (the picker, a
    citation, a highlight in another chapter), change the page as today.
  - _Where:_ `goToChapter` and the listen-mode effect in
    `pages/ReaderPage.tsx`, keyframes in `pages/reader.css`.
- **I-80** · **Paged reading mode.** _About 4–6 days._
  - _Should be:_ Reading settings, in the reader and in Settings → Reading,
    gain **Scroll | Pages**, with Scroll the default. In Pages the chapter is
    laid out as book pages: one page on a phone, and a two-page spread with
    a spine on a wide screen, with "12 of 30" at the foot. A page turns over
    when the reader clicks or taps the outer third of it, swipes, or presses
    ←, →, Page Up, Page Down or Space. Past the last page comes the next
    chapter, with I-79's flip, and going back from the first page opens the
    previous chapter on its last page. The chapter title opens the first
    page, after the recap card and the beta note. The likes, the chapter
    pager and Report go on the last page. Chapter comments open in the side
    panel (`components/reader/ReaderPanel.tsx`), since in Pages there is no
    "below the text".
  - _How:_ CSS multi-column layout on the prose. Each column is one page
    wide and as tall as the space between the top bar and the page number,
    and the columns are slid sideways by the page index. A
    `ResizeObserver` re-measures the page count when the font size, the
    width, the side panel or a loading image changes it. The flip is a View
    Transition again. On a spread the right page folds to the spine and the
    new left page unfolds from it; on a single page, the page lifts away
    around its left edge. Highlights need no change: they are painted with
    the CSS Custom Highlight API (`CSS.highlights`), which follows the text
    into columns.
  - _What has to change with it._ Each of these assumes the window scrolls:
    - **Reading progress** (`hooks/useReadingProgress.ts`) restores and saves
      from `window.scrollY` and `document.body.scrollHeight`. In Pages it
      saves the same character offset, that of the first character on the
      page, so the place survives a change of mode or font size. After a
      re-measure, the page holding that character stays on screen.
    - **The progress bar** (the scroll listener in `ReaderPage.tsx`) counts
      pages instead.
    - **Margin markers.** Highlight notes and paragraph comments are placed
      by `top` alone. In columns they need a horizontal position too, and
      only the current page's markers are drawn. A paragraph split across
      two pages has its marker where it starts.
    - **Everything that scrolls to a place** must turn to its page instead:
      an Ask This Book citation (`scrollIntoView`), a highlight opened from
      the list (`openNote`), a linked paragraph comment, and listen mode
      following the paragraph being read (`followNarration`, the `away`
      check, and `readingViewport` with `firstVisibleBlock` for "start from
      what's on screen"). One `reveal(element)` helper that works in both
      modes keeps these in one place.
    - **← and → move between chapters today.** In Pages they turn pages, so
      update the tip under the pager and the "Chapter Navigation" tour step
      (`components/tour/tour-config.ts`).
    - **Selection comes first.** Don't turn the page while text is selected,
      or when the tap lands on a link, a highlight, a marker or a button. A
      long press to select text is not a swipe.
    - **Media:** pictures and video fit a page (`max-height` set to the page
      height, `break-inside: avoid`).
    - **Focus mode:** the pages don't reflow when the top bar slides away.
    - **Accessibility:** when keyboard focus moves to a link on another page,
      that page turns into view. A polite live region announces
      "Page 12 of 30". The document order is unchanged, so screen readers
      still read the chapter straight through.
  - _Stored:_ a new `layout: 'scroll' | 'pages'` in `ReaderPreferences`
    (`lib/reader-prefs.ts`). It needs no version bump: the provider merges
    stored values over the defaults, so an existing browser gets `scroll`.
  - _Tests:_ unit tests for the page-from-offset and offset-from-page maths,
    and a headless Chrome check of turning pages, the restore and the
    markers.
- **I-81** · **The page follows your finger.** _Optional, about 2 days,
  after I-80._
  - _Should be:_ on a touch screen, dragging a page lifts it and bends it
    under the finger. Let go past halfway and the turn completes; let go
    short of that and the page falls back.
  - _How:_ there are two ways. One is to scrub I-80's View Transition with
    the finger: its animations can be paused and moved, but the page has
    already changed underneath, so letting go short has to turn it back.
    The other is a hand-made leaf: a copy of the page that follows the
    pointer with `rotateY` and a moving shadow. A drag must start inside the
    page, because a swipe from the screen edge is the browser's own Back on
    iPhone.

---

## 5. Check in a browser

Nothing here is known to be broken. Each is a state the tests cannot reach,
so the honest status is "not seen" rather than "done". Most are phone-width
layouts. Fix anything found as a new issue.

- **I-24** · **Navigation.** The app shell now stays on screen between pages
  instead of being rebuilt. Check that moving around feels instant and that
  each new page starts at the top.
- **I-25** · **Moderation, end to end.** Grant yourself admin
  (`pnpm --filter api admin:grant`), report something from a second account,
  then work the queue: hide it, suspend the author, reinstate them. Also the
  report dialog at phone width (seven reasons and a text box above the fold),
  and the "…" menu inside a narrow reply column and on the last post of a
  long channel feed (it should open upwards).
- **I-26** · **Hosting a challenge in a real timezone.** Enter a start and end
  time, save, reopen the edit dialog, and check the times read back the same.
  A timezone east of UTC is the one that would show a sign error.
- **I-27** · **Notifications.** The page and the bell dropdown at phone width,
  the `9+` badge, and a notification from somebody who has since deleted their
  account (the text should stay, the avatar should go).
- **I-28** · **Reading position with late-loading media.** In a chapter with a
  video that reports its size late, check the reader lands on the right
  paragraph and is not moved once they start scrolling. Position inside a
  media-heavy chapter is an approximation anyway (see I-40).
- **I-29** · **The reading streak across a real midnight (UTC).** Tested
  against a fake clock, never against the database's own clock rolling over.
- **I-30** · **Follow button offline.** The undo when the request fails has
  only run on the happy path. Try it with the network throttled or off.
- **I-31** · **Home and reading at phone width.** The "Pick up where you left
  off" rail, the reader level meter in the page header, the recommendation
  reason line under a card, and flicking quickly between chapters (position
  saved and restored each time).
- **I-32** · **Sign-in and onboarding.** The sign-in page with its covers
  hidden on a narrow screen, the onboarding author step on a database with no
  published stories, and settings genre chips on a throttled connection.
- **I-33** · **Analytics at phone width.** The line chart over a real 90-day
  series, the story picker with many stories, and the chapter breakdown for a
  thirty-chapter story.
- **I-34** · **Profiles, badges, clubs and challenges at phone width.** The
  follower grid with a long display name, the badges meters, someone else's
  badges tab with nothing earned, the club and challenge heroes, a leaderboard
  row with a long title and a long name, a thread with replies open, and
  "Load older posts" across more than two pages.
- **I-35** · **Things no test could provoke.** Google sign-in with a real
  account on production, and the challenge enter → submit sequence (one
  button, two requests, the dialog opens on the second).

---

## 6. Scale and tech debt

Right at today's row counts, wrong later. None is urgent; each names the fix
so it is not a surprise when it is needed.

- **I-36** · **Nothing prunes old rows.** Analytics events, notifications and
  resolved reports only grow (AI usage records are already pruned daily).
  Read notifications past some age are the obvious first thing to drop.
- **I-37** · **Every page re-fetches on every visit.** Going back to a list you
  left ten seconds ago empties it and loads it again. The fix is a client cache
  with stale-while-revalidate in `useAsync`, not a change to any one page.
- **I-38** · **Recommendation clicks are not recorded,** so the ranking weights
  cannot be tuned against what readers actually pick. The ranking itself scans
  every listed story.
- **I-39** · **A story drops out of recommendations as soon as it is opened,**
  even if the reader gave up after a paragraph. Telling "opened" from
  "finished" means reading progress and choosing a threshold.
- **I-40** · **Position inside a chapter assumes text all the way down.** A
  character offset is turned into a scroll position by proportion, which
  drifts in chapters with a lot of media.
- **I-41** · **Club notifications are one row per member per thread.** A club
  of ten thousand makes that untenable; the fix is fan-out on read.
- **I-42** · **The club discussion rail makes one request per club** (capped at
  four). A cross-club feed endpoint replaces it if the rail stays.
- **I-43** · **Sorting clubs and channels by members or subscribers loads the
  whole set and sorts it in JavaScript.** Replace with SQL that joins and
  orders by the count.
- **I-44** · **Followers and the leaderboard use offset paging,** so a row can
  appear twice or be skipped while scrolling. Keyset cursors if either list
  gets long.
- **I-45** · **The web app's API types are copied by hand** from the services.
  A shared types package would end the drift; each file names its source of
  truth meanwhile.
- **I-46** · **Two reports of the same thing at the same instant can both be
  stored.** The comment in `services/moderation.ts` says no index can express
  "unique only while open", but a Postgres partial unique index on
  `(reporterId, targetType, targetId) WHERE status = 'OPEN'` can. Harmless
  today, because resolving one report resolves every open report on the same
  target.
- **I-70** · **The landing page's "chapters read this month" counts with a
  sequential scan** of `engagement.chapterRead`, because no index leads with
  `day`. It runs at most once per 30-second read-cache window per API
  instance. An index on `day`, or a longer cache for `GET /api/stats`, when
  the table is large.

---

## 7. Desktop and mobile apps

Planned on 2026-12-03, not started: a downloadable app for Mac and Windows
(`docs/DESKTOP-APP.md`) and iPhone and Android apps (`docs/MOBILE-APP.md`). Each
plan says how the work is done and in what order. Both depend on I-54.

### Needed by both app stores, and useful on the website

- **I-55** · **Users cannot block other users.** Both stores require it of apps
  where people post. Blocking hides the blocked person's comments, posts and
  replies from the blocker, and stops them following the blocker or commenting
  on the blocker's stories. _About 3–5 days._
- **I-56** · **AI answers cannot be reported.** Google Play requires it of apps
  that generate content with AI. Every answer from Scribble, Ask This Book,
  Explain, recaps and the writing assistant gets a report button that feeds
  the moderation queue. _About 1–2 days._

### Desktop app (Mac and Windows), `docs/DESKTOP-APP.md`

All built (I-57 to I-60); what is left is trying it on a real Mac and Windows PC, and the certificates, listed under I-59 in the Done table.

### Mobile apps (iPhone and Android), `docs/MOBILE-APP.md`

- **I-61** · **The Capacitor project** in `apps/mobile`, built against the
  production API, running on real phones. _About 2–3 days._
- **I-62** · **Staying signed in.** Phones block the refresh cookie as a
  third-party cookie, so the app carries the refresh token itself, in the
  phone's secure storage. _About 2–4 days._
- **I-63** · **Native Google sign-in, and Sign in with Apple** (which Apple
  requires when Google sign-in is offered), on the website too. _About 3–5 days._
- **I-64** · **Browser features that differ in the app**: Listen mode on Android,
  sharing, saving a quote card, links to other sites, photo permissions, and
  Android's back button. _About 3–5 days._
- **I-65** · **Push notifications** through Firebase, respecting the existing
  mutes. _About 5 days._
- **I-66** · **Scribe links open the app** (Universal Links and App Links).
  _About 1–2 days._
- **I-67** · **Store listings and submission**, after TestFlight and Google's
  14-day closed test. _About 3–5 days, plus review time._

---

## 8. Ideas

Not issues: experiments to try once there is a reason to. Each is a
comparison, so run it through the eval harness (`pnpm --filter api ai:eval`)
rather than judging by eye.

- **I-47** · A second chat provider behind the same seam, compared on quality,
  latency and cost.
- **I-48** · A smaller or local model for the bulk work (extraction,
  classification).
- **I-49** · Other embedding models and chunk sizes, measured on retrieval
  precision.
- **I-50** · A reranker between retrieval and generation.
- **I-51** · Semantic caching: reuse an answer to the same question asked in
  different words.
- **I-52** · AI cover concepts, stored through the existing uploads path.

---

## Done

| ID          | Issue                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Fixed                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| I-57        | The Electron shell, in `apps/desktop`: a window onto the live web app (`https://scribe-web-7mpz.onrender.com`, or `SCRIBE_WEB_URL` in development), with `contextIsolation` and `sandbox` on. The window stays on the web app's own origin; links to other sites open in the default browser and never in a new window, and only `http(s)` addresses are ever handed to the system. One copy runs at a time (a second launch focuses the first), and the `scribe://` scheme is registered and reaches the running copy, which I-58 now uses. `window.scribeDesktop` exposes `platform` (and, since I-58, `openSignIn`). Checked by launching it: it loaded the live site and registered the service worker. Not yet checked on a Mac or Windows PC. (`apps/desktop/src/main.ts`, `links.ts`, `preload.ts`; 8 tests; `pnpm --filter desktop dev`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 2026-12-18             |
| I-58        | Google sign-in for the desktop app goes through the default browser, since Google refuses sign-in inside an app window. The app opens `/desktop-sign-in?state=…`; once the person is signed in and clicks "Open Scribe", the page asks `POST /api/auth/handoff` for a one-time code (60 seconds, single use, tied to the app's `state`) and opens `scribe://auth?code=…&state=…`. The app checks the `state` and the web app in the window redeems the code at `POST /api/auth/handoff/redeem`, which starts the session in the app's own cookie jar. A wrong `state` burns the code; every failure answers "That sign-in link has expired". Only a page on the web app's origin can start sign-in. Not yet run end to end in Electron or on a Mac or Windows PC, and the live site needs a deploy before it has the new page and endpoints. (`apps/api/src/routes/auth-handoff.ts`, `apps/web/src/pages/DesktopSignInPage.tsx`, `apps/desktop/src/signin.ts`; 7 API, 5 web and 9 desktop tests.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 2026-12-21 (`1551219`) |
| I-59        | Installers, updates and the build for the desktop app. `electron-builder` (`apps/desktop/electron-builder.yml`, `pnpm --filter desktop package`) makes a universal Mac `.dmg` and `.zip` and a Windows NSIS `.exe`, with the hardened runtime and notarization switched on. The installed app checks GitHub Releases for a new shell at start and every four hours, and installs it on quit (`updates.ts`; not in development or on Linux; `SCRIBE_DISABLE_UPDATES=1` turns it off). The `desktop-release` workflow builds on a Mac and a Windows runner when a `desktop-v<version>` tag is pushed (the tag must match the app's version), signs when the certificate secrets exist and builds unsigned with a warning when they do not; a manual run only builds. Checked here: the config loads and a Linux unpacked build packages, bundles the updater and starts. **Not checked:** a Mac or Windows build, signing, notarizing, or an update arriving, since there are no certificates or Mac/Windows machine here and the workflow has never run. Still needed from the owner: an Apple Developer account, a Windows code-signing certificate, and the secrets listed at the top of the workflow. `appId` is the placeholder `com.scribe.desktop` until I-54, and GitHub Releases only serves updates while the repository is public. (4 new tests.)                                                                                                                                                                                                                      | 2026-12-21             |
| I-60        | A Download page at `/download`: Download for Mac and Download for Windows, the visitor's own system first and in the primary button, and a note instead of a push on phones. Linked from the footer ("Get the app") and from Settings ("Desktop app"); both links, and the page itself, disappear inside the desktop app. Download links point at the latest GitHub Release (`.../releases/latest/download/Scribe-mac-universal.dmg` and `Scribe-win-x64.exe`), or at `VITE_DESKTOP_DOWNLOAD_BASE` if the installers move; to make "latest" work the installer names no longer carry a version (changed in `electron-builder.yml`). Built from existing components, plus a small `ButtonAnchor` for plain links. (`apps/web/src/pages/DownloadPage.tsx`, `lib/downloads.ts`; 4 tests.) **Not checked:** how the page looks in a browser, the links against a real release (none exists yet, and a private repository would answer 404), and the testing checklist in `docs/DESKTOP-APP.md` on a real Mac and Windows PC.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 2026-12-22             |
| I-84        | The desktop app feels less like a browser window. It has a real application menu (the bar at the top on a Mac; on Windows and Linux hidden until Alt is pressed) with copy and paste, zoom, back and forward, reload and Home. The window opens where and how big it was left, ignoring a saved position on a screen that is gone, and starts in the page's own colour instead of flashing white. (`apps/desktop/src/menu.ts`, `window-state.ts`; 5 new tests.) Started by the remark that it looked like Chrome with a different title. The custom title bar followed in I-85.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 2026-12-23             |
| I-85        | The desktop app draws its own title bar, and there is a Linux download. The window has no system title bar: the top 40px of the page moves the window, Windows and Linux draw their buttons over the right end of the page's own header (kept clear of the Login and bell buttons), and a Mac keeps its traffic-light buttons with room left for them. The buttons take their colours from the page, so dark mode and the seasonal themes match. Linux gets a `.deb` (Ubuntu and Debian; it registers `scribe://`, which Google sign-in needs) and an AppImage (updates itself), built on an Ubuntu runner in the release workflow, with a Linux card on `/download`. Checked: the title bar in a real window on Linux (Ubuntu), and both Linux packages build here; the package's contents were read, but neither was installed. **Not checked:** the Mac layout (a guess: padding above the sidebar logo and beside the menu button), Windows, signed-in pages and the reader inside the app, and installing the `.deb` or running the AppImage. (`apps/web/src/styles/desktop.css`, `lib/desktop.ts`, `apps/desktop/src/titlebar.ts`; 8 new tests.)                                                                                                                                                                                                                                                                                                                                                                                                                          | 2026-12-23             |
| I-86        | The Download page is redesigned and no longer hands out dead links. A centred hero with one large button for the visitor's own system, then a row of equal cards (Mac, Windows, Linux) with numbered install steps and the buttons lined up at the bottom, then three short reasons to install. Before offering a download it asks GitHub whether a release exists; with none yet it says so and shows disabled "Not released yet" buttons instead of links that ended on GitHub's 404 page. The links and updater now point at `jayshree-1310/scribe`, the repository's address after the move (the `origin` remote still names the old `jsargusoft` one, which GitHub redirects). Checked in headless Chrome against the real GitHub answer (no release: the not-released state); **not checked:** the page with a real release. (`apps/web/src/pages/DownloadPage.tsx`, `download.css`; 1 new test.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 2026-12-23             |
| I-13        | Quote cards come in three shapes, picked in the dialog with a _Card shape_ control: Square (1080 × 1080, as before), Story (1080 × 1920, 9:16, with deeper top and bottom margins clear of a story viewer's controls) and Link preview (1200 × 630, 1.91:1). One layout, scaled: the footer, cover and lockup shrink on the link preview rather than being redrawn differently. The download is named `-story` or `-wide` for the non-square shapes. Checked by drawing all three in headless Chrome. (`geometryFor`, `renderQuoteCard` in `lib/quote-card.ts`, `QuoteCardDialog.tsx`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 2026-12-18             |
| I-14        | A list's owner can put its stories in their own order: up and down arrows on each entry of the list page, and a _Newest first_ button to go back. A hand-ordered list shows the same order in its card previews, and a story added later goes last. `PUT /api/lists/:id/order` takes the stories first to last (each on the list, none twice); `DELETE` resets it. A story the list holds but readers cannot open keeps its place after the others. Allowed while suspended, like removing an entry. Migration `list_manual_order` adds `readingList.manualOrder` and `listEntry.position`. Not checked in a browser. (`setListOrder`, `clearListOrder` in `services/reading-lists.ts`, `ReadingListPage.tsx`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 2026-12-18             |
| I-15        | Search over lists: a box above the lists on the Reading lists page, on every tab. Words (two letters or more, up to five) must each match a list's name, description, a note on one of its stories, or the title of a story in it. `GET /api/lists?q=` works with `owner` and `followed` as well as the public browse; a private list only ever shows to its owner. Not checked in a browser. (`matchingListIds`, `searchPublicLists` in `services/reading-lists.ts`, `ReadingListsPage.tsx`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 2026-12-21             |
| I-16        | A public reading list's name, description and story notes go through the AI moderator like a comment or channel post: checked after the write, filed for review or hidden at the thresholds, the owner told. Checked when a list is created public, when its words change, when a note is added or changed, and when a private list is turned public; a private list is never sent to the model. The backfill (`pnpm moderation:pending`) covers public lists too. No schema change. (`screenList` in `services/reading-lists.ts`, `moderatePending` in `services/ai/moderation.ts`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 2026-12-21             |
| I-17        | Highlights and margin notes work offline on a saved story. The reader's highlights are kept with the copy (fetched when it is saved and checked); a highlight, a note, a note change or a removal made offline is kept on the device and sent when the connection returns. A note written after an offline highlight folds into it, and deleting one cancels it. Before an offline highlight is sent the live chapter is fetched: it goes at the passage's new place if the author moved it, and is dropped, with a notice, if the passage is gone. Same limits as the server (2000 characters, 200 per chapter, 1000 for a note). No API change; IndexedDB goes to version 2 (a `highlights` store), checked as an upgrade from version 1 in Chrome. (`lib/offline-highlights.ts`, `data/highlights-api.ts`, `ReaderPage.tsx`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 2026-12-22             |
| I-18        | Pictures, audio and video in a chapter are saved with a story for offline reading. Saving or checking a story fetches each picture, audio and video file its chapters use (once each; links are not files) and keeps the bytes in the device store; the reader plays them from there when it is offline or reading the copy, and says when some were not saved. Capped at 40 MB a file and 250 MB a story: a larger file, or one that cannot be fetched, stays online-only and the story is still saved; the next check retries. A file no chapter uses any more is deleted, and removing the story or signing out deletes them. The shelf's size includes them. No API change; IndexedDB goes to version 3 (a `media` store), checked as an upgrade in Chrome. (`lib/offline-media.ts`, `lib/offline.ts`, `ReaderPage.tsx`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 2026-12-22             |
| I-19        | An ongoing story's new chapters are saved automatically. A check of a saved story already fetched chapters it lacked, but ran only on page load and on reconnecting, so a tab left open never saw one. It now also runs when the tab returns to the front and every 30 minutes (still skipping any copy checked in the last hour), and a toast says how many new chapters of which story were saved. Edited chapters are refreshed silently, as before. No API change. (`OfflineSync.tsx`, `refreshSavedStories`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 2026-12-22             |
| I-20        | The Offline shelf lists other accounts that saved stories in this browser, so a shared computer can be cleaned without signing in as them. Each shows only a count and a size (never titles: what somebody saved is their reading) with a Remove button behind a confirmation that says their unsent offline reads and highlights go with it. The signed-in account's own copies are never touched from there. No API change, no new storage version. (`OfflineStorage.owners`, `removeOtherAccountCopies`, `OfflineShelf.tsx`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 2026-12-22             |
| I-21        | Listen mode marks the word being read, where the voice reports words. The narrator now listens to the speech engine's `boundary` events and marks a word only when the event checks out: a word event (not sentence), moving forward within the chunk, landing at the start of a word and inside the chunk; anything else is ignored and the last good mark stays. Offsets are mapped back through the whitespace the narrator collapses, then painted over the page with the CSS Custom Highlight API (`::highlight(scribe-spoken-word)`), so nothing is inserted into the prose and no line moves. A voice that sends no usable boundaries (many network voices) simply keeps the block mark it had; there is no estimated highlight, because a guess that drifts is worse than none. Cleared on pause, stop, skip and chapter change. No API change. (`lib/narration.ts`, `lib/highlight-ranges.ts`, `ReaderPage.tsx`, `listen.css`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 2026-12-23             |
| I-22        | Listen mode has lock-screen and media-key controls. Browser speech is not a media session, so while the player is open a silent looping track plays and the Media Session API is told the chapter (title "Chapter N: …", the author, the story as album, the cover as artwork) and what the buttons do: play, pause, previous and next block, and stop (closes the player). The state follows the narration and the details follow the chapter, including the automatic move to the next one. Everything is a no-op where the browser has no media session, and a refused `play()` is swallowed, so listening is unchanged there. Not done: making speech keep going with the screen locked, which is the browser's decision. No API change. (`lib/media-session.ts`, `ReaderPage.tsx`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 2026-12-23             |
| I-12        | The quote card dialog has a _Copy image_ button that puts the card on the clipboard as a PNG, for pasting into a post or chat. Offered only where the browser can write an image to the clipboard (`ClipboardItem` with `image/png`), so it is absent rather than broken elsewhere; a toast confirms or reports failure. (`canCopyImage`, `copyCardImage` in `lib/quote-card.ts`, `QuoteCardDialog.tsx`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 2026-12-18             |
| I-11        | The link on a quote card now opens the chapter at the passage and marks it for a moment. The link carries the passage's opening words (`?quote=`, up to 40 words, markers dropped) because it is opened by people who never made the highlight, and a highlight is private. The reader feeds it to the same finder as an Ask This Book citation, so the saved reading position is skipped. The address printed on the card stays the plain chapter address. (`quoteCardLink` in `lib/quote-card.ts`, `ReaderPage.tsx`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 2026-12-18             |
| I-10        | Headings take paragraph comments like any other line. The API's `commentableParagraphs` and the web's copy (`lib/chapter-paragraphs.ts`) now count `#` and `##` lines, and the reader pairs `h2`/`h3` blocks with them; only attachments are left out. Existing threads are unaffected (each thread is re-found by its text, as before), and the analytics list shows a heading without its `#`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 2026-12-18             |
| I-9         | Author analytics has a _Most discussed paragraphs_ list when one story is picked: the ten paragraphs with the most comments and replies (all time), each with its chapter, the paragraph text, and counts of comments and people. Threads are re-anchored to the chapter's current text, so edits don't split a paragraph's count, and hidden comments aren't counted. Counts only. (`discussedParagraphs` in `services/paragraph-comments.ts`, `discussed` on `GET /api/author/analytics/stories/:id`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 2026-12-18             |
| I-8         | Replying to a paragraph thread now notifies everyone already in it, not only the person who started it: one _COMMENT_REPLY_ per earlier replier, never the replier themselves, never twice, skipping anyone who muted replies or whose replies were hidden. The link opens that thread. Story and chapter threads are unchanged. (`notifyThreadParticipants` in `services/notifications.ts`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 2026-12-18             |
| I-7         | Authors can reply to a beta reader's note. On the Beta readers page each note has a _Reply_ button; one reply per note, which the author can edit or remove. The reader gets one _BETA_REPLY_ notification (first reply only, mutable in Settings) and sees _Author's reply_ under their note in the feedback sheet. (`PUT`/`DELETE /api/beta/feedback/:id/reply`, migration `beta_reply`.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 2026-12-17             |
| I-75        | Changing your password no longer shows the current one. In Settings → Sign-in & security → Password, _Current password_ is a plain password box with no eye button, and _I've forgotten it_ sits directly under it. _New password_ (with the strength meter), _Confirm new password_ and a lone _Update password_ follow. Sign-in, sign-up and the delete-account box keep their eye buttons. (`SettingsPage.tsx`, `security` panel.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 2026-12-17             |
| I-83        | Three touches of motion. **Dark mode wipe:** the light/dark switch (top bar, public header, Settings → Appearance) now grows the new theme out of the pressed button as a circle until it covers the page, using View Transitions with a `clip-path` animation on `::view-transition-new(root)` (`transitionTheme(update, origin)` in `lib/motion.ts`, `--dur-wipe`). Colour and season picks, and the OS flipping on its own, keep the cross-fade; browsers without View Transitions keep the colour ease; reduced motion stays instant. **Search expand:** on phones the top-bar search folds into an icon and opens across the whole bar (focused, with an x; Escape, the x, or tapping away from an empty box folds it; submitting folds it too). From 48rem up the box widens from 30rem to as much as 44rem while focused. The tour's `search` step points at the icon on phones. **Liquid heart:** pressing like fills the heart from the bottom with a moving two-tone wave, then it squeezes, bounces and splashes five droplets; unliking drains it, and a like the server refuses drains back. Full effect on the chapter footer's pill (heart now 1.25em), a quicker fill and pop with no splash on comment hearts. Uses the theme's accent through `currentColor` (`components/engagement/LiquidHeart.tsx`). `Button` now accepts a `ref`.                                                                                                                                                                                                                         | 2026-12-17             |
| I-77        | A notice when a seasonal theme is ready. The first time the reader opens Scribe while a festival is offered, a banner under the top bar says "The Diwali theme is here, until 10 November", with **Try it** (puts it on) and **Not now**. During the birthday week, when the theme is already on, it says "Happy birthday week! Scribe dressed up for you", with **Change** (Settings → Appearance) and **Keep it**. Once per run per browser, whichever button is pressed: answered runs are kept as `runKey`s in `scribe:season-told`, and a festival the reader picks in Settings counts as answered. It waits until answered, on every page in the app's frame, never in the reader, the editor, moderation or admin (`decoratesPath`), and never during a `?season=` preview. When two festivals overlap (25 and 26 December), the one ending sooner is told first, then the other. Built like the email banner (`components/seasons/SeasonNotice.tsx`, mounted in `AppShell`); which run to tell is `seasonToTell` in `lib/seasons.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 2026-12-10             |
| I-72        | Halloween, Diwali, Lunar New Year and Eid, the rest of the calendar. Halloween (25 October to 1 November): purple and pumpkin, a moon over a hill of headstones, bats crossing now and then, pennants and a ghost that drifts along the top bar every few minutes, jack-o'-lanterns and a ghost in the sidebar, a pumpkin on the logo, a cobweb with its spider on empty pages. Diwali (four days before Lakshmi Puja to Bhai Dooj): saffron and gold, sky lanterns rising behind the page, rangoli in the corners, diyas glowing along the top bar, a marigold garland, rangoli and lit diyas in the sidebar, a diya on the logo. Lunar New Year (three days before to six after): lacquer red and gold, gold clouds, plum blossom petals falling, lanterns swaying along the top bar, a blossoming branch with lanterns, a red envelope and gold coins in the sidebar, a lantern on the logo. Eid (Eid al-Fitr, two days either side): emerald and gold, twinkling stars and a crescent moon, stars and crescents along the top bar, a crescent with three lanterns in the sidebar, "Eid Mubarak" on Home. Each has its own light and dark palette, checked at WCAG AA by `themes.test.ts`. Diwali, Lunar New Year and Eid move each year, so their dates are tables in `lib/seasons.ts` running to 2035; the test that fails a year before a table runs out now has something to check. Eid runs are named by Hijri year (`eid:1448`), because in 2033 Eid al-Fitr falls twice (2 January and 23 December); `SeasonRun.year` carries it. Eid al-Adha is not included (I-82). | 2026-12-10             |
| I-78        | A birthday theme. Settings → Account has a Birthday card (month and day, optional, with Remove), saved with the profile through `PATCH /api/account/me` into two new nullable columns on `auth.UserPreference` (`birthMonth`, `birthDay`; migration `20261209T0902_birthday`). It comes back only on the owner's `GET /api/account/me`, never on a public profile; 29 February is accepted. From seven days before the birthday through the day itself the theme comes on by itself on every device the reader is signed in on: magenta on blush in light, a berry night in dark (both WCAG AA in `themes.test.ts`), faint balloons drifting up behind the page, little balloons along the top bar, a cake with lit candles and a bunch of balloons in the sidebar, a party hat on the logo, a cake on empty pages, and on Home "Your birthday is coming up", then "Happy birthday, {name}" with confetti that falls once on the day. Picking another colour ends it for that year (`scribe:birthday-skip`), and it can be picked back from the Colour picker during the week; a festival picked during the week wins, one picked before gives way. 29 February falls on 28 February in other years. Signed-out visitors never see it. The art is `components/seasons/Birthday.tsx`; `AuthProvider` now wraps `ThemeProvider` so the theme can read the birthday.                                                                                                                                                                                                               | 2026-12-09             |
| I-76        | Seasonal themes are the reader's choice. Nothing comes on by itself any more, except the birthday theme (I-78). The Colour picker lists a festival only while it is offered: Christmas from 20 to 26 December, New Year from 25 December to 2 January (both on the 25th and 26th), each tagged "Until 26 December" and so on. A picked festival lasts until its last day, then the reader's own colour comes back; picking a colour ends it sooner. When none is offered, a line under the picker names the next one. The "Seasonal themes on their dates" switch is gone, and in the logo's popover "Turn off seasonal themes" became "Back to {your colour}". The pick is stored as `christmas:2026\|2026-12-21` (the run and the day picked) in `scribe:season-pick`, so it cannot carry into next year; the old `scribe:seasons` and `scribe:season-skip` keys are cleared once. `scribe:season-now` always carries the last day, so the inline script in `index.html` never paints a season past it. `?season=` previews still work on any date. In `lib/seasons.ts`: `seasonsOffered`, `offeredRun`, and a `resolveSeason` without `enabled`, `skip` or the `calendar` source.                                                                                                                                                                                                                                                                                                                                                                                            | 2026-12-09             |
| I-72 (part) | New Year, the second season, and Christmas redone. Christmas is now crimson on deep burgundy in dark (warm reds on blush in light), with snow falling behind the page over snowy hills and pines, lights along the top bar, a snowman with presents at the foot of the sidebar, a snowed-in cottage and "Merry Christmas" beside the greeting on Home, and Santa hats on the logo, the reading streak and the chat button. New Year (31 December to 2 January) is champagne gold on midnight navy, with fireworks, falling gold confetti, a city skyline, a gold star garland, a glowing "Happy New Year!" on Home and "Cheers to 2027" in the sidebar. The sidebar and the current page's pill take each season's colours (`--sidebar-bg`, `--nav-active-*`). Snow, fireworks and confetti stop in a hidden tab and are left out with reduced motion. The art is `components/seasons/Christmas.tsx` and `NewYear.tsx`; the slots are in `AppShell`, `Sidebar` and `HomePage`. The inline script in `index.html` paints a season the reader picked (or one the calendar put on) before React, from `scribe:season-now`.                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 2026-12-07             |
| I-71        | Colour themes, for the whole page. Settings → Appearance → Colour has Violet (the default, today's colours), Forest, Ocean and Amber, and each one recolours the page, the sidebar, the cards and every button, in light and dark alike: Forest gives a green page, Ocean a blue one, Amber a warm brown one. The seasons sit in the same picker, marked _Seasonal theme_, and can be picked any time of year; picking a plain colour while the calendar has a season on sets that season aside until its run ends. Under the picker, the "Seasonal themes on their dates" switch. Kept per browser (`scribe:accent`, `scribe:season-pick`) and put on `<html data-accent>` / `data-season` by the inline script in `index.html`, so the page paints in the right colours. The values live in `styles/themes.css` and `ACCENTS` in `lib/theme.ts`; `styles/themes.test.ts` checks every palette at WCAG AA, sidebar included.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 2026-12-07             |
| I-69        | Christmas, the first seasonal theme. From 1 to 26 December Scribe turns red, pine green and gold, with snow that falls for a few seconds when a page opens, lights along the top bar, a Santa hat on the logo and a tree on empty pages. Never in the reader, the editor, dialogs, moderation or admin. The hat opens a popover with "Turn off seasonal themes"; Settings → Appearance has the same switch. The calendar is `apps/web/src/lib/seasons.ts`, the colours `styles/themes.css` (every palette checked at WCAG AA by `styles/themes.test.ts`), and each season's decorations load only while it is on. Preview any season with `?season=christmas`, `?season=none` or `?season=auto`. Also fixed: the active section's icon in Settings and the unsaved-changes bar both used a colour that did not exist (`--surface-1`), so the icon was invisible and the bar see-through.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 2026-12-07             |
| —           | The landing page's figures (91,400 stories, 1.2M chapters read daily, 8,600 active book clubs, 2.4M readers, "over 90,000 stories") were typed into the page and never changed. They now come from `GET /api/stats` (`services/site-stats.ts`): listed stories, chapter reads and clubs with a post in the last 30 days, and accounts that are not suspended. A figure that is zero is left out.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 2026-12-03             |
| —           | Signing up from a beta invite link landed on Home after onboarding instead of back on the invite. The destination now rides along through sign-in, sign-up and onboarding (`apps/web/src/lib/return-path.ts`, tested in `pages/auth-return.test.tsx`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 2026-12-03             |
