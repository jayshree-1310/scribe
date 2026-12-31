# Scribe — API reference

Everything below is implemented and covered by tests unless noted. All paths
are prefixed with `/api`.

## Authentication — `routes/auth.ts`

The refresh token travels as an httpOnly cookie and rotates on every use; the
live token for a session lives in Redis, so sessions are revocable.

```text
POST /api/auth/signup
POST /api/auth/login
POST /api/auth/refresh
POST /api/auth/logout
POST /api/auth/logout-all
POST /api/auth/google       # a Google ID token, verified server-side; adopts an account, or marks the email verified, only for Gmail or Workspace
```

## Two-step sign-in — `routes/two-factor.ts`

```text
GET  /api/auth/2fa                  # on or off, and recovery codes left
POST /api/auth/2fa/setup            # a new secret for the authenticator app; needs a confirmed email; a passwordless account sends googleIdToken (also for an email change and account deletion)
POST /api/auth/2fa/enable           # the first code; returns the recovery codes
POST /api/auth/2fa/verify           # finishes a sign-in; needs no session
POST /api/auth/2fa/recovery-codes   # replaces the recovery codes
POST /api/auth/2fa/disable
```

With it on, `login` and `google` answer `{ twoFactorRequired, challenge }`
instead of a session. The challenge lasts five minutes and is traded, with a
code, at `verify`.

## Passwords & email verification — `routes/auth-security.ts`

A second router on `/api/auth`, split out to keep `auth.ts` readable. It lives
under that prefix rather than `/api/account` for two reasons: the refresh
cookie is scoped to `/api/auth`, so this is where a route can rotate the
caller's session, and two of the six endpoints are reachable _without_ one.

```text
POST /api/auth/forgot-password    # always the same answer, account or not
POST /api/auth/reset-password     # a one-time token; revokes every session
POST /api/auth/change-password    # signed in, needs the current password
POST /api/auth/set-password       # signed in via Google, no password yet; needs googleIdToken
POST /api/auth/send-verification
POST /api/auth/verify-email        # signed in as the account the link was sent for
```

Tokens are opaque, single-use and held in Redis (`lib/one-time-token.ts`), so
they expire on their own and a used one cannot be replayed. `forgot-password`
answers identically whether or not the address has an account — the service
never reports which, so nothing downstream can start branching on it — and
`reset-password` issues no session: the caller signs in with the new password,
which also confirms they remember it.

Mail goes through `lib/mailer.ts`, whose default transport _prints_ the message
to the API log. A fresh clone runs both flows end to end with no credentials
and no account anywhere: the link is in the log.

## Account — `routes/account.ts`

```text
GET    /api/account/me
PATCH  /api/account/me      # displayName, username, email, bio; a new email also needs password (and code with 2FA)
DELETE /api/account/me      # confirmation in the body, never the query string; takes clubs with no other owner
POST   /api/account/avatar  # the image bytes as the request body
DELETE /api/account/avatar
GET    /api/account/blocks  # everybody the caller has blocked
```

## Public profiles & follows — `routes/users.ts`

What anybody may see about anybody, as against `/api/account` above, which
serves the caller _their own_ account. A profile is written out field by field
in `services/users.ts`, so `email`, `passwordHash` and `googleId` have no path
out — a test pins the exact key set.

```text
GET    /api/users/:username             # profile + the caller's follow state
GET    /api/users/:username/stories     # their stories, paginated, newest first
GET    /api/users/:username/followers
GET    /api/users/:username/following
POST   /api/users/:username/follow      # idempotent, rate-limited, no self-follow
DELETE /api/users/:username/follow      # idempotent
POST   /api/users/:username/block       # idempotent; removes follows both ways
DELETE /api/users/:username/block       # idempotent
```

Reading is public; the writes need a signed-in user. Follower counts are
computed from `engagement.Follow` on every read rather than denormalised:
nothing sorts or filters on one, so a column would only be something that can
drift. `storyCount` and the story list share `listStories`' visibility rule, so
the profile header cannot disagree with the Stories tab — including for an
author looking at their own drafts.

## Uploads — `routes/uploads.ts`

```text
POST /api/uploads?kind=cover   # an image, as the request body
POST /api/uploads?kind=media   # chapter audio or video, as the request body
```

The file is the raw request body rather than multipart: one file needs no
envelope, and this way there is no multipart parser to configure or keep safe.
What the bytes _are_ is decided by sniffing the signature (`lib/image.ts`,
`lib/media.ts`), never by the declared `Content-Type` or the file name.

Images are buffered and capped at 5 MB. Audio and video are **not** — a video
at the 128 MB media cap would be more memory than the process should spend on
one request — so those requests are left unparsed and streamed straight to
storage, and a stream aborted at the cap leaves no partial file behind. Both
kinds are rate-limited per user.

The upload and the row that references it are two steps: this returns a URL,
and the caller saves it (`PATCH /api/author/stories/:id` with `coverUrl`,
`POST /api/author/chapters/:id/multimedia` with the media URL).

Files are written by `apps/api/src/lib/storage.ts`: the local filesystem by
default, served from `/uploads/...` — set `UPLOAD_DIR` to choose where they
land and `PUBLIC_UPLOAD_BASE_URL` when the API is on another host — or any
S3-compatible object store when `S3_BUCKET` and `S3_PUBLIC_BASE_URL` are set.
A host with no persistent disk wants the object store: a free Render instance
wipes the local directory on every deploy and every spin-down.

## Books (the catalogue) — `routes/books.ts`

```text
GET /api/books/genres
GET /api/books/discover
GET /api/books                 # search, genre and sort filters, paginated
GET /api/books/:id
GET /api/books/:id/related
```

## Library — `routes/library.ts`

```text
GET    /api/library
POST   /api/library
PATCH  /api/library/:bookId
DELETE /api/library/:bookId
```

## Stories & chapters, public — `routes/stories.ts`

Drafts and unpublished chapters are visible to their author only.

```text
GET /api/stories/genres
GET /api/stories
GET /api/stories/:slug
GET /api/stories/:slug/related
GET /api/stories/:slug/chapters
GET /api/stories/:slug/chapters/:number
```

## Share links — `routes/share.ts`

The one part of the API that serves pages rather than JSON, and that is not
under `/api`. The web host passes `/s/*` through to it.

```text
GET /s/:slug            # preview tags for the story, then on to /story/:slug
GET /s/:slug/:chapter   # the same for a chapter, on to /read/:slug/:chapter; the query is kept
```

Always answered as a signed-out reader sees the story. A draft, a story or
chapter taken down and one that never existed get the same 404 page, which
names nothing and still sends the reader on to the app.

## Site stats — `routes/stats.ts`

```text
GET /api/stats   # listed stories, chapter reads in the last 30 days, clubs with a post in the last 30 days, readers
```

The figures on the landing page, counted from the tables (`services/site-stats.ts`
says exactly what each one includes) and held in the shared 30-second read cache.
The page leaves out any figure that is zero.

## Reading progress & streak — `routes/reading.ts`

A position belongs to a reader, so the whole router is behind `requireUser`
and every handler reads the id back from `res.locals` rather than from the
body.

```text
PUT    /api/reading/progress            # storyId, chapterId, offset
GET    /api/reading/continue            # where to pick each story back up
GET    /api/reading/progress/:storyId
DELETE /api/reading/progress/:storyId
POST   /api/reading/reads               # chapter reads queued while offline

GET    /api/reading/highlights          # ?storyId — the caller's own
POST   /api/reading/highlights          # a passage, with an optional private note
PATCH  /api/reading/highlights/:id      # change the note
DELETE /api/reading/highlights/:id
```

`offset` is unbounded in the schema on purpose: the service clamps it to the
chapter's real length, which only the service knows. Saving progress also
advances the reading streak and returns it, so the UI reflects it at once. A
missed day resets the streak rather than inflating one, and a same-day save
changes nothing.

## Author studio — `routes/authoring.ts`

Every route requires a signed-in user and checks ownership.

```text
GET    /api/author/stories
POST   /api/author/stories
PATCH  /api/author/stories/:id
DELETE /api/author/stories/:id
POST   /api/author/stories/:id/publish
POST   /api/author/stories/:id/unpublish

GET    /api/author/stories/:id/chapters
POST   /api/author/stories/:id/chapters
POST   /api/author/stories/:id/chapters/reorder
PATCH  /api/author/chapters/:id
DELETE /api/author/chapters/:id
POST   /api/author/chapters/:id/publish
POST   /api/author/chapters/:id/unpublish
PUT    /api/author/chapters/:id/schedule    # publish by itself at a set time
DELETE /api/author/chapters/:id/schedule

GET    /api/author/chapters/:id/revisions              # earlier versions, newest first, without their text
GET    /api/author/chapters/:id/revisions/:revisionId
POST   /api/author/chapters/:id/revisions/:revisionId/restore

POST   /api/author/chapters/:id/multimedia   # takes a URL, not a file
DELETE /api/author/multimedia/:id
```

Saving a chapter keeps the text it replaces when the newest kept version is at
least ten minutes old, or when the save cuts 200 characters or more. A restore
always keeps what it replaces. Each chapter keeps its newest 50 versions; they
are deleted with the chapter.

## Comments & ratings — `routes/engagement.ts`

Reading is public; writing needs a signed-in user. Mounted at `/api` rather
than under the stories router, because the paths span both `/api/stories/:id/…`
and `/api/comments/:id`.

```text
GET    /api/stories/:storyId/comments   # ?parentId lists a thread's replies,
                                        # ?chapterId narrows to one chapter
                                        # ?paragraph (with chapterId) narrows
                                        # to one paragraph's threads
POST   /api/stories/:storyId/comments   # 1–2000 chars, trimmed, rate-limited
DELETE /api/comments/:id                # the comment's author only
GET    /api/chapters/:id/paragraph-comments   # comment count per paragraph

PUT    /api/chapters/:id/like
DELETE /api/chapters/:id/like
PUT    /api/comments/:id/like
DELETE /api/comments/:id/like

GET    /api/stories/:storyId/ratings    # average, count, 1–5 breakdown, mine
PUT    /api/stories/:storyId/rating     # upsert a whole-star 1–5 score
DELETE /api/stories/:storyId/rating
```

Comments are one table for threads and replies, capped at one level deep — the
same shape as a club's discussions. `content.Story.ratingAverage` and
`ratingCount` are denormalised and recomputed inside the same transaction as
every rating write, because `sort=rating` orders in SQL over that table.

## Beta readers — `routes/beta.ts`

An author shares a story's drafts through an invite link; feedback is seen by
the author alone. Every route needs a signed-in user.

```text
GET    /api/beta/stories/:storyId              # the author's view: link, readers
POST   /api/beta/stories/:storyId/link         # the invite link; the same one if asked twice
DELETE /api/beta/stories/:storyId/link         # turn it off
DELETE /api/beta/stories/:storyId/readers/:userId
GET    /api/beta/invites/:token                # what the invite is for
POST   /api/beta/invites/:token/join           # a button, never the link itself
DELETE /api/beta/stories/:storyId/membership   # a reader leaving
GET    /api/beta/stories/:storyId/feedback     # the author's, grouped by chapter
POST   /api/beta/feedback                      # a note, optionally on a passage
PATCH  /api/beta/feedback/:id
DELETE /api/beta/feedback/:id
PUT    /api/beta/feedback/:id/reply            # the author's one reply; the reader is told once
DELETE /api/beta/feedback/:id/reply
```

## Reading lists — `routes/reading-lists.ts`

Public lists can be read signed out; private ones only by their owner.

```text
GET    /api/lists                        # ?owner, ?followed, ?q, ?sort (popular by default)
GET    /api/lists/:id
POST   /api/lists
PATCH  /api/lists/:id
DELETE /api/lists/:id
POST   /api/lists/:id/entries            # add a story
PATCH  /api/lists/:id/entries/:storyId   # the note beside it
PUT    /api/lists/:id/order              # {storyIds}, first to last
DELETE /api/lists/:id/order              # back to newest first
DELETE /api/lists/:id/entries/:storyId
POST   /api/lists/:id/follow
DELETE /api/lists/:id/follow
```

## Book clubs — `routes/clubs.ts`

Browsing is open: the list and the detail page are public, and a signed-in
caller additionally sees their own membership. Everything that writes takes
`requireUser` as route-level middleware instead.

```text
GET    /api/clubs                       # search, sort, paginated
POST   /api/clubs
GET    /api/clubs/:slug                 # + the caller's membership
PATCH  /api/clubs/:id
DELETE /api/clubs/:id

GET    /api/clubs/:slug/members
POST   /api/clubs/:id/join
DELETE /api/clubs/:id/leave
PATCH  /api/clubs/:id/members/:userId   # change a member's role
DELETE /api/clubs/:id/members/:userId   # remove a member
PUT    /api/clubs/:id/current-read      # the club's current book

GET    /api/clubs/:slug/discussions
POST   /api/clubs/:id/discussions       # ?parentId for a reply
DELETE /api/clubs/discussions/:id
```

## Broadcast channels — `routes/channels.ts`

Reading is open; posting is the channel owner's. Same shape as clubs above.

```text
GET    /api/channels
POST   /api/channels
GET    /api/channels/:slug
PATCH  /api/channels/:id
DELETE /api/channels/:id

POST   /api/channels/:id/subscribe
DELETE /api/channels/:id/subscribe

GET    /api/channels/:slug/posts
POST   /api/channels/:id/posts
PATCH  /api/channels/posts/:id
DELETE /api/channels/posts/:id
```

Clubs' discussions, channels' posts and stories' comments are three spellings
of one thing, and they are implemented as one: a `Page<T>` of
`{ items, page, limit, total, totalPages, hasMore }` newest-first with `id` as
the tie-breaker, an author summary of exactly
`{ id, username, displayName, avatarUrl }`, one table for threads and replies
capped at one level deep, a create rate-limited per _user_ and charged only
after the write succeeds, and a delete that is author-or-moderator. Three
independent implementations would give content moderation three read paths to
audit, which is exactly where that kind of bug hides.

## Writing challenges — `routes/challenges.ts`

Browsing is public; entering needs a signed-in user, and hosting needs an
administrator (`auth.User.isAdmin`, granted by `admin:grant` above and read in
one place, `services/roles.ts`).

```text
GET    /api/challenges                  # active, upcoming and past, in one response
GET    /api/challenges/:slug            # detail + the caller's own entry
GET    /api/challenges/:slug/leaderboard

POST   /api/challenges/:id/enter        # take a place; 409 outside the window or twice
PUT    /api/challenges/entries/:id      # attach, swap or clear the story; edit the note
DELETE /api/challenges/entries/:id      # withdraw, while the window is open

POST   /api/challenges                  # administrators only
PATCH  /api/challenges/:id              # administrators only
```

A challenge's state — `upcoming`, `active`, `past` — is derived from its date
window rather than stored, so nothing can be left stale by a job that did not
run. Entering and submitting are separate steps, which is why a place can exist
with no story on it and why "participants" and "entries" are different numbers.
The leaderboard ranks in SQL by the **sum of the star ratings each entry's
story has earned** — there is no ballot in the contract, and `RANKING` in
`services/challenges.ts` is the one place that rule lives. Only published
stories are ranked, and the board is built anonymously so every viewer sees the
same order.

## Author analytics — `routes/analytics.ts`

Mounted on `/api/author` beside the authoring router and behind `requireUser`
in full. Neither call takes an author id: there is no such thing as somebody
else's analytics, so the API answers for whoever is asking.

```text
GET /api/author/analytics?range=7d|30d|90d         # totals, lifetime, series, per story
GET /api/author/analytics/stories/:id?range=…      # one story + its chapter breakdown,
                                                   # most-highlighted and most-discussed paragraphs
```

Two event tables record the traffic — `engagement.StoryView` and
`engagement.ChapterRead` — written from the public story and chapter endpoints,
**deduped to one row per visitor per target per UTC day** by a unique key and
an `ON CONFLICT DO NOTHING`, so a refresh cannot inflate anything and there is
no read-then-write to race. The recording calls return `void` by design: a
handler cannot await one, and a counter's failure can never slow or fail a
reader's request. An author's visits to their own story are excluded in the
same statement. Signed-out readers are counted through a digest of address and
user agent salted with the day, so they are one visitor for a day and nobody in
particular tomorrow.

Everything is aggregated in SQL, with `generate_series` supplying the days so a
range always has exactly as many points as it has days — a story with no
traffic is a run of zeroes, not a gap. `content.Story.viewCount` stays the
lifetime counter (`sort=views` orders on it) and is moved by the same statement
that writes the event.

## Badges & levels — `routes/gamification.ts`

Mounted at the root, because its two paths sit under different prefixes: one
is the caller's own collection, the other is somebody else's.

```text
GET /api/badges                    # the catalogue + the caller's progress
GET /api/users/:username/badges    # what that user has earned
```

A badge is one row in `BADGES` (`services/gamification.ts`) naming a metric and
the number that earns it; the metrics are counted in SQL. Levels are a pure
function of one metric against a ladder — a reader ladder and an author one —
recomputed from scratch on every evaluation rather than stored, so nothing can
be left stale.

## Notifications — `routes/notifications.ts`

```text
GET  /api/notifications                # paginated, newest first, + unread count
GET  /api/notifications?unread=true    # narrows the list; the count stays whole
POST /api/notifications/:id/read       # answers the new unread count
POST /api/notifications/read-all
```

Five things are announced: a new post in a channel you subscribe to, a reply to
your comment or club thread, a new thread in a club you belong to, a story newly
listed by an author you follow, and a badge you earned. Services call a single
`notify()` in `services/notifications.ts` after the write they are reporting;
routes never insert a notification themselves.

Fan-out is one `INSERT ... SELECT` per event whose `SELECT` _is_ the audience,
so a channel with ten thousand subscribers is one statement and no array in the
API's memory — and the actor is excluded by the same `WHERE`, which is what
makes "never notify somebody about their own action" a property of the query
rather than a filter somebody has to remember. Like analytics events and badge
awards, it is fire-and-forget: `notify()` returns `void` so no handler can wait
on it, and a failed fan-out can never fail the write it followed.

The bell polls on an interval for now. Everything that knows that is `subscribe`
in `apps/web/src/hooks/useNotifications.ts`, which takes a callback and returns
a teardown — the contract an `EventSource` or a websocket already has — so
moving to push is rewriting that one function.

## Preferences & recommendations — `routes/preferences.ts`, `routes/recommendations.ts`

```text
GET  /api/account/preferences       # genres, length, mutes, onboarding state
PUT  /api/account/preferences       # partial; a list that is sent is replaced
GET  /api/recommendations?limit=…   # a ranked list + why each story is on it
GET  /api/recommendations/authors   # writers to follow, for onboarding
```

`auth.UserPreference` is one row per reader with two junctions beside it —
`GenrePreference` and `NotificationMute`. **The row does not exist until the
reader answers something**, which is what `onboardingComplete: false` means and
why the web app can gate its onboarding flow on a column rather than on local
state: a refresh halfway through resumes instead of skipping. Every read
tolerates the row's absence and answers with defaults.

One table, two customers. The recommender ranks on the genres and the length;
the notification fan-out filters on the mutes, in the same `WHERE` that selects
each audience — so a muted type is never written rather than written and
hidden.

The ranking is **one SQL statement and one documented scoring function**
(`WEIGHTS` in `services/recommendations.ts`): a preferred genre is worth more
than every other term combined, then a followed author, then the genres implied
by the reader's shelves, reading history and ratings and how closely the prose
reads like the nearest story they liked (stored embeddings compared in SQL — no
model is called to rank), then length fit, then the story's own rating,
freshness and popularity. The page is picked from that ranking under two caps,
two stories per author and half the page per genre. It is deterministic — no
randomness, no per-request shuffle, `id` as the final tie-break — so two
identical requests return the same order and a rail cannot jump under somebody.
Stories the reader has already met, drafts, catalogue editions and their own
work are excluded in the candidate set rather than filtered afterwards.

A reader with no signal at all gets `listStories({ sort: "trending" })` instead
of an almost-trending degenerate ranking, and the response says which of the two
ran in `basis`, so the shelf can be worded honestly.

## Reports & moderation — `routes/moderation.ts`

Anyone signed in can report; the rest is for administrators
(`pnpm --filter api admin:grant`).

```text
POST /api/reports                            # comment, thread, post, story, chapter,
                                             # profile, club, channel or reading list
POST /api/reports/ai-answer                  # surface, question?, answer, reason, details?
GET  /api/moderation/reports                 # the queue, by status
POST /api/moderation/reports/:id/resolve     # dismiss, hide, or hide and suspend
POST /api/moderation/users/:id/reinstate     # lift a suspension
```

An AI answer is stored with its report (`moderation.AiAnswer`), as the
reporter's client sent it, so it is their claim of what they were shown. It can
only be dismissed: there is nothing to hide and nobody to suspend.

Each report's `target.version` fingerprints the text shown. A `DISMISS` that
sends it back as `version` gets a 409 if the text has changed since.

Blocking (`services/blocks.ts`) is one-way and silent. The blocker's reads of
comments, club threads, channel posts and notifications leave the blocked
person out; the blocked person gets a 403 when they follow the blocker or
comment on their stories. Beta feedback is refused both ways: a blocked reader
cannot leave or edit a note on the blocker's story, and a blocked author cannot
reply to the blocker's note. What was written before the block stays.
Blocking and unblocking share a limit of 120 per 10 minutes per person, then a
429.

## Scribble (GenAI) — `routes/ai.ts`

```text
POST /api/ai/scribble          # JSON: intro, recommendations, the filters used
POST /api/ai/scribble/stream   # the same answer as Server-Sent Events
```

Both are behind `requireUser` and rate-limited without exception — generation
costs CPU on this machine and money on a hosted provider, and an
unauthenticated AI endpoint is an open wallet either way. The limit is tighter
than the auth router's, because one model call occupies a core for seconds.

Two routes rather than a flag, because they are different contracts: the JSON
one retries transient provider failures and the streaming one deliberately does
not. The stream is SSE over POST, so it cannot be an `EventSource`; the client
reads the body itself. Headers are not flushed until the first event — every
provider-availability failure is raised before then, and writing
`200 text/event-stream` early would turn a real 503 into a fake success
carrying an error frame.

With no model server configured or reachable, these two answer 503 and nothing
else in the API changes. `docs/ai-architecture.md` has the status table, and
[How Scribble works, end to end](SCRIBBLE.md) walks a
question through the three stages behind these two routes.

## Health

```text
GET /health
```

Answers with the selected AI provider and whether its credential is present —
no key, no URL — and with the storage backend and the host it serves from. Both
are things a deployment can get wrong invisibly: an object store and the
instance's own disk are indistinguishable from outside until a file vanishes on
the next deploy, and a deployment still defaulting to the local model provider
otherwise shows up only as a 503 that every AI failure shares.

> There is no OpenAPI document yet; the routers and their tests are the
> contract. Endpoints may still change.
