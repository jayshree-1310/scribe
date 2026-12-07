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
  *"The model could not complete that request"* every time. The background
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

### I-75 · Changing your password shows the current one, and "forgotten it" is in the wrong place — Low

- **What happens:** in Settings → Sign-in & security → Password, the
  *Current password* box has the same eye button as the new-password boxes,
  so the old password can be shown in plain text on screen. There is no
  reason to read back a password you are only confirming. The
  *I've forgotten it* link sits beside *Update password* at the bottom of
  the form, so someone who can't remember the current password fills in
  everything before they find it.
- **Should be:** *Current password* is a plain password box with no eye
  button. *I've forgotten it* sits directly under that box, where you
  notice it at the moment you can't remember. Below that, *New password*
  (with the strength meter) and *Confirm new password* as now, and
  *Update password* on its own at the bottom.
- **Where:** `apps/web/src/pages/SettingsPage.tsx`, the `security` panel.
  `PasswordField` (`components/ui/TextField.tsx`) always draws the eye
  button, so it needs a way to leave it out, or the current-password box
  uses a plain `TextField` with `type="password"`. Sign-in and sign-up keep
  their eye buttons.
- **Note:** the forgotten-password email is not delivered on production
  until I-2 is done.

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
Section 3 of the proposal describes the old way until I-76 lands.

- **I-76** · **Seasonal themes are the reader's choice, offered only near
  their dates.**
  - *Now:* Christmas comes on by itself from 1 December. Settings →
    Appearance has a "Seasonal themes on their dates" switch, the Santa hat's
    popover has "Turn off seasonal themes", the Colour picker lists every
    season all year, and a picked season stays until the reader picks
    something else, even in July.
  - *Should be:* nothing comes on by itself (except the birthday theme,
    I-78). The switch goes, with its "Next: New Year, from 31 December" line,
    and so does "Turn off seasonal themes" in the popover. A seasonal theme
    is listed in the Colour picker only while it is available: **Christmas
    from 20 to 26 December, New Year from 25 December to 2 January.** On 25
    and 26 December both are listed. A picked season lasts until its last
    day, then the reader's own colour comes back. Picking an ordinary colour
    ends it sooner. The `?season=` preview still works on any date.
  - *Where:* `apps/web/src/lib/seasons.ts`: Christmas becomes
    `fixed(12, 25, 5, 1)` and New Year `fixed(1, 1, 7, 1)`. `seasonOn`
    returns only one winner, so the picker needs a new list of every season
    available today. `resolveSeason` loses `enabled`, `skip` and the
    `calendar` source, and honours a pick only while that season is
    available. `SEASONS_STORAGE_KEY` and `SEASON_SKIP_KEY` are retired;
    clear them once so old values do nothing. Also `ThemeProvider.tsx`, the
    Appearance panel in `SettingsPage.tsx`, the popover in
    `components/seasons/SeasonDecor.tsx`, the inline script in `index.html`
    (its `scribe:season-now` hint must carry the last day for a pick too),
    `seasons.test.ts`, and section 3 of `FEATURE-PROPOSALS.md` (open
    question 2 is now answered "off unless the reader picks one").
  - *Timing:* it has to land before 20 December 2026 to be live for this
    Christmas. Until then the code shows Christmas from 1 December.
- **I-77** · **A notice when a theme becomes available.**
  - *Should be:* the first time the reader opens Scribe on or after a
    theme's first day, a notice says so, for example "The Christmas theme is
    here, until 26 December", with **Try it** (which applies it) and **Not
    now**. It shows once per run per browser, whichever button is pressed,
    and not at all if that theme is already on. It never shows in the reader
    or the editor (`decoratesPath`); it waits for the next page in the app's
    frame. The birthday theme (I-78) is already on when its notice shows, so
    it gets its own wording: "Happy birthday week! Scribe dressed up for
    you", with **Change** (which opens Settings → Appearance).
  - *Where:* toasts (`lib/toast.ts`, `components/ui/ToastProvider.tsx`)
    have no button and only success and error tones, so either they gain an
    optional action or the notice is a small banner like
    `components/layout/VerifyEmailBanner.tsx`. Remember what has been shown
    under a new key, such as `scribe:season-told`, holding `runKey`s.
  - *Not the notification bell:* the calendar runs in the browser on the
    reader's local date and works signed out. A bell entry would need a new
    `NotificationType` and a daily server job for each timezone, all for
    something that is only decoration.
- **I-78** · **A birthday theme.**
  - *Should be:* a reader can add their birthday in Settings → Account, as
    day and month only (the theme does not need the year). It is optional,
    can be cleared, and is never shown to anyone else: not on the profile
    and not in any public API. From **7 days before the birthday through the
    day itself** (for 10 March, that is 3 to 10 March) the birthday theme
    comes on by itself, on every device the reader is signed in on. It is
    the only theme that does. The reader can change it like any colour:
    picking something else ends it for that year, and it comes back the next
    year. Clearing the birthday stops it for good. A seasonal theme picked
    before the week began gives way to it; one picked during the week wins.
    Someone born on 29 February gets 28 February in other years. Signed-out
    visitors never see it.
  - *Look:* its own colours and decorations, designed the way the seasons
    are: for example balloons along the top bar, confetti once on the day, a
    party hat on the logo and a cake on empty pages. The greeting changes on
    the day, from "Your birthday is coming up" to "Happy birthday, {name}".
    Its palettes must pass `styles/themes.test.ts` (WCAG AA).
  - *Where:* the birthday belongs to the account, not the browser. Two
    nullable columns (`birthMonth`, `birthDay`) on `auth.UserPreference` in
    `apps/api/src/prisma/contract.prisma`, with a migration, written by
    whatever Settings → Account saves through (`PATCH /me` in
    `routes/account.ts`, or `services/preferences.ts`), and sent to the web
    app with the signed-in user. On the web: `birthday` joins `SEASON_IDS`,
    but its run is worked out from the reader's date instead of the shared
    calendar. It also needs `[data-season='birthday']` in
    `styles/themes.css` and `components/seasons/Birthday.tsx`. The "skip
    this run" key that I-76 retires for seasons stays, for the birthday
    only.
- **I-72** · Christmas and New Year are the only seasons. Halloween, Diwali,
  Lunar New Year and Eid are still to come.
- **I-73** · No seasonal shelf on Discover ("Cosy winter reads" and so on),
  and so no shelf link in the season's popover.
- **I-74** · No admin switch to turn a season on or off without a deploy
  (built the way `ai/switches.ts` is).

### Beta readers

- **I-7** · The author cannot reply to a beta reader's feedback.

### Paragraph comments

- **I-8** · No notification to the other people commenting on the same
  paragraph.
- **I-9** · No "most discussed paragraphs" in author analytics (paragraph
  comments are counted with all the others).
- **I-10** · Headings cannot take paragraph comments.

### Quote cards

- **I-11** · The link on a card opens the chapter but does not scroll to the
  passage.
- **I-12** · No "Copy image" to the clipboard.
- **I-13** · Only one size. No 9:16 (stories) or 1.91:1 (link preview) card.

### Public reading lists

- **I-14** · No manual ordering. Entries are always newest first.
- **I-15** · No search over lists.
- **I-16** · List names and notes are not checked by the AI moderator. They are
  only reviewed when someone reports them, as club and channel names are.

### Offline reading

- **I-17** · Highlights and notes cannot be made offline. They need the server.
- **I-18** · Pictures, audio and video in a chapter are not saved for offline
  reading.
- **I-19** · An ongoing story does not save its new chapters automatically.
- **I-20** · In a shared browser there is no way to see or remove another
  account's saved stories except by signing in as that account.

### Listen mode

- **I-21** · No word-by-word highlight. Many voices send no `boundary` events,
  or send wrong ones.
- **I-22** · No lock-screen or media-key controls (browser speech is not a
  media session).
- **I-23** · Only the device's own voices. Hosted text-to-speech is the
  upgrade; `content.Multimedia` already has an `AUDIO` type for it.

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
  on the blocker's stories. *About 3–5 days.*
- **I-56** · **AI answers cannot be reported.** Google Play requires it of apps
  that generate content with AI. Every answer from Scribble, Ask This Book,
  Explain, recaps and the writing assistant gets a report button that feeds
  the moderation queue. *About 1–2 days.*

### Desktop app (Mac and Windows), `docs/DESKTOP-APP.md`

- **I-57** · **The Electron shell** in `apps/desktop`: a window onto the live web
  app, links to other sites opening in the browser, and `scribe://` links.
  *About 2–3 days.*
- **I-58** · **Google sign-in through the browser.** Google refuses sign-in
  inside an app window, so the app signs in in the default browser and is
  handed the session by a one-time code. *About 2–3 days.*
- **I-59** · **Signed installers and updates**: a notarized `.dmg` for Mac, a
  signed `.exe` for Windows, automatic updates, and a GitHub Actions build.
  *About 3–5 days.*
- **I-60** · **A Download page** on the website. *About 1–2 days, with testing on a
  real Mac and Windows PC.*

### Mobile apps (iPhone and Android), `docs/MOBILE-APP.md`

- **I-61** · **The Capacitor project** in `apps/mobile`, built against the
  production API, running on real phones. *About 2–3 days.*
- **I-62** · **Staying signed in.** Phones block the refresh cookie as a
  third-party cookie, so the app carries the refresh token itself, in the
  phone's secure storage. *About 2–4 days.*
- **I-63** · **Native Google sign-in, and Sign in with Apple** (which Apple
  requires when Google sign-in is offered), on the website too. *About 3–5 days.*
- **I-64** · **Browser features that differ in the app**: Listen mode on Android,
  sharing, saving a quote card, links to other sites, photo permissions, and
  Android's back button. *About 3–5 days.*
- **I-65** · **Push notifications** through Firebase, respecting the existing
  mutes. *About 5 days.*
- **I-66** · **Scribe links open the app** (Universal Links and App Links).
  *About 1–2 days.*
- **I-67** · **Store listings and submission**, after TestFlight and Google's
  14-day closed test. *About 3–5 days, plus review time.*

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

| ID | Issue | Fixed |
| -- | ----- | ----- |
| I-72 (part) | New Year, the second season, and Christmas redone. Christmas is now crimson on deep burgundy in dark (warm reds on blush in light), with snow falling behind the page over snowy hills and pines, lights along the top bar, a snowman with presents at the foot of the sidebar, a snowed-in cottage and "Merry Christmas" beside the greeting on Home, and Santa hats on the logo, the reading streak and the chat button. New Year (31 December to 2 January) is champagne gold on midnight navy, with fireworks, falling gold confetti, a city skyline, a gold star garland, a glowing "Happy New Year!" on Home and "Cheers to 2027" in the sidebar. The sidebar and the current page's pill take each season's colours (`--sidebar-bg`, `--nav-active-*`). Snow, fireworks and confetti stop in a hidden tab and are left out with reduced motion. The art is `components/seasons/Christmas.tsx` and `NewYear.tsx`; the slots are in `AppShell`, `Sidebar` and `HomePage`. The inline script in `index.html` paints a season the reader picked (or one the calendar put on) before React, from `scribe:season-now`. | 2026-12-07 |
| I-71 | Colour themes, for the whole page. Settings → Appearance → Colour has Violet (the default, today's colours), Forest, Ocean and Amber, and each one recolours the page, the sidebar, the cards and every button, in light and dark alike: Forest gives a green page, Ocean a blue one, Amber a warm brown one. The seasons sit in the same picker, marked *Seasonal theme*, and can be picked any time of year; picking a plain colour while the calendar has a season on sets that season aside until its run ends. Under the picker, the "Seasonal themes on their dates" switch. Kept per browser (`scribe:accent`, `scribe:season-pick`) and put on `<html data-accent>` / `data-season` by the inline script in `index.html`, so the page paints in the right colours. The values live in `styles/themes.css` and `ACCENTS` in `lib/theme.ts`; `styles/themes.test.ts` checks every palette at WCAG AA, sidebar included. | 2026-12-07 |
| I-69 | Christmas, the first seasonal theme. From 1 to 26 December Scribe turns red, pine green and gold, with snow that falls for a few seconds when a page opens, lights along the top bar, a Santa hat on the logo and a tree on empty pages. Never in the reader, the editor, dialogs, moderation or admin. The hat opens a popover with "Turn off seasonal themes"; Settings → Appearance has the same switch. The calendar is `apps/web/src/lib/seasons.ts`, the colours `styles/themes.css` (every palette checked at WCAG AA by `styles/themes.test.ts`), and each season's decorations load only while it is on. Preview any season with `?season=christmas`, `?season=none` or `?season=auto`. Also fixed: the active section's icon in Settings and the unsaved-changes bar both used a colour that did not exist (`--surface-1`), so the icon was invisible and the bar see-through. | 2026-12-07 |
| — | The landing page's figures (91,400 stories, 1.2M chapters read daily, 8,600 active book clubs, 2.4M readers, "over 90,000 stories") were typed into the page and never changed. They now come from `GET /api/stats` (`services/site-stats.ts`): listed stories, chapter reads and clubs with a post in the last 30 days, and accounts that are not suspended. A figure that is zero is left out. | 2026-12-03 |
| — | Signing up from a beta invite link landed on Home after onboarding instead of back on the invite. The destination now rides along through sign-in, sign-up and onboarding (`apps/web/src/lib/return-path.ts`, tested in `pages/auth-return.test.tsx`). | 2026-12-03 |
