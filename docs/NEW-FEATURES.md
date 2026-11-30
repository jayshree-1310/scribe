# Scribe — New features

Feature ideas queued after scheduled chapters, which has landed. Each entry says
what it is, why it is worth doing, and what it can build on.

| # | Feature                     | Status                    |
| - | --------------------------- | ------------------------- |
| 1 | Highlights and margin notes | **Landed** (2026-11-20)   |
| 2 | Beta readers                | **Landed** (2026-11-23)   |
| 3 | Listen mode                 | **Landed** (2026-11-23)   |
| 4 | Quote cards                 | **Landed** (2026-11-24)   |
| 5 | Public reading lists        | **Landed** (2026-11-27)   |
| 6 | Paragraph comments          | **Landed** (2026-11-24)   |
| 7 | Offline reading             | **Landed** (2026-11-27)   |

---

## 1. Highlights and margin notes

**What:** A reader selects a passage in the reader and highlights it, with an
optional private note. Highlights are listed per story, so a reader can jump back
to them. The author sees which passages are highlighted most, on an anonymous,
aggregate view in their analytics.

**Why:** It gives readers a reason to come back to a chapter and gives authors a
signal that likes and comments do not: *which lines* landed.

**Builds on:** `lib/chapter-selection.ts` and the selection handling behind
"Explain this passage" (`ExplainSheet`), which already map a selection to a
stable position in the chapter text. Author analytics (`services/analytics.ts`)
for the aggregate view.

**Open questions:** How a highlight survives the author editing the chapter
(anchor on text plus offset, and drop the highlight if the passage is gone).
Whether notes can ever be shared, or stay private only.

**Status: landed (2026-11-20).** How it was built, and how the open questions
were answered:

- **Data:** `engagement.Highlight` (chapter, `start`/`end`, `quote`, optional
  `note`). The client sends offsets from `lib/chapter-selection.ts`, as
  "Explain this passage" does; the server cuts `quote` out of the stored
  chapter, so it is always the author's words. Routes under
  `/api/reading/highlights` (list per story, create, edit note, delete);
  `services/highlights.ts`.
- **Surviving edits:** every read re-finds `quote` — at the stored offsets,
  else the nearest occurrence, else reported as gone (`found: false`). Gone
  highlights are *not deleted*: the note is the reader's writing, so the list
  keeps it, marked "no longer in the chapter", with a Remove. An author who
  restores the passage restores the highlight. Exact-text match only, so a note
  is never painted over a rewritten sentence.
- **Notes are private only.** No route returns another reader's highlight or
  note; sharing is left to quote cards (feature 4), which would share the
  passage, not the note.
- **Reader UI:** selecting text offers *Highlight* beside *Ask about this*; the
  passage is painted with the CSS Custom Highlight API (no DOM is inserted
  into the prose), notes add a dotted underline and a margin marker on wide
  screens, and a tap on a highlight opens its note in a docked sheet (since
  feature 6, the side panel on the right). A top-bar
  button lists the story's highlights by chapter and jumps to one.
  `lib/highlight-ranges.ts`, `components/reader/`.
- **Author view:** the story view of Author analytics shows "Most highlighted
  passages" — paragraphs ranked by distinct readers, shown by the span marked
  most often. Counts only: never who, never notes, never the author's own.
  All-time, not tied to the date range.
- **Limits:** 2,000 characters per passage, 1,000 per note, 200 highlights per
  reader per chapter. Highlights are private reading state, so a suspension
  does not stop them. Deleting a chapter, story or account deletes its
  highlights (foreign keys cascade).

---

## 2. Beta readers

**What:** An author invites chosen readers to a draft story or draft chapter
through a private link. Invited readers can read it and leave feedback that only
the author sees. The author can revoke the link at any time.

**Why:** Drafts are visible only to their author today, so an author who wants
feedback before publishing has to copy text out of Scribe.

**Builds on:** `chaptersVisibleTo` in `services/stories.ts`, which already
decides who may read an unpublished chapter. It would add "an invited reader"
alongside "the author". The comment system can carry the feedback, as a
separate private thread type.

**Open questions:** Invite by username or by a share token (a link anyone can
open). Whether beta feedback carries over once the chapter is published, or is
deleted.

**Status: landed (2026-11-23).** How it was built, and how the open questions
were answered:

- **Invite by private link** (chosen over usernames). A story has at most one
  link (`beta.Link`, a 144-bit token). A signed-in reader who opens
  `/beta/:token` sees the story's card and joins with a button
  (`beta.Reader`), so a link preview or a stray click joins nobody. Signed-out
  visitors sign in first and come back. Making the link again returns the
  same one. **Turning it off** deletes the link and every reader who joined;
  a new link is a new token. The author can also remove one reader, and a
  reader can leave from the story page.
- **What a beta reader sees.** The whole story, drafts included: every
  chapter except one a moderator took down; a take-down of the story shuts
  them out too. The rule is `StoryAccess` (`author` / `beta` / `reader`) in
  `services/stories.ts`, beside every other visibility rule. The shared
  30-second story cache is bypassed for beta readers, as for authors
  (`seesPublicView`).
- **Public engagement stays closed on unpublished work.** Comments, likes,
  ratings, the library, Ask This Book and story summaries keep the old rule
  (`findVisibleStoryId` / `findVisibleChapter` admit beta readers only when a
  caller passes `{ beta: true }`). Highlights and Explain this passage, which
  are private, do. Beta reads of anything unpublished record no view, read or
  reading progress, so they reach neither the author's analytics nor the
  reader's streaks and badges.
- **Feedback** (`beta.Feedback`) is per chapter, optionally on a passage: the
  reader selects text and picks *Feedback*, and the server cuts the quote from
  the chapter by offsets, as for highlights. The top-bar pen button and the
  "Beta read" banner open the same sheet, which lists the reader's own notes
  on the chapter to edit or delete. Only beta readers can write it (not the
  author, not an uninvited reader); writing and editing are refused while
  suspended. The author is notified (`BETA_FEEDBACK`, mutable in Settings);
  the notification names the chapter and does not quote the feedback, so a
  deleted note leaves no copy behind.
- **Kept after publishing**, and after the reader leaves or is removed: it is
  the author's to delete, and the writer's while they are still in the beta.
  It never becomes a public comment. Deleting the story, chapter or either
  account deletes it (foreign keys cascade).
- **Author page:** `/author/stories/:slug/beta` (from the editor's *Beta
  readers* button) has the link with copy and turn-off, the readers with how
  many notes each left, and the feedback grouped by chapter, marked draft or
  published.
- **Limits:** 4,000 characters per note, 2,000 per quoted passage, 100 notes
  per reader per chapter.
- **Not done:** the author cannot reply to feedback, and a reader who signs
  up (rather than signs in) from an invite link lands on Home after
  onboarding, not back on the invite.

---

## 3. Listen mode

**What:** A play button in the reader that reads the chapter aloud. There are
play, pause and speed controls, and the current paragraph is highlighted as it
is read.

**Why:** It helps readers with low vision or dyslexia, and anyone reading on the
go. The first version costs nothing, because it uses the browser's built-in
speech (`speechSynthesis`).

**Builds on:** The reader page (`ReaderPage.tsx`), whose content is already split
into paragraphs, and the reading-progress save, which could follow the narration
so that "continue reading" resumes where listening stopped.

**Open questions:** Browser voices vary in quality. A later version could
generate audio with a hosted text-to-speech model and cache it per chapter, but
that has a per-chapter cost.

**Status: landed (2026-11-23).** Browser speech only, no server change. How it
was built:

- **Engine:** `Narrator` in `lib/narration.ts` reads a list of blocks (the
  chapter title, then the prose's paragraphs, headings, quotes and list
  items; never media captions), and `hooks/useNarration.ts` wraps it for
  React. Each block is spoken as sentence-sized utterances of at most 180
  characters, because Chrome silently stops a long utterance after about
  fifteen seconds with some voices. **Pause cancels** and resume speaks the
  interrupted sentence again, because `speechSynthesis.pause()`/`resume()`
  do not work on Chrome for Linux and Android. Every utterance carries a
  generation number, so the late `end`/`error` of a cancelled one is ignored.
- **Player:** the headphones button in the reader's top bar opens a bar
  docked to the bottom of the window (`components/reader/ListenBar.tsx`):
  play/pause, previous/next paragraph, speed (0.75×–2×) and voice. It starts
  from the first block on screen, not the top of the chapter. Speed and voice
  are reader preferences (`listenRate`, `listenVoice`) saved in this browser;
  only voices for the page language are offered, and a saved voice missing on
  another device falls back to the default. A new speed or voice applies at
  once, to the sentence being read.
- **Following along:** the block being read is marked (`.is-narrating`, the
  same soft mark as a cited passage), and the page scrolls only when the
  narration nears the bottom of the window. A reader who scrolls away is
  left there, with "Back to the narration" in the player. Because the page
  follows the narration, the reading-progress save follows it too.
- **Chapters:** at the end of a chapter it pauses briefly and goes on to the
  next one, from its title; at the end of the story it stops. Moving to
  another chapter yourself stops the narration. Leaving the reader stops it.
- **Other sheets:** the bottom of the window holds one sheet at a time. While
  Ask This Book, the highlights list, a note, feedback or an explanation is
  open, the player steps aside and the narration carries on; the headphones
  button brings it back.
- **When speech fails** the player says so, in one of three ways
  (`NarrationProblem`): the browser reported a speech error; it wants a tap
  first (`not-allowed`); or nothing started within 6 seconds. The last is
  how Chrome on Linux behaves with speech-dispatcher missing or broken, and
  how any browser behaves with no voice installed: it accepts the text and
  then does nothing, and no event reports it. Muted sound, or no output
  device, cannot be detected, since the browser reports success.
- Works signed out, since nothing leaves the browser. Hidden where the
  browser has no `speechSynthesis`.
- **Not done:** no word-by-word highlight (`boundary` events are missing or
  wrong for many voices), no lock-screen or media-key controls (browser
  speech is not a media session), and voices are the device's own; hosted
  text-to-speech remains the later option above.

---

## 4. Quote cards

**What:** From a highlighted passage, a reader makes a shareable image. It shows
the quote, the story title and author, and the cover, in Scribe's violet style.
The share link opens the story at that chapter.

**Why:** Every share is free promotion for the author and brings new readers to
Scribe.

**Builds on:** Highlights (feature 1) for choosing the passage, and the existing
Share buttons on the story and reader pages. The image can be drawn client-side
on a `<canvas>`, so no server rendering is needed.

**Open questions:** Whether authors can opt a story out of quote sharing.

**Status: landed (2026-11-24).** How it was built, and how the open question
was answered:

- **Where:** a highlight's note sheet (tap a highlight, or pick it from the
  highlights list) has a *Quote card* button. It opens a dialog with the card,
  a choice of two styles (*Violet*, dark; *Paper*, light, both in Scribe's
  own colours), and three ways out: *Share* through the system share sheet
  where the browser can share a file, *Download* as a PNG, and *Copy link*.
  Desktop Chrome on Linux and Firefox cannot share files, so there the
  download and the link are what is offered.
- **The card** (`lib/quote-card.ts`) is a 1080×1080 PNG drawn on a
  `<canvas>` in the reader's browser: the passage, the opening quote mark,
  the Scribe lockup, the cover, the story title, "by" the author, the
  chapter, and the chapter's address. The passage is printed as the reader
  saw it (emphasis markers, heading and quote prefixes and attachment tokens
  dropped; each source line its own paragraph) and set as large as the card
  allows, from 64px down to 34px. A passage too long for that is cut after
  the last word that fits, with an ellipsis, and the dialog says so.
- **The cover:** uploaded artwork is drawn cropped to the frame, as
  `StoryCover` crops it. It is fetched with CORS, because an image from
  another origin would taint the canvas and the card could not be exported;
  a store that does not send CORS headers, or a cover that fails to load,
  gets the generated cover instead (same palette per variant, from
  `coverPalette` in `lib/cover.ts`), as `StoryCover` falls back. The R2
  bucket in production needs a CORS rule allowing `GET` from the web app's
  origin for uploaded covers to appear on cards.
- **The link** opens the chapter (`/read/:slug/:number`) from its start, for
  anyone, signed in or not. It does not carry the passage: the card already
  shows it.
- **Only shareable work.** A card is offered on a published chapter of a
  listed story. Not on a draft, a scheduled chapter, or anything a beta
  reader sees before it is published, since the link would not open for
  anyone else and the draft is not the reader's to share.
- **Authors can opt out**, per story: *Allow quote cards* in the story
  editor (on by default), stored as `content.Story.quoteCards` and returned
  on every story. Off hides the button for every reader. The card is drawn
  in the browser from text the reader can already see, so this is a request
  honoured by the app, not a lock: it cannot stop a screenshot.
- **The note never goes on the card.** Notes stay private, as feature 1
  promised; the card shares the author's words and nothing of the reader's.
- **Not done:** no other sizes (a story-shaped 9:16 card, a 1.91:1 link
  preview), no "copy image" to the clipboard, and the link does not scroll to
  the passage.

---

## 5. Public reading lists

**What:** Readers create named, curated lists of stories, such as "Best
slow-burn fantasy", with an optional note per entry. Lists can be public or
private. Other readers can follow a list and be notified when a story is added.

**Why:** Library shelves are private today, so the best curators on the platform
have no way to share their taste. Lists also give Discover a new kind of
content to surface.

**Builds on:** The library (`library.LibraryEntry`, `services/library.ts`) for
the shelf mechanics, follows and notifications for following a list, and the
report menu (`ReportMenu`), so a list's title and notes can be reported like
any other user text.

**Open questions:** Whether lists can include catalogue books as well as Scribe
stories. A cap on list length.

**Status: landed (2026-11-27).** How it was built, and how the open questions
were answered:

- **Data:** a `lists` schema of its own: `ReadingList` (name, slug,
  description, `isPublic`, `hiddenAt`), `ListEntry` (story, optional note) and
  `ListFollower`. Routes under `/api/lists`; `services/reading-lists.ts`,
  shaped after broadcast channels, the other thing one person writes for others
  to follow. Deleting a list, a story or an account deletes the rows that
  depend on it (foreign keys cascade).
- **Both kinds of story.** A list takes any story a reader can find: a listed
  Scribe story or a catalogue book (both are `content.Story`), never a draft.
  A story later unlisted or taken down keeps its entry and is left out of
  every read (counts, covers, the list page), so it comes back if the story
  does. Catalogue entries link to `/book/:id`, Scribe stories to their page.
- **Caps:** 100 stories per list, 50 lists per reader, 20 new lists a day;
  80 characters for a name, 1,000 for a description, 500 for a note.
- **Public or private,** chosen when the list is made and changeable later.
  A private list is its owner's alone: anybody else gets the 404 a missing
  list gets, it cannot be followed, and its followers hear nothing while it
  stays private. Followers are kept, so making it public again brings them
  back.
- **Following and notifications.** Adding a story to a public list tells its
  followers (`LIST_ADDITION`, mutable in Settings), naming the story, never
  the curator's note. It is coalesced per list: a follower with an unread
  notification for that list is not told again, so a curator adding twenty
  stories in one sitting rings each bell once. An owner cannot follow their
  own list and is never notified about additions to it.
- **The owner hears about new followers** (`LIST_FOLLOW`, added 2026-11-27,
  mutable in Settings as "Followers of your lists"): "*name* followed your
  list *list*", linking to the list. A list gets no comments, ratings or
  analytics, so a follow is the only sign its owner has that anybody reads
  it; following a *person* is still not notified. Public lists only, and
  coalesced per list like additions: while the owner has an unread one for
  that list, more follows add nothing (the list page shows the count). Each
  follower is announced once per list, read or not, so unfollowing and
  following again cannot be used to ring the owner's bell. Hiding or
  deleting the list sweeps these with the additions.
- **Authors hear when their story is listed** (`STORY_ADDED_TO_LIST`, added
  2026-11-30, mutable in Settings as "Your stories on reading lists"):
  "*curator* added your story to *list*", with the story's title underneath
  and never the curator's note. Scribe stories only: a catalogue book's
  author is a record nobody signs in as. Public lists only, and not when the
  curator adds their own story; a list made public later does not announce
  what it already held. Coalesced per list (one unread at a time) and sent
  once per story per list, so removing a story and adding it back does not
  ring the author's bell again. An author who also follows the list gets
  this one, not the follower's `LIST_ADDITION` as well. Hiding or deleting
  the list sweeps these too.
- **Reporting.** A list is a report target (`READING_LIST`); the moderator
  reads its name, description and notes together, and hiding takes the list
  down whole for everybody, its owner included, and deletes the
  notifications that announced it. A suspension stops creating or editing a
  list and adding a story or a note; removing a story, deleting a list and
  following still work.
- **Where it shows:** *Reading Lists* in the sidebar (`/lists`: popular,
  recently updated, your lists, following); a list's page (`/lists/:slug`,
  open signed out, like a story's page), where the owner edits the list and
  writes notes in place; *Add to list* on every story and book page, which
  ticks the lists already holding it and can start a new one; a *Lists* tab
  on profiles (public lists, or all of them on your own); and a *Reading
  lists* rail on Discover with the most-followed lists that hold something.
- **Not done:** no manual ordering (entries are newest first), no search over
  lists, and no AI moderation of list text (names and notes are reviewed only
  when reported, as club and channel names are).

---

## 6. Paragraph comments

**What:** Public comments on one paragraph of a chapter. Hovering a paragraph
shows a comment marker beside it; a paragraph that already has comments always
shows its count. Clicking it opens the paragraph's conversation in a side panel
on the right.

**Why:** Chapter comments are about the whole chapter. Readers react to a
line, a twist or an image, and want to answer each other there. Unlike a
highlight's note, these are public.

**Builds on:** Story comments (`engagement.Comment`), so a paragraph comment
has replies, likes, reports, moderation, notifications and rate limits from the
start; and the anchoring highlights use (feature 1), so comments follow their
paragraph through an author's edits.

**Status: landed (2026-11-24).** How it was built:

- **A paragraph comment is a comment** with `paragraphStart` and
  `paragraphText` set: where the paragraph's line began in the chapter and the
  line itself, cut from the stored chapter by the server. Only threads carry
  them; a reply belongs to its thread.
- **A paragraph is one rendered line of prose**: a paragraph, list item or
  block quote; headings and attachments take no comments. The rules live twice,
  in `services/paragraph-comments.ts` (to check what is posted) and
  `lib/chapter-paragraphs.ts` (to find the blocks on the page), and a test on
  each side pins them to the same fixture, which the web test checks against
  the real renderer. The reader pairs blocks with lines by order, and shows no
  markers on a chapter where the two disagree.
- **Re-anchored on every read**: the stored line at its old place, else the
  identical line nearest it, else the most similar line (60% of words shared,
  five words or more), so a typo fix does not orphan a conversation. A thread
  whose paragraph was rewritten is kept and not shown, and comes back if the
  paragraph does.
- **Kept apart from the chapter's comments.** The comments at the end of a
  chapter and on the story page's Comments tab are about the chapter and the
  story; paragraph threads are left out of both lists and their counts.
- **API:** `GET /api/chapters/:id/paragraph-comments` returns the count per
  paragraph (threads plus replies), and `?comment=<id>` also says which
  paragraph that comment is on. `GET /api/stories/:id/comments?chapterId=&paragraph=`
  lists one paragraph's threads; `POST` the same route with `paragraph` starts
  one. Public reads, like the other comment lists; closed on chapters that are
  not public yet, beta reads included.
- **Links open the paragraph.** The author's and the replied-to reader's
  notifications, and the moderation queue, link to
  `/read/:slug/:n?comment=<thread>`, which opens that paragraph's panel and
  scrolls to it.
- **On screen:** with a mouse, a marker in the left margin on hover, or always
  with a count. On a touch screen every paragraph shows its marker, in a slim
  right gutter. Selecting text also offers *Comment*, which is the keyboard's
  way in.

**All reader panels moved to a side panel** at the same time. Explain,
Ask This Book, the highlights list, a highlight's note and beta feedback were
bottom sheets; they now open in one shell (`components/reader/ReaderPanel.tsx`),
one at a time. On a wide screen it docks on the right, below the top bar, and
the chapter slides left so the passage stays beside it; below 64rem it covers
the page and leads with a Back button. The listen player stays docked at the bottom and
steps aside while a panel is open. The panels now take the reading theme's
tokens, so their fields match a Sepia page when the app is in Night mode.

**Not done:** no paragraph comments on headings, no notification to the other
commenters on a paragraph, and no "most discussed paragraphs" for authors
(their analytics count paragraph comments with the rest).

---

## 7. Offline reading

**What:** A *Save for offline* button on a story's page and in the reader.
Scribe keeps the story's chapters inside the app, so the reader can open Scribe
and read them with no internet connection. It is not a file download: nothing
lands in the device's Downloads folder, and the copy can only be read in Scribe,
in the browser it was saved in. Saved stories appear on an *Offline* shelf in
My Library, with the space each one takes and a Remove button.

**Why:** Commutes, flights and patchy mobile data are where serialised fiction
gets read, and a reader without a connection cannot read on Scribe at all
today: the app does not even open.

**How:** Two standard browser features, and no new libraries:

- A **service worker** keeps a copy of the app's own files (`index.html` and
  the hashed scripts and styles from the Vite build), so Scribe opens without a
  connection. There is none today, so offline the browser shows its own error
  page.
- **IndexedDB** holds the saved stories: each story's details, its chapter
  list, and every chapter's text. Text is small; a 100,000-word novel is well
  under 1 MB.

**Builds on:**

- The reader loads through three calls in `data/stories-api.ts` (`getStory`,
  `getChapters`, `getChapter`). Each falls back to the saved copy when the
  network fails, so `ReaderPage.tsx` renders a saved chapter exactly as it
  renders a live one.
- Reading progress (`data/reading-api.ts`) is a character offset, not a scroll
  position, so a position saved offline can wait in a queue and be sent when
  the connection returns.
- `lib/tour-preview.ts`, which already marks chapter fetches the API must not
  count as reads (see below).
- My Library (`MyLibraryPage.tsx`) for the Offline shelf.

**What has to change, beyond storing the text:**

- **Saving must not count as reading.** `GET /stories/:slug/chapters/:number`
  records a chapter read (`recordChapterRead` in `routes/stories.ts`), so
  saving a 40-chapter story would add 40 reads to the author's analytics and
  the reader's streaks. Saving needs a fetch that records nothing (a header
  like the tour's, or one "whole story" endpoint). The read is then recorded
  when the reader opens the saved chapter, and sent once they are online.
- **Being offline must not sign the reader out.** `AuthProvider.tsx` rebuilds
  the session from the refresh cookie on every load and drops it if that
  fails, which offline it always does. It has to tell "no network" from "the
  session expired" and keep the last known user. My Library is behind sign-in,
  so without this the Offline shelf cannot be opened offline.
- **Online-only features say so.** Comments and paragraph comments, likes,
  ratings, highlights, quote cards, beta feedback, Explain and Ask This Book
  all need the server; offline they are hidden or disabled, with a short
  "You're offline" note. Listen mode keeps working with the device's own
  voices; network voices (Chrome's "Google" voices, `localService: false`) do
  not, so the voice list leaves them out while offline.
- **Copies stay current.** When the connection returns, each saved story
  checks for new and edited chapters and fetches them, so an ongoing story
  stays up to date without being saved again. The chapter list does not carry
  an edit time today; `content.Chapter.updatedAt` exists in the database and
  would need to be returned with each chapter.
- **The author stays in control.** Only chapters the reader may read are saved.
  If the author unpublishes the story or a chapter, a moderator takes it down,
  or a beta link is turned off, the next check deletes the saved copy. As with
  quote cards, this is a rule the app honours, not a lock: the text sits in the
  reader's browser storage, where a determined person can read it. It is not
  copy protection.
- **Shared devices.** Signing out deletes every story saved under that account.
- **Storage the browser keeps.** The app asks for persistent storage
  (`navigator.storage.persist()`), so the browser does not clear saved stories
  when the device runs low on space. Safari on iPhone and iPad can delete a
  website's stored data after seven days of browser use without a visit; a web
  app added to the Home Screen is exempt. Offline reading on iOS therefore works
  best installed, which needs a web app manifest (name, icons) as well.
- **Releases reach readers.** The service worker file must be served uncached,
  both by the Render static site (`render.yaml`) and by the Docker image
  (`apps/web/nginx.conf`). Otherwise a new release never replaces the copy of
  the app on readers' devices.

**Open questions:**

- Text only, or chapter images, audio and video (`ChapterMedia`) too? Images
  are usually small; audio and video can be large and would need a size
  warning.
- Whether beta readers can save unpublished chapters, or offline is for
  published chapters only.
- How long a copy lasts without a connection: indefinitely, or re-checked after
  (say) 30 days, so a takedown reaches readers who never reconnect.
- A cap on saved stories per device.
- Whether signed-out readers can save stories, or it is for accounts only. Tying
  each copy to an account is simpler, because signing out clears it.

**Status: landed (2026-11-27).** How it was built, and how the open questions
were answered:

- **Where:** *Save for offline* on a story's page and as an icon in the
  reader's top bar (`components/offline/SaveOfflineButton.tsx`), showing
  "Saving 3 of 12" while it works and "Saved offline" after; tapping a saved
  story's button offers to remove the copy. My Library has an **Offline** tab
  (`OfflineShelf`): each saved story with its chapter count, size and save
  date, *Continue · Ch. N* from the place kept on this device, and Remove.
  The tab is read from the device, so it opens with no connection, and the
  page opens on it when the browser is offline. A banner across the app says
  "You're offline" and links to it.
- **Storage:** IndexedDB (`lib/offline-db.ts`), three stores: `stories` (the
  story's details, the saved chapter list, sizes, when it was saved and last
  checked, the reader's place), `chapters` (one row per chapter's text) and
  `pending` (what still has to reach the server). Every row carries the
  account that saved it. `lib/offline.ts` holds the rules; its tests run
  against an in-memory store, since jsdom has no IndexedDB.
- **Reading offline:** `getStory`, `getChapters` and `getChapter` in
  `data/stories-api.ts` go through `withSavedCopy`. With the browser offline
  the copy is read first and the network not tried. Otherwise the network
  is, and the copy answers only when a request never reached the server; a
  404 or a 500 is the server's answer and stands. A chapter from the copy
  takes its number, title and neighbours from the saved list, so a renumbered
  chapter still pages correctly. The reader marks it "Offline copy".
- **The app opens offline:** a service worker (`apps/web/sw/service-worker.js`)
  keeps every file of the build. A small Vite plugin (`serviceWorker()` in
  `vite.config.ts`) writes `dist/sw.js` after each build with the list of
  files and a hash of them as its version, so each release is a new worker.
  Pages are network-first with a 5-second limit, then the saved `index.html`,
  so an online reader always gets the latest release. Built files come from
  the saved copy, Google Fonts are kept for offline use, and the API and
  uploads are never touched. Production builds only; the dev server has no
  worker. `sw.js` is served `no-cache` by nginx and by the Render static site
  (`render.yaml`, and the dashboard step in `docs/DEPLOYMENT.md`).
- **Saving is not reading.** Saving and later checks send `X-Scribe-Offline`
  (`OFFLINE_SAVE_HEADER` in `routes/stories.ts`), so they record no story view
  and no chapter read. Opening a saved chapter queues its read, and
  `POST /api/reading/reads` (up to 50 chapter ids, only chapters the reader
  may still read) records them once the reader is online. A read counts on the
  day it arrives, not the day it happened; it is still one per reader, chapter
  and day, so a queue sent twice adds nothing. The reader's place is kept on
  the device as they read. If it cannot be sent, it is queued and the latest
  one is sent later. `OfflineSync` flushes the queue on every load and each
  time the connection returns.
- **Being offline no longer signs the reader out.** The session refresh only
  treats the API saying no (a 401) as "no session". A refresh that never
  reached the API, timed out or got a 5xx is thrown instead
  (`requestRefresh` in `data/auth-api.ts`), so `AuthProvider` keeps the cached
  session and the next request tries again. This also stopped a sleeping API,
  which takes longer to wake than the client's 15-second timeout, from signing
  readers out on a cold load.
- **Copies stay current:** chapters now carry `updatedAt` from the API. On
  load (for copies not checked in the last hour) and when the connection
  returns (not in the last five minutes), each saved story is checked, one at
  a time. New and edited chapters are fetched, and chapters no longer
  published are deleted. A story that is gone (404: unpublished, unlisted or
  taken down) or has no published chapters left is deleted, and a toast says
  which.
- **Online-only features say so.** In the reader, offline or on a copy:
  comments, likes, reports, highlights and notes, quote cards, paragraph
  comments, Explain, Ask This Book, the recap card and beta feedback are left
  out. A note where the reactions would be says they come back on
  reconnecting, and adds that pictures, audio and video are not saved when
  the chapter has any. Listen mode keeps working; while offline its voice list
  leaves out network voices (`localService: false`) and falls back to a
  local one.
- **Installable:** a web app manifest (`public/manifest.webmanifest`) with
  PNG icons drawn from the favicon (192, 512, a maskable 512, and a 180
  `apple-touch-icon`), so Scribe can be added to a Home Screen. The shelf tells
  iPhone and iPad readers why that matters. The first save also asks the
  browser for persistent storage, and the shelf notes when it was refused.

**The open questions, answered:**

- **Text only.** Chapter images, audio and video are not saved. Offline they
  fail to load like any picture, and the reader says so.
- **Published chapters of listed stories only.** A beta reader saves what
  everybody can read. Drafts, scheduled chapters and beta previews are never
  saved, and catalogue books have no chapters to save.
- **30 days.** A copy not checked against the server for 30 days will not open
  until it is checked again (the shelf flags it). So a take-down reaches
  readers who never reconnect, without deleting their copy.
- **20 stories** per account on a device. A long novel is under 1 MB, so the
  cap keeps the refresh check bounded rather than saving space.
- **Accounts only.** Each copy belongs to the account that saved it, and
  signing out (or deleting the account) deletes that account's copies and
  queue, leaving another account's in the same browser alone.

**Not done:** no offline highlights or notes (they still need the server), no
saving of chapter media, no "save next chapters automatically" for an ongoing
story beyond the checks above, and no way to see or remove another account's
copies left in a shared browser except by signing in as it. A determined
person can read the copies in browser storage. This is a rule the app
honours, not copy protection, as with quote cards.
