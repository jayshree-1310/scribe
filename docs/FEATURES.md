# Scribe — Features in full

The README has the short version.

## 📖 Readers

- Browse and discover stories and catalogue books, filtered by genre
- Read stories chapter by chapter, signed out too when somebody shares a link,
  with a choice of page (Paper, Sepia, Night or matching the app) and text size
- Shelve stories in a personal library with a status per shelf item
- Resume where you stopped, with a reading streak counted across days
- **Highlights and margin notes** — mark a passage, add a private note, and
  jump back to any highlight from a list grouped by chapter
- **Quote cards** — turn a highlight into a shareable image (square, 9:16 for
  stories, or 1.91:1 for a link preview) of the passage over
  the story's cover (never with your note on it); authors can switch this off
  for their story; the image can be downloaded, shared or copied to the
  clipboard, and the link shared with a card opens the chapter at that
  passage
- **Link previews** — a story's Share button and a quote card's link give an
  address that shows the title, author, description and cover in chat apps and
  on social sites, then opens the story or chapter. The address in the browser's
  own bar has no story preview
- **Paragraph comments** — a public thread beside any paragraph or heading, opened from a
  marker in the margin and read in a side panel next to the text; everyone already in a thread is
  notified when somebody replies to it
- **Listen mode** — the browser reads the chapter aloud and marks the paragraph
  being read (and the word, for voices that report words), with a choice of voice
  and speed, and lock-screen and media-key controls
- **Page turns** — changing chapter swings the old page over like a book page
  (a cross-fade with reduced motion); the next chapter is fetched ahead for
  signed-in readers so the turn never waits
- **Pages mode** — a Scroll | Pages setting lays the chapter out as book pages (a
  two-page spread on a wide screen) that turn on a tap, swipe or key, and keep
  your place across font size, width and layout changes; on touch screens the
  page follows your finger as you drag
- **Reading lists** — curated lists, public or private, with a note per story;
  put a list's stories in your own order (newest first by default); follow
  other readers' lists, search them by name, note or story title, browse them
  on Discover and on profiles
- **Offline reading** — save up to 20 stories to a device and read them with no
  connection, pictures, audio and video included; reading progress, chapter reads, and the highlights and notes you
  make offline sync when you are back online, new chapters of a saved ongoing
  story are saved automatically, a shared browser's other accounts' copies can be
  cleared from the shelf, and the app can be installed from the browser
- **Beta reading** — open an author's invite link to read their drafts before
  they are published and send them private feedback on a passage
- **Colour themes** — Violet, Forest, Ocean or Amber, each recolouring the
  whole page (Forest gives a green page, Ocean a blue one), in light and dark
  alike, picked in Settings → Appearance
- **Light and dark** — switching wipes the new theme across the page in a
  circle from the button you pressed
- **Liquid heart** — liking a chapter fills its heart like a glass, with a
  splash; comment hearts fill and pop
- **Search** — widens while you type on desktop; on phones it folds into an
  icon and opens across the top bar
- **Seasonal themes** — Lunar New Year, Eid (al-Fitr and al-Adha), Halloween, Diwali, Christmas and
  New Year, each offered in the same picker only for a few days around its
  date, and on only if you pick one; it lasts until its last day. A banner
  says when one is ready ("The Diwali theme is here, until 10 November"),
  with **Try it** and **Not now**, once per festival. Christmas is crimson on
  burgundy, with falling snow, lights along the top bar, a snowman and
  presents, and Santa hats; New Year is gold on midnight navy, with
  fireworks, gold confetti and a glowing "Happy New Year!"; Halloween has
  bats, a drifting ghost and jack-o'-lanterns; Diwali has diyas, rangoli and
  rising sky lanterns; Lunar New Year has red lanterns and falling plum
  blossom; Eid has a crescent moon, stars and lanterns. Never in the reader
  or the editor. An administrator can switch a festival off or on without a deploy
  (`pnpm --filter api seasons:ops off <season>`, or `PUT /api/seasons/switches`).
  While a festival is on, Discover also shows a seasonal shelf
  of stories of a fitting genre ("Spooky reads"), linked from the logo's mark
- **Birthday theme** — add your birthday (day and month, private) in
  Settings → Account, and for the week up to it Scribe dresses up for you:
  balloons, a cake, a party hat on the logo, "Happy birthday, {name}" and
  confetti on the day. The only theme that comes on by itself; pick any
  colour to end it for the year
- Related-title suggestions, and a personalised rail ranked server-side from
  your genres, shelves, history, ratings and follows — which answers trending,
  and says so, before you have given it anything to rank on
- Pick your genres at signup in a resumable onboarding flow, and change them
  later in settings
- Comment on stories and chapters, reply one level deep, and rate what you read
- Follow authors, see public profiles, and join book clubs and broadcast
  channels
- Enter writing challenges and appear on their leaderboards
- A notification bell and page for replies and comments on your stories,
  channel posts, club threads, new stories and chapters from authors you
  follow, badges and level-ups, beta feedback, activity on reading lists
  (yours followed, a followed one updated, your story added to one) and
  moderation outcomes — with a per-type mute
  that stops the row being written rather than hiding it afterwards
- Earn badges and a reader level from what you actually read, comment on and
  rate — awarded server-side, visible on your own profile and on other people's
- Ask **Scribble**, a conversational concierge, for something to read — see
  below
- **AI while reading** — Ask This Book answers questions from the story's own
  text, only up to where you have read, with citations and a saved
  conversation; Explain this passage; a recap of the chapter before; "the
  story so far"; and Search by meaning on Discover

## ✍️ Authors

- Author mode — writing options are hidden from readers who did not choose to
  write; they turn it on in Settings → Account
- Create and manage stories, with genres, cover and description
- A large still cover is made smaller in the browser before it is uploaded, so pages
  load faster and chat apps can show it in a link preview
- Write chapters in a markdown editor with live preview and autosave
- **Version history** — earlier versions of a chapter are kept while the author
  writes; compare one with the current text and restore it from the chapter's
  menu. A restore can be undone the same way
- Reorder chapters; publish or unpublish either a story or a single chapter
- **Schedule a chapter** to publish itself at a set time; readers see a
  countdown and are notified when it goes live
- Attach images, audio and video to a chapter
- **Beta readers** — share a private invite link to a story, see feedback
  grouped by chapter, reply to a note, and remove a reader at any time
- A studio dashboard and an analytics view on real traffic: views, chapter
  reads, distinct readers, a per-day series over 7, 30 or 90 days, and the
  most highlighted passages (counts only, never who)
- **AI writing tools** — a writing assistant in the editor (improve, shorten,
  dialogue, pacing and more), the Idea Studio for premises and plot twists, a
  story bible of characters, relationships, places and events read from the
  chapters with evidence, a continuity checker that warns about contradictions, and an
  editor assistant that proposes edits the author accepts or rejects

## 💻 Desktop app

- Mac, Windows and Linux installers from the `/download` page (version 0.1.0;
  so far tried on Linux only)
- The live web app in its own window, with its own title bar and menu, and the
  window's size and place remembered
- Google sign-in through your normal browser, which hands you back to the app
- Updates delivered through GitHub Releases

## 🛡️ Moderation and administration

- Report a comment, thread, post, story, chapter, profile, club, channel or
  reading list, or an answer written by AI
- Block somebody from their profile, or from the menu on their comment, club
  thread or reply: their words and notifications disappear for you, and they
  cannot follow you or comment on your stories. Beta feedback already
  sent stays. Settings → Privacy lists blocked accounts
- New comments, club and channel posts, and public reading lists are screened
  by an AI moderator; anything it flags goes to the same queue as reader
  reports, for a person to decide
- Moderators work the queue at `/moderation`: hide content, suspend an
  account, reinstate it — the author and the reporters are told the outcome
- An AI spend view (`/admin/ai-spend`) with token use, cost and latency per
  feature

## 🤖 Scribble, the discovery concierge

Scribble turns a sentence — "something short and funny", "more like that but
kinder" — into catalogue filters, runs them against Postgres, and writes one
line about each row that came back.

**The model never produces a book.** It does two narrow jobs, routing and
narrating; title, author, description and URL are copied off the row and never
pass through a completion. A model asked to _recommend_ books invents titles
that do not exist, by authors who did not write them, at URLs that 404 — and
does it most confidently when the catalogue is small. Splitting the work this
way makes that class of failure structurally impossible rather than something
to prompt against.

Two routes, deliberately different contracts: a plain JSON one that retries
transient provider failures, and an SSE one that does not, because a stream
already half-written cannot be replayed. The stream sends the retrieved cards
as soon as Postgres answers — measured at 5.5s against `llama3.2:3b`, against
97s for the finished reply — which is the whole argument for streaming it.

Everything is generated behind `requireUser` and a per-user rate limit, the
model output is validated with Zod before it reaches the UI, and the generated
sentences are labelled as generated.

[How Scribble works](SCRIBBLE.md) follows one
question from the chat box to the answer, stage by stage.

## 🔐 Authentication & authorization

- Email/password signup and login, with Argon2id password hashing
- Google sign-in (ID-token verification against a shared OAuth client id)
- Optional two-step sign-in with an authenticator app and one-time recovery
  codes, for password and Google sign-in alike; `pnpm --filter api 2fa:reset
<email>` for somebody who has lost both
- Short-lived JWT access tokens; refresh tokens rotated and tracked in Redis,
  so a stolen refresh token can be revoked
- `logout` and `logout-all` (every session for the user)
- Password reset by emailed one-time token, password change for a signed-in
  caller, and `set-password` for an account that has only ever used Google
- Email verification, with the same one-time-token machinery
- Account deletion
- Per-IP _and_ per-address rate limiting on the auth routes: the first stops a
  script walking a list of addresses, the second stops anyone using Scribe to
  flood one person's inbox
- Ownership checks on every authoring mutation

## 🛡️ Platform

- Every `query` / `body` / `params` validated with Zod before it reaches logic
- Centralized `HttpError` with a closed `ErrorCode` union, one error handler
- Structured request logging (pino), `helmet`, configurable CORS
- Cursor/offset pagination, search and filtering on the list endpoints
- File storage behind one narrow interface with two backends — the local
  filesystem when nothing is configured, any S3-compatible object store when
  `S3_BUCKET` is set — and content sniffed from the bytes rather than trusted
  from the declared MIME type
- Large uploads streamed rather than buffered, so a video never becomes
  process memory
- SQL migrations checked into the repo
- Integration tests against a real database
- Fully dockerized development environment
