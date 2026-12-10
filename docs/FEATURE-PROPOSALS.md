# Scribe — Feature proposals

New features proposed for Scribe. Section 3 is decided and being built (see
its status line); the others are not built yet. Each proposal
says what the feature is, why it is worth doing, how it would work, what it
builds on, and the questions to settle before starting. Each one has an entry
in `docs/ISSUES.md`: under "Decisions needed" until it is decided, and as open
items once it is being built.

| # | Feature                                          | Issue | Needs AI           | When                                      |
| - | ------------------------------------------------ | ----- | ------------------ | ----------------------------------------- |
| 1 | [Chapter predictions](#1-chapter-predictions)    | I-53  | Phase 2 only       | Any time                                  |
| 2 | [Year in Reading](#2-year-in-reading)            | I-68  | Phase 2, optional  | Live by about 20 December, or wait a year |
| 3 | [Colour and seasonal themes](#3-colour-and-seasonal-themes) | I-69 | No      | Colour themes any time; seasons by date   |

**Suggested order: 2, then 3, then 1.** Year in Reading is only worth showing
in December and January, and the data it needs is already there. Colour themes
are useful at any time, and the Christmas season only matters if it is live
before Christmas. Chapter predictions has no deadline. If only one of 2 and 3
can be done before the holidays, do Year in Reading.

---

## 1. Chapter predictions

### What

When an author schedules the next chapter, readers who are caught up can write
a short **sealed prediction** of what happens in it. Nobody can read a
prediction while it is sealed: not other readers, and not the author. The
reader who wrote it can change or withdraw it until the chapter goes live.

When the chapter is released, the predictions open. At the end of the new
chapter, each reader sees what they predicted, followed by everybody else's.
The author sees the predictions grouped into themes ("41 readers expected Mara
to betray the crew") and can mark the ones that got it right as **Called it**.
The reader is told, and a badge counts it.

### Why

- **The wait between chapters is dead time today.** Scheduled chapters show a
  countdown on the story page, but there is nothing to do with it. A
  prediction gives a caught-up reader something to do during the wait, and a
  reason to come back the moment the chapter lands: to see whether they were
  right.
- **Authors get feedback that nothing else on Scribe gives them: what readers
  expected before they read the chapter.** Comments, likes and highlights all
  come after reading. If 80% of predictions name the twist, the foreshadowing
  was too heavy. If nobody comes close, the author can judge whether that is
  the surprise they wanted or a jump readers will not follow.
- **It suits serial fiction.** Speculating between instalments is already how
  readers of serials talk to each other. Sealing the guesses is what makes it
  a game rather than a comment thread: nobody can copy the most popular theory,
  and the reveal happens for everyone at the same time.
- **Comments cannot do this.** A comment is public as soon as it is posted, so
  a theory thread fills up with whichever guess came first, and a guess
  written after the release cannot be told from one written before.

### For readers

1. A reader finishes the latest published chapter of a story whose next
   chapter is scheduled. Below the chapter's footer, a card says *"Chapter 13
   arrives Friday at 18:00. What do you think happens?"* with a text box
   (500 characters) and **Seal prediction**. The reader page does not show
   the next release today; the story page does, from `nextReleaseOf` in
   `services/stories.ts`.
2. After sealing, the card reads *"Sealed. 41 other readers have predicted
   too. You can change it until Friday at 18:00."* The story page's countdown
   line gains the same count ("· 42 predictions sealed"). Before the release
   the only public number is the count.
3. When chapter 13 is released, readers who started the story are already
   told by the `NEW_CHAPTER` notification. For a reader who predicted, that
   notification reads *"Chapter 13 is out. See how your prediction held up."*
   This is not a second notification.
4. At the end of chapter 13 (never above it, because a correct prediction
   reveals what happens) the reader sees their own prediction, then
   **Predictions for this chapter**: the ones marked Called it first, then the
   rest, newest first, in the existing side panel (`ReaderPanel`).

### For authors

- Before the release, the author sees only the count, like everyone else
  (open question 1 below).
- After the release, the story view of Author analytics gets a
  **What readers expected** section for each chapter that had predictions:
  the themes with their counts, two example predictions under each theme, and
  the full list.
- The author can mark one prediction, or a whole theme, as **Called it**. Each
  reader marked gets a notification (*"The author says you called chapter
  13"*), and the mark shows on the prediction for everyone.

### Who can predict

A signed-in reader whose reading progress has reached the latest published
chapter, **except**:

- the story's author;
- the story's **beta readers**, who can already read the scheduled draft
  (`beta.Reader`, see `StoryAccess` in `services/stories.ts`);
- a suspended account, which cannot write comments either.

One prediction per reader per chapter.

### Rules

**There is no status column. Whether predictions are open, sealed or revealed
comes from the chapter.** This is the same rule `challenges.WritingChallenge`
follows:

| The target chapter                       | Predictions                              |
| ---------------------------------------- | ---------------------------------------- |
| has `scheduledAt`, no `publishedAt`      | Open: can be written, edited, withdrawn. |
| has neither (the schedule was cleared)   | Sealed: kept, no new ones, none shown.   |
| has `publishedAt`                        | Revealed: read-only, shown at its end.   |
| is hidden by a moderator, or unpublished | Not shown, like the chapter itself.      |

The edge cases follow from the table, so none of them needs code of its own:

- **The author publishes by hand before the scheduled time.** The predictions
  are revealed at that moment, which is when the chapter goes live.
- **The release is skipped** (`releaseDueChapters` in `services/authoring.ts`
  drops the schedule when the chapter is empty or the author is suspended).
  The predictions stay sealed until the chapter is published.
- **The author reschedules.** The window simply moves.
- **The chapters are reordered.** Nothing changes, because a prediction
  points at a chapter id, not a chapter number.

**Moderation.** Prediction text is written by readers and becomes public, so
it goes through the same automated check as a comment (`moderate()` in
`services/ai/moderation.ts`) when it is written, while it is still sealed.
Readers can report it once it is revealed. That needs a new `ReportTarget`
value, `PREDICTION`, which is a migration. Moderators can read sealed
predictions, because the queue has to show what was reported.

**Notifications never quote the prediction**, the same choice `BETA_FEEDBACK`
makes, so a hidden or deleted prediction leaves no copy behind.

**Deleting the chapter, the story or the account deletes the predictions**
(foreign keys cascade), as with highlights.

### Data and API

One table, in `engagement` beside `Highlight` and `Comment`:

```prisma
/// A reader's sealed guess at a chapter that was scheduled but not yet
/// published when they wrote it. Whether it is open, sealed or revealed is
/// read from the chapter; see docs/FEATURE-PROPOSALS.md.
model Prediction {
  id        String    @id @default(uuid())
  userId    String
  storyId   String
  /// The chapter being predicted, not the one the reader had just finished.
  chapterId String
  body      String
  /// When the author marked it as right, or null.
  calledAt  DateTime?
  hiddenAt  DateTime?
  createdAt DateTime  @default(now())
  updatedAt DateTime  @default(now())

  user    auth.User       @relation(fields: [userId], references: [id], onDelete: Cascade)
  story   content.Story   @relation(fields: [storyId], references: [id], onDelete: Cascade)
  chapter content.Chapter @relation(fields: [chapterId], references: [id], onDelete: Cascade)

  /// One per reader per chapter; writing again replaces it.
  @@unique([chapterId, userId])
  @@index([storyId])
  /// A reader's own predictions, for the badge metric and account deletion.
  @@index([userId])
}
```

Routes in a new `routes/predictions.ts`, with the logic in
`services/predictions.ts`:

| Route                                                   | Who                   | Does |
| ------------------------------------------------------- | --------------------- | ---- |
| `GET /api/predictions/:slug/next`                       | anyone                | The open window: chapter number, closing time, count, and the caller's own prediction if signed in. 404 when the next chapter is not scheduled. |
| `PUT /api/predictions/:slug/next`                       | eligible reader       | Write or replace the caller's prediction. |
| `DELETE /api/predictions/:slug/next`                    | its writer            | Withdraw it while it is open. |
| `GET /api/predictions/:slug/chapters/:number`           | can read that chapter | The revealed predictions, paged, Called it first. |
| `PUT` / `DELETE /api/predictions/:id/called`            | the author            | Mark or unmark Called it. |
| `GET /api/ai/predictions/:slug/chapters/:number/themes` | the author            | The themes (phase 2, below). |

The server works out which chapter `next` means. A client never names the
target chapter, so it cannot aim a prediction at a chapter that is already
out.

**Badges.** Two rows in `BADGES` (`services/gamification.ts`) on a new metric,
`predictionsCalled`: **Called it** (1, bronze) and **Oracle** (10, gold).
Making predictions earns nothing by itself. Otherwise the badge would reward
volume, and the predictions would read like spam.

### The AI part: themes for the author (phase 2)

The author's grouping is the only part that uses a model, and phase 1 ships
without it. Until it lands, and whenever the model is unavailable, the author
gets the plain list.

It follows Scribble's rule: **the model never produces a number and never
decides which theme a prediction belongs to.**

1. Each prediction is embedded with the existing embedder (`aiEmbedder()`,
   the same 768-dimension space as search), off the request path through
   `ai/jobs.ts`.
2. The predictions are clustered **in code** by cosine similarity. Cluster
   membership, and therefore every count, comes from this step.
3. One structured call per cluster asks the model only for a short label
   (at most eight words), given a sample of that cluster's predictions. The
   label is validated with Zod and marked as generated in the UI.
4. The result is cached through `ai/result-cache.ts`, keyed on the chapter
   and a hash of the prediction ids and their `updatedAt`, so it is computed
   once per chapter unless predictions change.

The call is charged to the author's daily budget
(`assertWithinDailyBudget`), like the other author tools, and can be switched
off with its own switch (`predictions.themes` in `ai/switches.ts`). Themes are
shown to the author only. A generated sentence summing up what other readers
think is not something to show readers without more thought.

### Scope

**Phase 1, no AI.** The table and migration, the routes, the reader card at
the end of the latest chapter, the reveal at the end of the target chapter,
the count on the story page, Called it for the author (one prediction at a
time) with its notification, the two badges, moderation and reporting. The
size is about the same as beta readers: one table, one service, three or four
UI pieces.

**Phase 2.** Themes and marking a whole theme as Called it.

**Not planned:** predictions on stories with no scheduled chapter (there is no
deadline to seal against), replies to predictions (that is what comments are
for), and showing predictions on profiles (each one is a spoiler for a
chapter the visitor may not have read). A profile can show the number of
predictions called.

### How we would know it works

All of these can be measured from rows Scribe already writes:

- **Return at release.** Of the readers who predicted, how many open the
  chapter (`engagement.ChapterRead`) within 48 hours of its `publishedAt`,
  compared with caught-up readers who did not predict.
- **Uptake.** Predictions per scheduled chapter, divided by the readers who
  were caught up when it was scheduled.
- **Author use.** The share of revealed chapters on which the author marked
  at least one Called it.

### Open questions

1. **Should the author see predictions before the release?** The proposal says
   no: sealed means sealed for everyone, which is easy to explain. The case
   for yes is that it is the most useful signal an author could get. But the
   chapter is already written, and readers may write differently if they know
   the author is reading. A middle option is to show the author the themes
   (counts only, no text) before the release.
2. **Should other readers be able to react to a revealed prediction** (a like,
   using the pair-as-key shape `CommentLike` has)? It is cheap, but it brings
   back the popularity contest that sealing avoids. Phase 1 leaves it out.
3. **Anonymous predictions?** Predictions are public under the reader's name
   once revealed, like comments. Some readers would guess more boldly without
   their name attached.
4. **Unscheduled ongoing stories.** Many authors never schedule. One option is
   to open predictions on any ongoing story, with "when the next chapter
   comes out" as the deadline. It is more reach, but there is no countdown to
   build the anticipation around.

---

## 2. Year in Reading

### What

At the end of December, every reader gets a private recap of their year on
Scribe. It is a short run of cards, each with one number and one line about
it:

- chapters read, and stories started and finished;
- their top three genres, and the author they read most;
- their longest reading streak of the year, and their busiest month;
- a calendar of the days they read;
- how many passages they highlighted, with one highlight they choose shown
  as a quote card;
- badges earned, comments written, reading lists made, and clubs joined.

The last card is a summary the reader can save as an image and share.

Authors get extra cards after the reader's: chapters and words published,
chapter reads and readers reached, new followers, their most highlighted
passage, and how many reading lists their stories were added to.

### Why

- **It is December.** A yearly recap is one of the few things people share
  from an app without being asked. Every shared image carries the Scribe name
  to people who have never heard of it.
- **No new tracking.** Every number comes from rows Scribe already writes.
- **It gives readers a reason to open the app over the holidays**, and it
  ends with something to read next.
- **Authors get their year's analytics as something to celebrate** rather
  than a chart to study.

### What the data can and cannot say

This section sets what the recap is allowed to claim. A recap that is wrong
about someone's own year is worse than no recap.

- **2026 is a partial year.** Chapter reads have been recorded since the
  `20260915T1011_add_story_view_and_chapter_read_events` migration, and
  production started later still. So the 2026 recap is titled "Your 2026 on
  Scribe" and says when it starts counting (the reader's first read, or
  15 September at the earliest). It never presents a few months as a year.
  2027 will be the first full year.
- **"Read" means "opened"**, which is the compromise author analytics and the
  badges already make (`metricsFor` in `services/gamification.ts` counts
  `chaptersRead` from the same table). Using the same definition means the
  recap matches the badges page.
- **Not shown, because Scribe does not know them:** words read (a chapter
  opened and abandoned would count in full), time spent reading, and the time
  of day people read. The recap does not estimate any of these.
- **Stories finished** means a reading position of 100% last saved during the
  year, or a shelf entry set to Finished during the year. Both are
  approximations, so the card says "finished", not "finished on".
- **Days are UTC days**, the same boundary as `ChapterRead.day` and the
  reading streak.
- **The longest streak of the year** is worked out from the distinct days in
  `ChapterRead` (a "gaps and islands" query). The stored streak can't be used
  because it only knows the current run and the all-time record.
- **Author figures use the definitions in `services/analytics.ts`**, so the
  recap and the analytics page never disagree. One caveat carries over: a
  signed-out reader's `visitorKey` is re-salted every day, so a year-long count
  of distinct visitors counts a signed-out reader once for each day they came
  back. The author's headline is therefore **chapter reads** (an exact count of
  events), followed by **readers with an account** (an exact distinct count).
- **Content that has since gone** is still counted, because the reading did
  happen. But stories a moderator hid or an author deleted are never named on
  a card.

### How it works

- **Where:** a page at `/year/2026`, for signed-in readers only. A banner on
  Home links to it from 15 December to 31 January, and so does the account
  menu. On a phone it is one card per screen, moved by tap or swipe; on a wide
  screen it is one scrolling page. Arrow keys work, there is a Skip, and
  `prefers-reduced-motion` turns the transitions off.
- **Empty cards are left out.** A reader with no highlights gets no highlight
  card. A reader who opened fewer than three chapters in the year gets no
  recap; they get "Your year on Scribe starts here" and the recommendations
  rail instead.
- **API:** `GET /api/me/year/:year` returns one object with a section per
  card. The work is in `services/year-in-reading.ts`: one query per section,
  each bounded by `userId` and the year's day range, using the indexes on
  `userId` that the event tables already have.
- **Caching and freezing:** during December the result is cached for an hour
  per reader. On the first request after the year ends, it is stored in a new
  `gamification.YearRecap` row (`userId`, `year`, the JSON, `createdAt`) and
  never recomputed. A finished year then reads the same in March as it did on
  1 January, and later pruning of old events (I-36) cannot change it.
- **The highlight card** uses the quote-card drawing in `lib/quote-card.ts`
  and honours the story's `quoteCards` switch. If the author turned quote
  cards off, the card names the story and does not show the passage. The
  reader chooses which highlight to show (by default, their most recent).
  Highlights are private, so there is no "most popular" to pick from.
- **The share image** is drawn in the browser with `<canvas>`, the same way a
  quote card is, at 1:1. Nothing is uploaded. Before saving, the reader can
  untick any card they would rather leave out. The image never contains a
  note, a private reading list, or anything that was not on the reader's
  screen.
- **Private by default.** No public URL in phase 1, and nobody else is told.
- **No notification in phase 1.** Telling every reader would need a new
  `NotificationType` (a migration, a resolver and a mute). The Home banner
  reaches everyone who opens the app, which is the only time they could look
  at the recap anyway.

### The AI part (phase 2, optional)

One generated sentence on the first card, describing the reader's year in
words: *"A year of slow-burn fantasy, with a detour into cosy mysteries in
the autumn."* The model is given the facts the recap has already computed
(top genres by month, the busiest month, the streak) and writes one sentence.
It follows Scribble's rule: **the reply is rejected if it contains a digit**,
so any number on the page comes from the recap's own query results. The
sentence is labelled as generated, cached with the recap, and frozen with it.
The recap is complete without it.

### Scope

- **Phase 1 (this December):** the endpoint, the page, the reader's cards,
  the 1:1 share image, the Home banner, and the January freeze.
- **Phase 1b:** the author's cards.
- **Phase 2:** the generated sentence; a 9:16 share image (I-13 asks for the
  same size for quote cards, so build it once for both); a public recap link
  if open question 1 says yes; Called it counts once chapter predictions
  exists.

**The deadline is real.** To be worth doing this year, the recap has to be
live by about 20 December. If it would land after mid-January, it is better
to hold it for December 2027, when there is a full year of data.

### Open questions

1. **A public recap page that can be linked?** Opt-in, one per year, showing
   only the cards the reader chose. It shares better than an image, but it
   is a new public surface that says what somebody read.
2. **Signed-out readers in the author's recap?** The proposal counts them
   only as chapter reads, as explained above. The alternative is the same
   "readers" figure the analytics page shows, with its caveat.
3. **Should 2026 go ahead with only a few months of data?** The proposal says
   yes, framed honestly as "your 2026 on Scribe". Waiting for 2027 would give
   the first full year, but there would be no recap for the people using
   Scribe now.

---

## 3. Colour and seasonal themes

**Status, 2026-12-07: decided, with the answers suggested under Open
questions.** Built so far: the season machinery, Christmas, New Year and the
colour themes; on 2026-12-10 also Halloween, Diwali, Lunar New Year and Eid
(I-72; Eid al-Fitr only, Eid al-Adha is I-82) and the notice when a theme is
ready (I-77). On 2026-12-07 the colour themes became whole-page (each one
recolours the page, the sidebar and the cards, not only the buttons), and the
seasons joined them in the same picker, marked *Seasonal theme*. Still to do,
tracked in `docs/ISSUES.md`: the seasonal shelf (I-73), the admin switch
(I-74) and Eid al-Adha (I-82).

**Changed on 2026-12-09 (I-76, I-78).** Seasons no longer come on by
themselves: each is offered in the Colour picker around its dates and shows
only if the reader picks it, until its last day. The one theme that comes on
by itself is the reader's own birthday week, from a private birthday on the
account. Where this section still says "on by default" or "off switch", the
2026-12-09 rules win; open question 2 is answered below.

### What

Two related features.

**Colour themes.** Settings → Appearance offers Light, Dark and System today.
Beside that choice there would be a second one, the colour theme, with four
options: **Violet** (today's colours, still the default), **Forest** (green),
**Ocean** (blue) and **Amber** (warm orange). Each works in both light and
dark, so there are eight palettes in all.

**Seasonal themes.** For a few days around a festival, Scribe dresses up. The
colours change, and a few small animated decorations appear in the app's
frame:

| Season          | Colours                  | Decorations                                                                 |
| --------------- | ------------------------ | --------------------------------------------------------------------------- |
| Halloween       | Pumpkin orange, deep purple | A ghost that drifts across the top bar now and then, a couple of bats, a cobweb in the corner of empty pages, a pumpkin beside the logo. |
| Christmas       | Red, pine green, gold    | Light snowfall at the top of the page, a string of lights or bells along the top bar that twinkle, a Santa hat on the logo, a small tree on empty pages. |
| New Year        | Gold on midnight blue    | A few fireworks once on the first visit of the day, confetti on the Year in Reading summary. |
| Diwali          | Saffron, gold            | Diyas along the top bar that glow, rangoli patterns on empty pages.         |
| Lunar New Year  | Red, gold                | Lanterns that sway gently along the top bar.                                |
| Eid             | Deep green, gold         | A crescent moon and stars that twinkle.                                     |

During a season, Discover also gets a **seasonal shelf** built from
genres: "Spooky reads" (Horror, Mystery, Thriller) at Halloween, "Cosy winter
reads" at Christmas. The season then has something to read in it, not only
something to look at.

### Why

- **People like to make an app their own,** and reading apps are open for
  hours at a time. A colour choice is the cheapest personalisation there is.
- **Festivals make the app feel alive,** give people a reason to take a
  screenshot, and give returning readers something new to notice. The
  seasonal shelf turns that into reading.
- **It is cheap here, because the groundwork exists.** Every colour in the app
  already comes from a handful of variables in `apps/web/src/index.css`
  (`--brand`, `--brand-hover`, `--brand-soft`, `--plum` and so on), with one
  block for light and one for dark. A theme is a new set of values for the
  same variables.

**Nothing is redesigned.** Layout, components, type, spacing and the
reading page stay exactly as they are. Violet stays the default, so somebody
who never opens Settings sees no change outside a season.

### Colour themes: how they work

- **A second attribute on `<html>`.** `ThemeProvider` already stamps
  `data-theme="light|dark"`. It would also stamp `data-accent="forest"` and so
  on. A new `styles/themes.css` holds one block per theme and mode, for
  example `[data-accent='forest']` and
  `[data-theme='dark'][data-accent='forest']`, and each block redefines the
  whole palette: the page, the surfaces, the text and borders as well as the
  accents. Violet needs no block, because it is what `:root` already says.
- **Stored like light and dark are:** in the browser (`scribe:accent`), and
  applied by the inline script in `index.html` before first paint, so the
  wrong colour never flashes. `lib/theme.ts` gains `accent` and `setAccent`,
  and the change cross-fades through the existing `transitionTheme`. It works
  signed out too.
- **Settings → Appearance** gets a row of four swatches under the existing
  light/dark picker, reusing its `theme-option` styles.
- **The installed app's title bar** (`<meta name="theme-color">`, `#6a4cc0`
  today) follows the theme.
- **What does not change:** the reader's own page colours (Paper, Sepia,
  Night), the charts (`components/charts/palette.ts` picks their colours for
  legibility, not brand), and the genre colours on covers.
- **Readable by test.** Every palette must meet WCAG AA: the text colour on
  the brand colour, and the brand colour as link text on the page background
  and on surfaces, at 4.5:1 or more. A unit test reads `themes.css` and checks
  every pair, so a new theme that cannot be read fails the build.

### Seasonal themes: how they work

- **A calendar in code,** `lib/seasons.ts`: each season has an id, a name,
  its dates, its colours, its decorations and its shelf's genres. Seasons
  follow the viewer's own local date, since that is when the festival happens
  for them. Festivals whose dates move each year (Diwali, Lunar New Year, Eid)
  are listed year by year from a published calendar. A test fails when the
  list has no dates left for next year, so it gets updated rather than
  silently stopping.
- **`data-season="christmas"` on `<html>`.** While a season runs, its colours
  replace the chosen colour theme. When it ends, or when the reader turns
  seasons off, their own theme comes back.
- **Decorations cost nothing the rest of the year.** Each season's
  decorations are one component (`components/seasons/Christmas.tsx`), loaded
  with a dynamic `import()` only while that season is on. They are SVG and
  CSS animations that move with `transform` and `opacity`, so they are cheap
  to draw. There is no new dependency: no animation library and no particle
  engine.
- **Decorations stay out of the way.** They sit in a layer with
  `pointer-events: none` and `aria-hidden`, at the edges: along the top bar,
  on the logo, in empty pages and in a bottom corner. They never cover text or
  a control. Nothing loops forever where the reader is looking: the ghost
  crosses once every few minutes, and the snow falls for a few seconds after a
  page opens and then stops. Animations pause while the tab is hidden.
- **Never in the reader, the editor, dialogs, moderation or admin pages.**
  Reading and writing are the product, and the reader has its own page
  colours. Decorations belong to the app's frame: Home, Discover, Library,
  profiles, clubs.
- **Reduced motion is respected.** With `prefers-reduced-motion` the
  decorations still appear, but they do not move. `index.css` already stops
  CSS animations in that case; anything driven by script checks
  `prefersReducedMotion()` from `lib/motion.ts`.
- **Easy to turn off.** Settings → Appearance gets a "Seasonal themes"
  switch (on by default), stored in the browser like the rest. Tapping the
  season's mark on the logo opens a small popover: "Happy Halloween from
  Scribe", a link to the seasonal shelf, and "Turn off seasonal themes".
- **Preview any season at any time** with `?season=halloween` in the URL. This
  is for designing and testing a season in July, not a reader feature.
- **The seasonal shelf** uses the genre filter that Discover already has. If
  the season's genres have no stories, the shelf is not shown.

### Scope

- **Phase 1:** the four colour themes with the contrast test, the season
  machinery (calendar, attribute, lazy decorations, off switch, preview), and
  one season. Christmas if it can be live by about 18 December, otherwise
  New Year or Lunar New Year.
- **Phase 2:** the rest of the calendar (Halloween is next in October 2027),
  the seasonal shelf on Discover, and an admin switch to turn a season on or
  off without a deploy, built the way `ai/switches.ts` is.

### Open questions

1. **Which festivals, and does everyone see the same calendar?** Scribe's
   readers come from many cultures, and a season is decoration, not a
   statement. The proposal is that everyone sees the same calendar and anyone
   can turn it off. The alternative is to pick seasons from the browser's
   language or region, which is a guess and sometimes a wrong one.
2. **Seasons on by default?** The proposal says on, with the off switch one
   tap away. Off by default would be safer, but almost nobody would ever see
   them. **Answered 2026-12-09: off unless the reader picks one** (I-76),
   with the birthday theme as the one exception (I-78).
3. **Should the colour theme follow the account** across devices? Light and
   dark are per browser today, and the proposal keeps colour themes the same
   way. Syncing would mean a column on the user and a settings endpoint.
4. **Should a season override the colour theme the reader chose,** or only
   add decorations on top of it? The proposal lets the season's colours win
   while it runs, because a red-and-green Christmas is most of the effect.
