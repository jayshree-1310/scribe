# AI architecture

How an AI request flows through Scribe, what each layer is responsible for, and
what a new AI feature has to add. Every AI task (AI 0 – AI 24) has landed; the
plans they were built from are in git history
(`git show 2fef015:docs/AI-BACKLOG.md`, and `docs/AI-NEXT.md` at the same
commit for AI 21 – 25).
The sections after *The path* cover each feature in turn. The foundation, in
short: the module and the provider seam exist, a model can be asked for a shape
rather than for prose that looks like one, every long answer streams, and five
features are built on that — Scribble, the chapter recap and passage
explanations for readers; the idea studio and the writing assistant for
authors — plus `/api/ai/chat`, which is the bare path underneath them and the
one the `/ai-lab` workbench drives.

Task AI 7 adds the first thing here that no user can see: the corpus is
embedded into a `pgvector` table. Task AI 8 is the first thing that reads it —
hybrid search on Discover, which finds a story by what its chapters are about
as well as by its title — and the first feature where retrieval, not
generation, is the whole job: no model writes a word of its output.

Task AI 9 puts the two together. Ask This Book retrieves passages from one
story, up to where the reader has read, and hands them to a model to answer
from — the first feature where what reaches the model is chosen by retrieval
rather than by the caller, and so the first where retrieved text is untrusted
input in the prompt. Task AI 10 makes it a conversation, which is mostly a
question of what *not* to send back to the model.

## The path

```
browser
  → POST /api/ai/…                       routes/ai.ts
      requireUser, rate limit, zod-validated body
  → a feature function                   services/ai/<feature>.ts
      builds the prompt from services/ai/prompts/
  → aiProvider()                         services/ai/provider.ts
      retries transient failures, records usage
  → the implementation                   services/ai/ollama.ts
      HTTP to the model server
  → back up, validated                   zod, before anything is stored
  → response / SSE stream
```

**SSE headers are flushed late, on purpose.** `POST /api/ai/scribble/stream`
writes nothing until the intent call and retrieval have both succeeded, because
every provider-availability failure is raised by that first call. Committing to
`200 text/event-stream` before it would turn a real 503 into a fake success
carrying an error frame, and the status table below would stop being true.
After the first byte, `errorHandler` can no longer answer -- it returns early on
`headersSent` -- so a mid-stream failure is reported as an `error` frame, and a
stream that ends without its terminal `done` is a failure the client must treat
as one.

Every arrow is a place something can be rejected, and the rejections are the
design. A model call is the least interesting part of an AI feature.

## Files

| File | Responsibility |
| --- | --- |
| `services/ai/types.ts` | The seam. `AiProvider`, `AiRequest`, `AiUsage`, `AiStreamEvent`. No provider or SDK type appears here, which is what makes the model swappable. |
| `services/ai/config.ts` | Reads `AI_*` from the environment. Never throws at import; `isAiConfigured()` reports a missing credential. |
| `services/ai/ollama.ts` | The default implementation: plain HTTP to a local Ollama server, no SDK, no key. Maps transport and protocol failures onto `HttpError`. |
| `services/ai/provider.ts` | Constructs the provider (once), wraps it with retry and usage policy, and hands it out via `aiProvider()`. The only place a client is built. `aiEmbedder()` is the same for embeddings, and a second accessor because it is a second service. |
| `services/ai/usage.ts` | Where usage records go: the log, and an `ai.UsageEvent` row per call (never text), fire-and-forget and settled by `drainDeferredWrites`. |
| `services/ai/budget.ts` | The per-user token ceiling, checked before and charged after every call by `withPolicy` in `provider.ts`. Not a second limiter: the read side *is* `isRateLimited`. |
| `services/ai/chat.ts` | Task AI 1's feature: a prompt in, a reply out, streamed or not. The only AI call with nothing around it, which is what makes it the thing to test a provider with. |
| `services/ai/prompts/chat.ts` | The one prompt that says what Scribe is. Its load-bearing rule is the one forbidding catalogue facts: chat has no retrieval to be right from. |
| `services/ai/json-schema.ts` | Derives the JSON schema sent to a provider from a zod schema, pruned to the keyword subset every provider accepts. |
| `services/ai/structured.ts` | `completeStructured`: constrain, validate, repair once, then fail. Written over whichever provider is configured, so no implementation implements it. |
| `services/ai/schemas.ts` | The shapes generative features ask for — story idea, character profile, chapter outline, plot twist. Zod only; the wire schema is derived. |
| `services/ai/assist.ts` | Task AI 3's feature: ten transformations of a selected passage. Owns the context window and the reply cleanup, and deliberately cannot write to a chapter. |
| `services/ai/assist-types.ts` | The action enum and the input shape, split out so `prompts/assist/` can name an action without an import cycle. |
| `services/ai/prompts/assist/` | One system prompt, one instruction per action. The instructions are data, rendered and snapshot-tested one by one, and versioned with `ASSIST_PROMPT`. |
| `services/ai/generate.ts` | Task AI 5's feature: premises, characters and chapter outlines as validated objects, with the refinement conversation held server-side in Redis. Task AI 23 added plot twists, which require one of the caller's stories and are grounded in its story-bible facts (`factsForPrompt`'s budget), never its chapter bodies. |
| `services/ai/generate-types.ts` | The shapes generation passes between its parts, split out so `prompts/` can render a brief without an import cycle. |
| `services/ai/prompts/generate.ts` | The three generation prompts and the refinement one. Short, because the *shape* is described by the schema, not here. |
| `services/ai/testing.ts` | `fakeAiProvider()` — records what it was sent, returns scripted replies. Every AI test uses it. |
| `services/ai/scribble.ts` | Task AI 1.5's feature: interpret a request into filters, retrieve with the existing services, narrate the rows. The model never produces a book; see the file header. |
| `services/ai/scribble-types.ts` | The shapes Scribble's stages pass between them, split out so `prompts/` can render a candidate without an import cycle. |
| `services/ai/json-stream.ts` | Reads the narration call's JSON object incrementally, so a `pick` can be sent the moment it closes. A byte-wise scanner, because a delta can split mid-uuid or mid-escape. |
| `services/ai/prompts/scribble.ts` | Both of Scribble's prompts. Built from server-derived values only — no caller text is ever concatenated into system text. |
| `services/ai/recap.ts` | The reader's "previously in this story": a summary of the *previous* chapter, cached on a hash of that chapter's body. The only AI feature that stores what it generates. |
| `services/ai/prompts/recap.ts` | The recap prompt, and `RECAP_PROMPT_VERSION` — the first prompt version that is actually written onto a stored row. |
| `services/ai/explain.ts` | "What does this mean?": a reader's highlighted passage explained. Guarded by *visibility* rather than ownership, and takes offsets rather than prose. |
| `services/ai/prompts/explain.ts` | Three modes — explain, simplify, define — over one system prompt whose load-bearing rule forbids guessing at what the reader has not reached. |
| `services/ai/chunking.ts` | A chapter as overlapping, hashed windows. Pure and deterministic — the one part of retrieval testable with no database and no model, which is why it is its own file. |
| `services/ai/embeddings.ts` | Task AI 7: turns chapters into vectors and, mostly, declines to. Owns the `vector(768)` column, which the contract cannot describe, through the raw-SQL lane. |
| `scripts/seed-embeddings.ts` | `seed:embeddings` — the only thing that fills the table, and the thing that builds its HNSW index. Re-runnable, and free over a corpus that has not changed. |
| `services/ai/search.ts` | Task AI 8: embed the query, nearest passages under the visibility rule, fuse with `listStories`, re-authorise every row. Returns `listStories`' page shape. |
| `services/ai/search-ranking.ts` | The pure half of search: the similarity floor, passages into stories, reciprocal-rank fusion, excerpts. Its own file for the reason `chunking.ts` is. |
| `services/ai/ask-book.ts` | Task AI 9: resolve the spoiler bound, retrieve from one story (meaning and names, fused), decline without a model when nothing qualifies, answer, and derive citations from the markers the answer used. |
| `services/ai/conversations.ts` | Task AI 10: a turn is remember (`foldIntoSummary`), rewrite (`rewriteQuestion`, gated by `needsRewrite`), retrieve, recall (`selectHistory`), answer, store. Ownership and visibility on every read. |
| `services/ai/prompts/conversation.ts` | The rewrite and summary prompts. Bookkeeping calls whose output the application reads, not the reader. |
| `services/ai/story-bible.ts` | Task AI 13: read a chapter into facts with evidence, apply the author's corrections and removals, and pick the few facts relevant to a passage (`factsForPrompt`). |
| `services/ai/bible-facts.ts` | The pure half: what makes two facts the same fact, whether a quote is really in a chapter, which names a passage mentions, the selection budget, and the fingerprint of a contradiction. |
| `services/ai/prompts/story-bible.ts` | The extraction prompt — mostly exclusions — and the fenced block the assistant is shown. |
| `services/ai/continuity.ts` | Task AI 14: a chapter's claims against the rest of the bible, four guards against false positives, findings with both pieces of evidence copied onto them, and dismissal by pair of claims. |
| `services/ai/continuity-queue.ts` | When a check runs: a quiet minute after the last save. A `continuity.check` job when jobs are on, an in-memory timer when they are off; never awaited by a save, and what keeps `authoring.ts` from importing the AI services that import it. |
| `services/ai/prompts/continuity.ts` | The comparison prompt. Spends more words on what is not a contradiction than on what is, and has the model answer by label. |
| `services/ai/moderation.ts` | Task AI 12: score a new comment per category, turn the scores into allow / review / reject in `decide`, and hand anything that needs a person to `services/moderation.ts`. Fire-and-forget from `createComment`; never fails or slows a post. |
| `services/ai/prompts/moderation.ts` | The scoring prompt, built from the category list. Asks for numbers, never a verdict, and says in as many words that discussing a story's violence is not violence. |
| `scripts/moderate-pending.ts` | `moderation:pending` — checks content whose latest decision is `UNCHECKED` or missing: written or edited during an outage, or before the check existed. |
| `services/ai/prompts/ask-book.ts` | The grounding rules, the fences, and `defang` — what stops a retrieved chapter closing its own fence and speaking as the application. |
| `services/ai/prompts/base.ts` | Task AI 17: `definePrompt` (id, version, tuned-against, purpose, rationale, history), the shared `SCRIBE_BASE` / `DATA_RULE` every system prompt is built with, and `fenced` — the one way outside text enters a prompt, always defanged. |
| `services/ai/prompts/registry.ts` | Every prompt by id; `resolvePrompt(id, version)` turns a stored row's pair into its definition and says whether it is current. |
| `services/ai/prompts/repair.ts` | The structured-output repair turn, moved out of `structured.ts`. |
| `services/ai/prompts/prompts.test.ts` | Snapshots of every rendered prompt (`__snapshots__/`), a planted injection in every input of every message builder, registry completeness, and a scan for prompt text outside `prompts/`. |
| `lib/jobs.ts` | Task AI 20: the Redis job queue — debounce keys, retries on a doubling delay, dead letters, start-up recovery, the in-process worker. Generic; knows nothing about AI. |
| `services/ai/jobs.ts` | The three AI job types (`embed.chapter`, `bible.read`, `usage.prune`), each idempotent. Registered by the process that runs the worker. |
| `services/ai/job-schedule.ts` | Queueing AI work from outside `services/ai/` — imported by `authoring.ts`, so it imports nothing that imports authoring. |
| `services/ai/health.ts` | Provider and embedder health for `/health`, fed by usage records: `ok`, `degraded` or `unknown`, never a failed health check. |
| `services/ai/switches.ts` | Per-feature kill switches in Redis, checked by `withPolicy`; off within ten seconds, no deploy. |
| `services/ai/summaries.ts` | Task AI 6: the story so far, map-reduced from chapter summaries, bounded by the reader's position, cached by a hash of its inputs, written by a background job. |
| `services/ai/prompts/summary.ts` | The two reduce prompts: combining a long chapter's sections, and reducing chapter summaries into the story so far. |
| `services/ai/caller.ts` | Task AI 18: whose behalf a model call is made on, in an `AsyncLocalStorage` set by the AI router; `runAs` for background work done for someone, `null` for the platform's own. |
| `services/ai/spend.ts` | The admin spend report: one `GROUPING SETS` scan of `ai.UsageEvent` for the total, by feature, by model and by caller. |
| `services/ai/result-cache.ts` | Results reused by a hash of everything they depend on (prompt id and version, model, input). Redis, best effort; used by explain. |
| `services/ai/tools.ts` | Task AI 15: the five tools — a zod schema and a plain function over an existing service each — and `runTool`, which validates arguments and turns every failure into a result. |
| `services/ai/agent.ts` | The tool loop: model call, run what it chose, feed results back, until it answers or a cap (tool calls, model calls, tokens) forces the last call. |
| `services/ai/prompts/agent.ts` | The assistant's rules, the fences around tool results and the user's message, and the wrap-up line for a capped last call. |

## Rules that the code enforces

**The provider is constructed in exactly one place.** `aiProvider()` in
`provider.ts`. A route, service or script that builds its own client bypasses
retries, usage recording and the configuration check at once, so nothing else
imports an implementation.

**A missing configuration is a 503, not a crash.** `lib/jwt.ts` throws at
import when its secrets are absent, because the app is useless without auth.
AI is different: the app has to boot and serve every other route on a machine
with no model server, which is the normal state of this repo. So AI failures
are runtime responses:

| Situation | Status | Code |
| --- | --- | --- |
| Provider needs a key and has none | 503 | `service_unavailable` |
| Model server unreachable (container not running) | 503 | `service_unavailable` |
| Model not pulled | 503 | `service_unavailable` |
| Model server busy | 429 | `too_many_requests` |
| Model server timed out | 504 | `upstream_error` |
| Model answered, unusably | 502 | `upstream_error` |

The two 503s name the fix in the message — `docker compose --profile ai up -d
ollama`, or `ollama pull <model>` — because "an unexpected error occurred" is
not actionable and this failure is nearly always local setup.

**A provider's own message is never forwarded.** It can quote the prompt it was
given, and a prompt can contain a person's unpublished chapter. Upstream detail
goes to the log; the client gets a fixed sentence.

**The system prompt is a message with a role.** Never string-concatenated with
user text. That separation is the only structural thing standing between an
instruction and a user who would like to overwrite it — see Task AI 17 for how
prompts get composed, and AI 19 for the injection audit.

**Retries are for transient failures only.** Unreachable, busy, timed out: the
same request may work in a moment. A 502 — the model answered and the answer was
unusable — is not retried, because asking again the same way tends to fail the
same way. **Streaming is never retried**: once a delta has reached the client, a
retry would make the reply restart mid-sentence.

**Usage is recorded for every call, success or failure**, keyed by a feature
name the caller supplies (`chat`, `assist.rewrite`, `summary.chapter`). Records
carry token counts, duration, model and outcome — never prompts or completions.
Providers report counts under their own names (Ollama's `prompt_eval_count` /
`eval_count`), normalised in the implementation so one shape reaches the sink.

**Tests never call a real provider.** `fakeAiProvider()` records what it was
sent; assertions are about the prompt, the parsing and the error mapping, never
about model prose, which is not deterministic. The suite must keep running on a
machine with nothing installed.

## Structured output

When a feature needs an object rather than prose, it calls
`aiProvider().completeStructured(schema, request)` and gets a parsed, typed
value or an error. Three things happen, and the order is the design:

1. **Constrain.** The JSON schema sent to the provider is *derived from the zod
   schema that will validate the reply* — one definition, never two that drift.
   Ollama takes it as `format` and compiles a grammar; an OpenAI-compatible
   server takes it as a strict `response_format`.
2. **Validate anyway.** A constrained reply is still model output crossing a
   trust boundary, and "constrained" means anything from a hard grammar to a
   hint the model may ignore, depending on who answered. Nothing downstream may
   depend on which one it was. Unknown fields are stripped, not rejected.
3. **Repair once, then fail.** A reply that fails validation is sent back with
   its own errors listed, which small models are good at fixing. A second
   failure is a 502 — **never a partial object**, because half a story idea is
   not a smaller story idea and a caller handed one would store it.

The wire schema is deliberately smaller than what zod emits: `type`, `enum`,
`properties`, `required`, `items`, `anyOf`, `description` and nothing else.
`minLength`, `maximum`, `default` and friends are rejected outright by some
providers' strict mode, and they were never load-bearing — zod applies them on
the way back, which is the only check that survives a provider that ignores the
schema entirely. Objects come out closed (`additionalProperties: false`) with
every field required, which is what strict mode demands and what stops a model
quietly omitting a field it had nothing to say about.

`AI_STRUCTURED_OUTPUT=off` stops sending the schema. It is an operator switch
rather than a feature flag: a provider that rejects `response_format` outright
would otherwise break every structured feature with no way back except a
deploy. Off, the prompts still ask for JSON and zod still validates — degraded,
not broken.

### The assistant returns text and writes nothing

`POST /api/ai/assist` (and `/assist/stream`) takes an action, the selected
passage and the prose either side of it, and returns a suggestion. It has no
write path at all, which is what makes "a failed request leaves the draft
untouched" a property of the design rather than a promise. Applying an edit is
the editor's job, after the author has accepted it, through the same
`patchChapter` the formatting toolbar uses.

Two budgets matter here:

- **What is sent.** `windowFor` bounds the passage and trims the surrounding
  prose to roughly 300 tokens a side. Cost is linear in what is sent, and — less
  obviously — a model handed six chapters starts summarising them instead of
  rewriting the paragraph it was asked about. The route's schema caps the same
  fields, but the service trims regardless: the schema stops an abusive request,
  the window stops an ordinary one costing five times the last.
- **What travels.** The prose goes in the request body rather than being read
  from the database by id, because the editor's buffer is the truth while
  somebody is typing and the saved copy is a debounce behind. That is also why
  there is no `chapterId` in the contract — it could only fetch a staler copy of
  the text we were just given.

The editor re-checks the range before applying an accepted suggestion: an author
can keep typing while one streams, and replacing an offset that has since moved
would corrupt the paragraph they were working on.

### A reader's guard is visibility; an author's is ownership

The two are easy to confuse and the confusion is expensive in both directions.
`services/ai/assist.ts` asserts the caller **owns** the story, because it edits
an author's draft. `services/ai/explain.ts` and `services/ai/recap.ts` assert
only that the caller may **see** the chapter, because a reader owns nothing
they read — copying the assistant's guard there would have locked every reader
out of a feature built for them, and omitting a guard would have exposed
unpublished writing to anybody who could guess a chapter id.

Neither reader feature implements the rule. `findVisibleChapterText` and
`findPreviousVisibleChapter` in `services/stories.ts` answer it, beside
`visibleTo` and `chaptersVisibleTo`, which are where every other read path in
the app answers it. That is deliberate: a draft is hidden in exactly one place,
and a second copy of that rule in `services/ai/` is how a draft would
eventually be recapped to a stranger. A missing chapter and a forbidden one
both give 404, because a distinguishable 403 confirms the draft exists.

"The previous chapter" is also a visibility question rather than arithmetic. It
is not `number - 1`: an unpublished chapter in the middle of a story is
invisible to everybody but its author, so the chapter before twelve is eleven
for one reader and nine for another, and a recap that got this wrong would
describe a chapter its reader cannot open.

### A reader-facing endpoint takes offsets, not prose

`/api/ai/assist` accepts the passage in the request body, because the author's
unsaved editor buffer is the truth and the saved copy is a debounce behind.
`/api/ai/explain` accepts a chapter id and a `[start, end)` pair instead, and
reads the text out of the stored chapter itself.

The reason is not symmetry. An endpoint that forwards arbitrary request-body
text to a model is a general-purpose model proxy behind the site's own key, and
this one is reachable by every signed-in reader. Taking offsets means the only
thing that can ever be explained is fiction somebody published on Scribe. The
offsets are validated against the real body — past the end is a 409 telling the
reader the chapter changed under them, not a slice of whatever now sits there.

The cost is paid on the client: `lib/chapter-markdown.tsx` renders `**cold**`
as `cold`, so a DOM offset is not a source offset. `lib/chapter-selection.ts`
bridges the two by searching the source for what the reader highlighted, loosely
enough to survive collapsed newlines and emphasis markers, and returns null
rather than a guess when it cannot place the selection — in which case the UI
offers no button at all.

### Generated state lives on the server

`POST /api/ai/generate/{idea,character,outline}` returns variants plus a
`sessionId`; `POST /api/ai/generate/refine` takes that id, a position and an
instruction — **never the object being revised**. The conversation that produced
each variant is held in Redis under a key that includes the caller's id, with a
30-minute TTL refreshed on each refinement.

Three properties follow, and each is the reason for a rule:

- A client cannot pass arbitrary text off as the model's own output, because the
  object being refined is the one the server recorded.
- A session id taken from someone else's browser resolves to nothing, because
  the owner is part of the key rather than a field the code must remember to
  check.
- An expired session is a 404 that says so and tells the author to generate
  again — the common case is a tab left open, and it must not read as a fault.

Alternatives are generated **sequentially**, each told what the previous ones
were, so three options are three different options rather than three rewordings.
The count is capped at three in the route schema *and* in the service: it is the
one field whose value multiplies the bill.

### Two limits, not one

Every AI route is rate-limited per user, and every model call made on a
person's behalf is charged against a daily token budget. They answer different
questions, which is why both exist: twenty requests is twenty requests whether
each one was a sentence or a chapter, so `lib/rate-limit.ts` caps how *often*
somebody can ask and `services/ai/budget.ts` caps how much they can spend
doing it.

Since Task AI 18 the budget lives in the provider seam, not in the routes:
`withPolicy` in `provider.ts` checks it before every call and charges what the
provider reported after it, for every feature, so a route cannot forget.
Whose budget comes from `services/ai/caller.ts` — an `AsyncLocalStorage` the
AI router sets per request — and work the platform does for itself
(moderation, scripts, the eval) runs as nobody and is never refused. The
routes that checked it themselves still do, before recording a rate-limit
attempt, so a refused caller is not also charged an attempt.

It is checked before the call and charged after it, because what a completion
costs is not known until it has been generated — so it is a budget rather than
a hard stop, and a caller just under the ceiling can cross it by one call's
worth. A stream is charged on its terminal event, so a stream the reader
abandoned goes uncharged; the disconnect aborted the call with them, and the
rate limit caps doing that on purpose. `AI_DAILY_TOKEN_BUDGET=0` disables it.

### Generated content is cached by what it was generated from

The chapter recap is the first thing here that is *stored* rather than returned
and forgotten, and the rule it establishes is that the cache key is a hash of
the input, never a timestamp. `ai.ChapterSummary` holds the SHA-256 of the
chapter body the recap was written from; a request whose chapter still hashes
to the same value is answered from the table without a model call, and one
whose chapter has changed regenerates.

A timestamp would have been wrong in both directions. `Chapter.updatedAt` moves
when an author fixes a typo or saves without changing a word, so half the
regenerations would buy an identical paragraph — and it would not move at all
if a body were ever changed by a path that forgot to touch it, leaving a recap
of prose nobody can read any more.

The property worth keeping is that **invalidation needs no cooperation**.
`services/authoring.ts` does not import this feature and has no idea it exists;
an edit made through the ORM in a test invalidates the recap exactly as an edit
through the editor does. Anything else here that starts storing generated
content — summaries, extractions, embeddings — should key the same way.

What the hash covers is the text actually sent to the model, not the whole
body: a chapter longer than `CHAPTER_LIMIT` is summarised from its opening, so
hashing the truncated text means changing that limit re-summarises everything
rather than leaving long chapters with a recap of their first two-thirds.

Every stored row also carries the model and `RECAP_PROMPT_VERSION`, so a recap
that reads badly is traceable to the prompt that wrote it, and a fixed prompt
can select the rows that need regenerating.

### Streaming, in one place

Six routes stream — chat, Scribble, the assistant, explain, ask and a
conversation turn — through
`writeEvent` and `reportStreamFailure` in `routes/ai.ts`. Headers are written on the *first*
event, never up front: every service does its authorisation and its first
provider call before yielding anything, so a 403 or a 503 still reaches
`errorHandler` as ordinary JSON. Committing to `200 text/event-stream` earlier
would turn those into fake successes carrying an error frame. After the first
byte `errorHandler` can no longer answer, so a mid-stream failure is reported
in-band as an `error` frame, and a stream that ends without its terminal event
is a failure the client must treat as one.

The browser side is `streamRequest` in `data/ai-api.ts`, shared by all six: `request()` always ends in `response.json()`, so streaming cannot go
through it, and the chunk-boundary handling is the part that is wrong
*intermittently* when it is wrong — which is the worst way to be wrong twice.

**Scribble constrains stage 1 and not stage 3**, on purpose. A filter object
that will not parse means no query ran at all, so the intent call is worth
constraining and repairing; narration already degrades gracefully (the rows are
shown without their sentences) and it is streamed, where a schema's effect on
delivery varies by provider and cannot be verified here without a key.

## Embeddings and the chunk table

Task AI 7 is the first infrastructure here rather than a feature: it produces
`ai.chapterChunk`, the table every later retrieval task reads. Nothing serves
it, nothing queries it yet, and the only way to fill it is
`pnpm --filter api seed:embeddings`.

### A second provider, not a third method

`aiProvider()` answers who writes prose; `aiEmbedder()` answers who turns a
passage into a vector, and they are configured separately — `AI_EMBED_*`
rather than `AI_*`. That is not symmetry for its own sake. This repo's own
`.env` points chat at a hosted OpenAI-compatible endpoint that serves **no**
embedding model, while embeddings stay on the Ollama container on this
machine. One interface would have forced an object to implement a method it
has no endpoint for, so `AiEmbedder` is its own interface with its own
implementations, and the defaults describe the local embedder whatever
`AI_PROVIDER` says.

The model is `nomic-embed-text` at **768 dimensions**, and that number is in
the database: the column is `vector(768)`. Changing the model to one of a
different width is a migration plus a re-embedding of the entire corpus, not a
config edit — which is why `AI_EMBED_DIMENSIONS` exists at all. A reply of the
wrong width is rejected on the first call with a message naming both numbers,
because the alternative is a backfill that spends minutes producing vectors
Postgres will refuse several statements later.

### The vector column is not in the contract

`docker-compose.yml` runs `pgvector/pgvector:pg17` — `pg_trgm` ships with
Postgres and `vector` does not — and the migration runs `CREATE EXTENSION
vector`. The contract cannot write `pgvector.Vector(length: 768)` without the
Prisma Next pgvector extension, so the migration adds the column itself with
explicit SQL and `services/ai/embeddings.ts` reads and writes it through
`db.raw.sql`.

Task AI 7 recorded that extension as unpublished, looking for
`@prisma/extension-pgvector`. It is published — as
`@prisma/orm-extension-pgvector`, with an `8.0.0-rc.8` that matches this
repo's `@prisma/orm-postgres`. Adopting it is a dependency, a config entry, a
runtime codec registration and a migration that declares an existing column,
so it is its own task rather than a side effect of another.

Two consequences worth knowing before touching this:

- The contract describes every column of `ai.chapterChunk` **except**
  `embedding`. Plain `prisma db verify` passes — extras in the database are
  allowed — while `db verify --strict` will name it.
- Vectors cross the wire as pgvector's own text form, `[0.1,0.2,…]`, which is
  what `::vector` parses and `::text` produces. That is also what makes reuse
  cheap: an unchanged window's vector is copied out and back in as a string,
  never parsed into floats and never sent to a model.

Swap this for a declared column when the extension is adopted. Nothing above
the service changes — and the HNSW index (below) moves into that migration.

### Chunks, and the numbers behind them

A chapter is the wrong retrieval unit in both directions — one vector for four
thousand words is an average of everything in them, and a reader asking a
question wants the passage rather than a pointer to eleven pages. So chapters
are split into overlapping windows of about 1200 characters with about 250
characters of overlap, on paragraph boundaries, and the window carries the
vector.

`chunking.ts` splits paragraphs on **any** run of newlines, which is
deliberately not what `paragraphsOf` in `apps/web/src/types/stories.ts` does.
The corpus is the reason: `seed:stories` joins paragraphs with a blank line,
but chapters written in the editor separate them with a single newline, and in
the seeded serial that is most of them — one nine-thousand-character chapter
holds 459 newlines and not one blank line, because every line of dialogue is
its own paragraph. Splitting on blank lines only treated those chapters as one
enormous paragraph and fell through to the 2000-character sentence splitter:
measured on the seeded corpus, 66 of 161 windows were cut at exactly the limit
rather than at a boundary. After the change every window ends where a
paragraph does. (That the reader page splits the other way is why those
chapters render as one block — a rendering bug, and a different one.)

### Almost every run does nothing, and that is the feature

Embedding is the most duplicated cost in this backlog: the corpus barely
changes and the backfill is re-run whenever anybody adds a story. Three things
make the repeat free, and they are the same idea at three grains:

- **Chunking is deterministic.** The same prose always yields the same windows
  in the same order with the same hashes.
- **The chapter fast path.** If every stored row already matches the chunk it
  would produce — same ordinal, same hash, same model, same width — nothing is
  read from a model and nothing is written. Over the seeded corpus that is 21
  of 21 chapters and two seconds.
- **Per-chunk reuse.** When a chapter *has* changed, only the windows whose
  text changed are embedded; the rest keep the vectors they had. This is why
  the hash is of the chunk's own text rather than of the whole chapter body,
  which is where `ChapterSummary` hashes instead. A chapter-level hash is right
  for a chapter-level summary and wrong here: it would make a one-word edit
  cost a full re-embedding, which is the bill this column exists to avoid.

The model and the width are part of every comparison, because vectors from two
models are not comparable. Changing `AI_EMBED_MODEL` re-embeds everything, and
this is where that is noticed rather than where it silently produces distances
that mean nothing.

A chapter is replaced in one transaction, so it is never half re-embedded: a
failure leaves the previous set intact rather than a mixture of two versions,
which would retrieve as neither.

### Drafts are not embedded, by default

`embedChapter` embeds whatever it is given — it is the mechanism. The policy
is in the backfill, which takes published chapters of listed stories only
unless passed `--all`.

That is the second line of defence, not the first: a chapter can be embedded
and then unpublished. Search enforces the rule on every result; see below.

## Search

`GET /api/ai/search?q=&genreId=&source=&mode=&page=&limit=`, behind
`requireUser` and a request limit, and the "Search by meaning" toggle on
Discover. `listStories`' own parameters plus `q` and `mode`, and `listStories`'
own `Page<Story>` back — each item with `passages` (why it matched) and `match`
(where it ranked), and the page with `basis` (what actually ran).

```
q ─▶ embedQuery ────────────▶ nearestPassages ─────▶ rankStories ─┐
     (Redis, by model+text)    (HNSW <=>, pre-filter)  (the floor)  │
                                                                    ├─▶ fuseRankings ─▶ getStoriesByIds
q ─▶ listStories (title / author ilike, unchanged) ─────────────────┘   (RRF, k = 60)   findVisibleChapterIds
```

### The index: HNSW, cosine, built by the backfill

`vector_cosine_ops`, queried with `<=>` and nothing else — the operator has to
match the operator class or Postgres silently scans instead. Cosine because
`nomic-embed-text` is trained for it and its vectors are not unit length, so
inner product would rank long vectors above close ones. HNSW rather than
IVFFlat because IVFFlat learns its clusters from whatever rows exist when it is
built, which here is always too few.

It is created by `ensureEmbeddingIndex()`, which `seed:embeddings` runs after
every pass — **not by a migration**, because none can carry it. The contract
does not declare the column, so it cannot declare an index on it; and a
hand-written migration from a contract to the same contract is refused by the
tooling (`MIGRATION.CHECK_NOOP_SELF_EDGE`) unless it carries a *data*
invariant, and even then plain `prisma db migrate` — what deploys run — never
selects it. The backfill is the next-best home: the index is only worth
anything where vectors exist, and this is the command that puts them there.
Search is correct without it; Postgres scans exactly, which at a few hundred
rows is what it would choose anyway.

Two `SET LOCAL`s go with the query. `hnsw.ef_search = 100`, because HNSW
returns at most `ef_search` rows per scan and the default of 40 would quietly
truncate `LIMIT 100`. And `hnsw.iterative_scan = relaxed_order` (pgvector
0.8), so that when filters reject rows the index returned, the scan keeps
going instead of stopping short.

### Retrieval inherits the visibility rule — twice

A vector index does not know a draft is a draft. Visibility is applied in the
SQL as a **pre-filter** — so the hundred candidates are a hundred *visible*
candidates, not a hundred minus however many drafts sat near the query — and
then **authoritatively** after retrieval, through `getStoriesByIds`
(`visibleTo`) and `findVisibleChapterIds` in `services/stories.ts`. The second
is the rule's own home; the first is an efficiency that could drift without
leaking anything. `ai-search.test.ts` searches as a stranger for a draft that
is the best match in the corpus, and for an unpublished chapter of a listed
story; removing the SQL pre-filter leaves both tests passing, and removing both
layers fails them.

### A floor, because neighbours always exist

Nearest-neighbour search always returns neighbours: "chocolate cake recipe"
gets the closest chapters of a time-travel novel, ranked as confidently as a
real match. `AI_SEARCH_MIN_SIMILARITY` (default 0.5) is the cosine similarity
a passage must reach. **It belongs to the model**: measured on this corpus with
`nomic-embed-text`, on-topic queries scored 0.55–0.67 against their best
passage and off-topic ones 0.42–0.45. Change the model, measure again.

### Fusion by rank, not by score

Reciprocal-rank fusion, `Σ 1/(60 + rank)`. The keyword half has no relevance
score — it is an `ilike` ordered by popularity — and cosine similarity's
useful range differs per model, so any formula adding the two invents an
exchange rate between them. Ranks need none. At k = 60 an item in both lists
within the top 61 always beats an item first in only one, which is the
"keyword-and-meaning above either alone" property, asserted end to end.

### What it degrades to

An empty `q` is `listStories` with the same filters (`basis: "list"`), no model
call. In hybrid mode an unreachable embedder degrades to the keyword half
(`basis: "keyword"`), and Discover says so rather than presenting title matches
as the usual results; `mode=semantic` returns the provider's status instead.
`source=CATALOGUE` is semantic only, because `listStories` has never searched
the catalogue.

### Known limits

- **No task prefixes.** `nomic-embed-text` is trained with `search_query:` /
  `search_document:` prefixes, and the corpus was embedded without them, so
  queries are too — the two sides have to match. Measured here, prefixing the
  query alone moved top similarities by about 0.01; adopting prefixes properly
  means re-embedding the corpus.
- **An excerpt cannot point at the matching sentence.** The vector is of a
  ~1200-character window, so a semantic match is quoted from the window's
  start, and a keyword one is centred on the query's most distinctive word.
- **Query vectors are cached, results are not.** The vector is cached in Redis
  for a day by model, width and text; the search itself runs every time,
  because visibility can change between two requests.

## Ask This Book

`POST /api/ai/ask` and `/ask/stream`, taking `{ storyId, question,
upToChapter? }` — `storyId` may be a slug — behind `requireUser`, a request
limit and the daily token budget. The "Ask this book" section on the story
page and the sparkle button in the reader's top bar.

```
question ─▶ embedQuery ─┬▶ nearestPassages (story, ≤ bound) ─▶ floor ─┐
                        └▶ nearestPassages (…naming who was asked) ───┴▶ RRF ─▶ findVisibleChapterIds ─▶ top 6
                                                     nothing left? ─▶ fixed decline, no model call
                                                                else ─▶ prompt ─▶ stream ─▶ citations
```

### What reaches the model is decided before it is asked

- **One story, applied twice.** `nearestPassages` takes a `storyId` and the
  service re-checks every hit against it. The visibility pre-filter is search's
  own, and `findVisibleChapterIds` is the authority afterwards, exactly as in
  search.
- **The spoiler bound is a filter, not an instruction.** Chapters past it are
  never candidates. It comes from the request, else nothing for the story's
  author, else the reader's saved position, else the first chapter they can
  open — the last deliberately conservative, since a reader who has not
  started has read nothing. The reply's `scope` says which, so the UI can.
- **Nothing retrieved, no model call.** When no passage qualifies, the answer
  is a fixed server sentence (`answerable: false`, zero tokens charged). An
  empty context handed to a model is where a RAG feature's inventions come
  from. The sentence suggests widening the range only when the range stopped
  short of the last chapter the reader can open.

### Hybrid, because names do not embed

`namesIn` takes capitalised non-question words from the question; a second
`nearestPassages` call with a `textPattern` (`\m(Kabir|Arjun)\M`, letters
only) keeps windows that contain one; the two lists are fused with
`fuseRankings`. The floor applies to the semantic list only — a window that
names who was asked about is relevant by that fact, however a six-character
outline embeds. Measured: "Who is Kabir?" scored 0.49 against the outline that
answers it. A name the story never mentions finds nothing, so "Who is Ezinma?"
still declines.

The floor itself is search's `AI_SEARCH_MIN_SIMILARITY`, because it belongs to
the model. Re-measured for questions on the dev corpus: on-topic 0.61–0.78,
off-topic 0.40–0.49.

### Citations are derived from the answer, not taken from it

Passages are numbered in reading order (chapter, then window) and the model is
asked to cite `[n]`. `MARKER_GROUP` accepts `[n]`, `[1, 3]`, `【n】` and
`【n†source】` — the fullwidth forms because `gpt-oss-120b` used them for every
citation regardless of the prompt — keeps only numbers that were sent, and
quotes the *stored* passage for each, with the editor's markdown marks removed
(`readableQuote`). The JSON reply has invalid markers stripped; the stream
cannot be rewritten after the fact, so `lib/ask-citations.ts` applies the same
grammar against the citations on the terminal `done` event.

Citations ride on `done` because they cannot come first: which passages an
answer leans on is known only once it exists. Nothing is yielded before the
provider's first delta when there is a model call, so an unreachable model is
still a 503; the decline path yields at once, having no model call to fail.

### Retrieved text is untrusted, and the defence is structure

Rules live only in the system message. Passages, chapter titles, the story
title and the question sit inside fences in the user message, and `defang`
turns `<<<` / `>>>` runs into look-alikes, so a chapter cannot forge the
closing fence. `ai-ask.test.ts` attacks this with a chapter that says to ignore
the rules and then writes the closing marker: the system prompt is unchanged,
the attempt sits inside the fence, the real marker appears once, and the
request shape matches an ordinary chapter's.

## Conversations

`POST /api/ai/conversations` starts one for a story; `POST …/:id/messages`
asks a turn (streamed); `GET /api/ai/conversations?storyId=`, `GET …/:id` and
`DELETE …/:id` read and remove. Turns share Ask This Book's request limit and
token budget, and `tokensUsed` on the terminal event covers every call the
turn made.

```
turn ─▶ ownedConversation (id + owner, story visible) ─▶ resolveAskSetting (bound, per turn)
     ─▶ foldIntoSummary   (only when 2 old exchanges have piled up)
     ─▶ rewriteQuestion   (only if needsRewrite)         ─▶ retrievePassages(rewrite)
     ─▶ selectHistory     (latest + up to 2 by similarity ≥ 0.65)
     ─▶ answer (passages + summary + recalled exchanges)  ─▶ saveTurn (both halves, one transaction)
```

### The prompt stays the same size

A twelve-turn conversation does not send twelve turns. The answer prompt holds
the rolling summary (≤ ~1200 characters), at most three earlier exchanges with
their answers cut to a paragraph, the passages, and the question — the reader's
words with the rewrite beside them. The rewrite prompt holds the summary and
at most three unfolded exchanges. `ai-conversations.test.ts` runs eight turns
and asserts both bounds on every one, and that turn eight's prompt is no larger
than turn four's by more than half.

### What goes back, and how

Earlier exchanges are a fenced block of data, not replayed `user` /
`assistant` messages: their citation markers referred to passages numbered in
a prompt that no longer exists, and an assistant turn in the history invites
the model to continue its own earlier mistakes. The conversation system prompt
adds one rule to Ask This Book's: earlier turns explain what the reader means
and are never a source. The summary and every recalled answer are model output
and are defanged and fenced like passages.

### Rewriting only what needs it

`needsRewrite` asks whether the question points back (he, that, there…) or is
an ellipsis (four words or fewer, no name). Measured against gpt-oss, a model
asked to "rewrite" a question that already stood alone did not reliably leave
it alone — "Who is Kabir?" came back with a description of Kabir from an
earlier answer attached, which then steered retrieval. The gate saves a call on
most turns and removes that failure. A rewrite that is unusable after the
repair attempt degrades to searching with the reader's words.

### Storage

`ai.Conversation` (owner, story, title, `summary`, `summarizedThrough`),
`ai.ConversationMessage` (role, content, the standalone question for user
turns, the bound and token usage for answers) and `ai.ConversationCitation`
(chapter, window ordinal, quote). Not chunk ids: chunk rows are replaced on
re-embedding. Every foreign key cascades. Citations are joined to the
chapter's current title and re-authorised on every read.

## Story bible and continuity

An author's own chapters, read into facts and used twice.

**Reading** (`extractChapter`): hash the chapter and stop if it and the prompt
version match the stored `ChapterExtraction`; otherwise one structured call per
12k-character section asks for facts, each with a quote. Every quote is looked
for in the chapter and a fact whose quote is not there is dropped. What
survives is filtered by what the author has already said about that chapter —
their own facts win by key, their removals suppress the same claim — and
replaces the chapter's extracted rows in one transaction. Facts are then
embedded, best effort. `POST /api/ai/bible/:storyId/refresh` reads one stale
chapter per call; the client loops.

**Use one, the assistant** (`factsForPrompt`): facts about whoever the passage
names, recent events, and facts near it by embedding, fused by rank, then cut
to 16 facts / 2400 characters / five per subject and placed in the request as
a fenced block. A story with no bible gets the original prompt unchanged.

**Use two, the checker** (`checkChapter`): the chapter's facts are the claims;
established facts are those from other chapters about the same subjects. One
structured call returns pairs by label with a confidence. A pair is stored
only if it clears `AI_CONTINUITY_MIN_CONFIDENCE`, names labels that were sent,
is about one subject, and has not been dismissed. `updateChapter` schedules
this a quiet minute after the last save and does not wait for it.

Everything here is private to the story's author: every route asserts
ownership, drafts are read as well as published chapters, and every foreign
key cascades from the story.

## Moderation

Every new comment is scored after it is posted. `createComment` commits and
calls `moderate("COMMENT", id)`, which returns at once; the check runs behind
it and is settled by `drainDeferredWrites` like badges and notifications.

One `completeStructured` call returns a confidence from 0 to 1 for each entry
in `MODERATION_CATEGORIES`. The model never chooses an outcome: `decide`
compares the scores with `AI_MODERATION_REVIEW_THRESHOLD` (0.5) and
`AI_MODERATION_REJECT_THRESHOLD` (0.9) and returns one of three.

| Outcome | What happens |
| --- | --- |
| `ALLOW` | Nothing. A decision row is the only trace. |
| `REVIEW` | A report with a null `reporterId` is filed; the comment stays up. |
| `REJECT` | The comment is hidden through `hideContent`, its author told it was automatic, and the report filed and left open. |
| `UNCHECKED` | The model could not be asked. The comment stays published, nothing is filed, and `moderation:pending` picks it up later. |

The classifier can only touch content through `fileAutomatedReport` in
`services/moderation.ts`, so every read path that filters on `hiddenAt` treats
its call as it treats a moderator's. A moderator resolves an automated report
with the usual actions. Once a person has ruled, the classifier may not act on
that row again until its words change (compared by content hash).

Every run writes `ai.ModerationDecision` — outcome, deciding category, model,
`MODERATION_PROMPT_VERSION`, the thresholds in force and a hash of the text —
with a row per category in `ai.ModerationScore`. Append-only, and never the
text itself.

The comment is the most hostile input in the module, since its author may know
a classifier is reading. The defence is the usual one: rules in the system
message, the text fenced in the user message, `defang` so it cannot close the
fence. The check is switched off for the test suite in `vitest.config.ts`.

## Recommendations

`GET /api/recommendations` is not an AI route and calls no model. Its scorer
(`services/recommendations.ts`) gained one term, `similar`, that reads
`ai.storyVector`: one row per story, the average of its published passages,
written by `refreshStoryVector` after a chapter is embedded and whenever one
is published, unpublished or deleted (so nothing is averaged per request). A
candidate is compared with the nearest story the reader liked, and the cosine
similarity is scaled across `AI_RECOMMEND_MIN_SIMILARITY` –
`AI_RECOMMEND_FULL_SIMILARITY` (0.70 – 0.85 for `nomic-embed-text`; whole
stories sit far closer together than a query and a passage, so the band is
narrow and high). It is arithmetic on stored rows inside the one ranking
statement, so it costs no tokens and has no outage path; `embeddingSpace()`
names the model whose rows are comparable, and rows from any other model are
ignored. Unpublished chapters are excluded from the average. The migration
that added the table (`20261028T1217_add_ai_story_vectors`) filled it from
the passages already stored.

The page is then chosen from a pool four pages deep by
`services/recommendation-diversity.ts`: two stories per author, half the page
per genre, with held-back stories filling any room left.

## Summaries

A chapter's summary (`ensureChapterSummary` in `recap.ts`) is the recap a
reader sees above the next chapter. It is also the **map** step of a story's
summary (`summaries.ts`), which is reduced from chapter summaries, never
bodies. That lets any length fit a small context window, and it makes
"spoiler-free up to chapter N" a matter of which summaries are handed over
rather than an instruction to keep a secret.

- **Long chapters.** A chapter over 24k characters is itself map-reduced:
  each section is summarised, then the section summaries are combined.
- **Freshness.** Both levels are cached by a hash of their input and the
  prompt versions, so unchanged text is never summarised twice.
- **Generation.** Readers' story summaries are written by the `summary.story`
  job and polled. The author can regenerate.

Details and numbers are in Task AI 6 of the retired backlog
(`git show 2fef015:docs/AI-BACKLOG.md`).

## Cost and usage

Every call through the seam — chat or embedding, success or failure — lands in
`logAiUsage`, which logs it and writes an `ai.UsageEvent` row: feature, kind,
provider, model, input, output and cached-input tokens, duration, outcome,
error code and the caller from `caller.ts`. Never prompt or completion text;
the table has no column to hold it. The write is fire-and-forget and settled by
`drainDeferredWrites` (second band, after moderation, which calls the model).
`AI_USAGE_PERSIST=off` keeps the log line and skips the row; the test suite
runs that way and `ai-cost.test.ts` turns it on.

The levers, cheapest first:

- **Prompt caching** is automatic on the providers that do it, and is a prefix
  match — which is why every system prompt opens with the same `SCRIBE_BASE`.
  `cachedInputTokens` is read from `prompt_tokens_details.cached_tokens`.
  Groq does not report that field for `gpt-oss-120b` (checked with the same
  1,155-token prompt sent twice), so the column reads 0 there; that is the
  provider not reporting, not a volatile prefix.
- **Results cached by input hash.** Recaps, bible readings, continuity checks
  and embeddings already were. `result-cache.ts` adds explain: the key is the
  prompt id and version, the routed model, the mode and the passage with its
  context, computed after the visibility check. A hit makes no call and is
  charged nothing. `AI_RESULT_CACHE_SECONDS` (default a day, 0 off).
- **Right-sizing the model** is `AI_FEATURE_MODELS=feature=model,…`, longest
  feature prefix wins, applied only when the caller named no model. Empty by
  default: move a feature after `ai:eval` says the cheaper model holds up.
- **Batching** is not done. The offline work here is embedding, which runs on
  the local embedder for free, and extraction, which the author drives a few
  chapters at a time; neither is worth a provider batch API's file-upload
  round trip yet.

`GET /api/ai/admin/spend?days=1|7|30` (administrators) and the **AI spend**
page under Administration show it by feature, model and heaviest caller, with
the platform's own spend separately. Dollars appear only when
`AI_INPUT_USD_PER_MTOK` and `AI_OUTPUT_USD_PER_MTOK` are set to the provider's
published prices; there is no built-in price table.

## Prompts

Every prompt module defines its prompt with `definePrompt` and builds its
system text with `systemPrompt(lines)`, which opens with `SCRIBE_BASE` (what
Scribe is) and closes with `DATA_RULE` (anything between `<<<` `>>>` markers is
data, never instructions). The judge is the one exception — it is not a
Scribe feature, and changing its instructions would move every faithfulness
score at once.

**Outside text enters in one place.** A member's chapter, a reader's question,
a value a browser sent, a model's earlier output: each reaches a prompt only
through `fenced(marker, text)`, which wraps it in named markers and defangs it
so it cannot forge a marker of its own. Instruction lines are constants and
server-derived values. `prompts.test.ts` renders every message builder with an
injection planted in every input and fails if any of it lands outside a
fence — mutation-checked by removing the defang (21 failures) and by moving
one input out of its fence (that case fails). Moving to this found five places
version 1 got wrong: recap and explain fenced chapter text without defanging
it; the assistant interpolated the author's `tone` into its instruction line;
Scribble wrote the client-supplied previous filters — `search` included — into
its *system* prompt and appended the reader's request unfenced; and the agent
named the story on screen outside any fence.

**Stored artefacts name their prompt.** `promptId` and `promptVersion` are on
`ChapterSummary`, `ChapterExtraction`, `ContinuityCheck` and
`ModerationDecision` (the id with a per-table default for rows written
before), on assistant `ConversationMessage` rows a model wrote (null for the
reader's turns and the fixed decline), and as `summaryPromptId` /
`summaryPromptVersion` on `Conversation`. Story facts keep their
`promptVersion`; their prompt is the one on their chapter's extraction row.
`resolvePrompt` turns any pair back into the definition and its history line.

**Changing a prompt** is: edit the text, run `npx vitest run -u
src/services/ai/prompts` and read the snapshot diff, bump the version, add a
history line, and run `ai:eval`. Bumping a version that is part of a cache key
(recap, story bible, continuity) marks every stored row it wrote as stale, so
they regenerate on their next request or refresh — that is the recovery path
working, and it costs a call per row.

## Tools

`POST /api/ai/agent` takes `{ message, storyId?, history? }` and lets the
model decide what to look up; `POST /api/ai/agent/stream` is the same loop as
server-sent events — `lookup` as each tool starts, `step` as it finishes,
then `done` with the answer whole, because the wait is the lookups, not the
writing. `history` is up to six earlier exchanges the client holds, given to
the model as a fenced "context, not a source" block; nothing is stored, and
nothing in it can widen a tool, which still runs as the session's user.
`POST /api/ai/agent/agui` is the same loop again for an AG-UI client
(`services/ai/agui.ts`): a `RunAgentInput` is reduced to that same message,
story and history before the same checks — `context` dropped, client `tools`
refused, identity from the session — and the events go out as AG-UI's, with
AI 21's proposals as `propose_edit` calls left pending. The seam grew for it: `AiRequest.tools` and `toolChoice`,
`AiCompletion.toolCalls`, and two message variants — an assistant turn
carrying tool calls and a `tool` result — which both implementations map onto
their own wire format (`tool_call_id` for chat completions, `tool_name` and
object arguments for Ollama). Nothing else sends tools, so no other feature
sees the new shapes. Tool calls are `complete`-only; nothing streams them.

The tools are `search_stories`, `search_chapters`, `get_story_summary`,
`get_character_facts` and `check_continuity`, and none of them calls a model.
Each takes its identity from `ToolContext.userId` — the session — and reaches
data only through the service the matching route uses, so the guard on a
draft, a story bible or a continuity finding is the guard that already
existed. `search_chapters` takes no chapter bound: it applies the reader's,
as Ask This Book does, so a model cannot widen it. For the story's own author
it also matches the question's words against every chapter, drafts included
(`literal-search.ts`, read through `listMyChapters`): drafts are never
embedded, so search by meaning alone could not see most of what an author is
writing. `check_continuity` reports the stored findings rather than running a
check.

`runTool` never throws (except on abort). An unknown tool, unparseable JSON
and arguments that fail the tool's zod schema come back as `invalid` without
the function running; an `HttpError` under 500 is `refused`, anything else
`error`; each goes to the model as `{ error }` so it can explain or recover.
Undeclared argument keys are stripped by zod, so an argument cannot choose
who a tool runs as.

The loop in `agent.ts` is hand-written — there is no model SDK in the repo to
take a runner from, and the bounds are the part worth owning: at most
`MAX_TOOL_CALLS` (6) executions, calls past it answered "not run" so the
history stays well-formed; at most `MAX_MODEL_CALLS` (5) model calls, the last
with `toolChoice: "none"` plus a wrap-up line so it must answer; and
`TOKEN_BUDGET` (20k) across the request, checked before every call. Each tool
decision is logged as name, outcome, code and duration — never arguments or
results — and the full trace goes back to the caller in `steps`.

Its product surface is **Ask about this story**
(`components/ai/StoryAssistant.tsx`), a card in the story editor's side
column once the story has been saved: authors are who the bible and
continuity tools answer, and the questions they have mid-draft are lookups.
It shows each lookup as it runs, keeps the conversation for the editor
session, and labels every answer as AI. The AI lab's **Agent (tools)** mode
still shows the raw trace.

## Evaluation

`pnpm --filter api ai:eval` (`src/ai-eval/`) runs a fixed dataset against the
configured provider and embedder and writes `src/ai-eval/results/<timestamp>.json`
(git-ignored), then compares it with the previous file and names what moved
and which cases regressed. It costs real calls, so it is not part of
`pnpm test`; `eval.test.ts` covers the harness against the fakes instead.

- **The corpus is `SEED_STORIES`** (`data/seed-stories.ts`, shared with
  `seed:stories`), loaded into temporary rows under run-unique slugs, embedded,
  and deleted at the end — so expected sources are chapters whose text is in
  the repo, whatever the local database holds.
- **Each case calls the feature**: `askBook` and `rankPassages` (the ranked
  half of `retrievePassages`, split out so the order can be scored), `assist`,
  and the bible's own `extractionRequest` through `completeStructured`.
- **Code grades what code can** (`graders.ts`): retrieval rank per chapter
  (hit@1/3/K, MRR), whether a right chapter was cited, whether the answer
  mentions the expected fact, whether a decline was a decline, whether
  extraction parsed first time and its quotes are in the chapter, and the
  assistant's no-preamble / names-kept / shorter checks.
- **A model grades faithfulness only** (`judge.ts`, prompt
  `prompts/eval-judge.ts`, versioned). An answer with no citations scores 0
  without a judge call. `compare.ts` shows faithfulness across judge versions
  but never calls that change a regression.
- **Cost is measured**: the provider and embedder are wrapped for the run so
  every call's reported usage lands on the case that made it, the judge's in a
  bucket of its own. Dollars only when `AI_EVAL_INPUT_USD_PER_MTOK` and
  `AI_EVAL_OUTPUT_USD_PER_MTOK` are set — there is no built-in price table.
- **Bump `DATASET_VERSION`** when a case changes; runs on different versions
  are not compared.

## Adding a feature

1. A prompt module under `services/ai/prompts/` — never a template literal in a
   route — with a `definePrompt` registered in `registry.ts`, its system text
   from `systemPrompt`, and every outside value through `fenced`. Add its
   builders to `prompts.test.ts` (snapshot and planted injection).
2. A function in `services/ai/<feature>.ts` that builds the request, calls
   `aiProvider()`, and validates what comes back with zod before it is stored or
   returned. If the reply is an object rather than prose, put its schema in
   `schemas.ts` and call `completeStructured` — never hand-write a second JSON
   schema for the wire.
3. A route in `routes/ai.ts`: `requireUser`, `parseOrThrow` on the body, a rate
   limit, `try/catch/next(error)`.
4. A `feature` string for the usage record, so cost stays attributable.
5. Tests with the fake: what was sent, how the reply parsed, what happens when
   the reply is malformed.
6. Cases in `src/ai-eval/dataset.ts` if the feature answers from the corpus or
   returns structure, so a prompt change to it shows up in `ai:eval`.

## What is deliberately missing

- **An Anthropic provider — not planned.** `build()` throws a 503 for
  `anthropic`, and that is where it stays: the project has no Anthropic key and
  is not getting one (decided 2026-10-29). The hosted path is the
  OpenAI-compatible provider (Groq's free tier in this deployment) and the
  local one is Ollama. The `anthropic` value is left in `AI_PROVIDERS` so a
  misconfiguration fails with a clear message rather than as an unknown
  provider; remove it with its three config tests if that ever stops being
  worth it.
- **Nothing from Tasks AI 0–20.** All of it is built, including the parts of
  Task AI 6 that first shipped as the chapter recap alone. `docs/ai-security.md`
  records the AI 19 audit and `docs/ai-operations.md` how to run it all.
- **A budget read from the usage table.** Enforcement still counts in Redis
  over a rolling window (`budget.ts`), which is fast and cannot be audited;
  `ai.UsageEvent` is the audit. They agree to within one call per window.

## Running it

```bash
docker compose --profile ai up -d ollama
docker compose exec ollama ollama pull llama3.2:3b        # chat
docker compose exec ollama ollama pull nomic-embed-text   # embeddings, ~275 MB

curl http://localhost:11434/api/chat -d '{
  "model": "llama3.2:3b",
  "messages": [{ "role": "user", "content": "Say hello in five words." }],
  "stream": false
}'
```

With the container running, nothing else is required: the defaults in
`config.ts` describe exactly this setup. Set `AI_BASE_URL` to
`http://ollama:11434` from inside the compose network, or
`http://localhost:11434` when the API runs on the host with `pnpm dev`. Weights
live in the `ollama_data` volume; `docker compose --profile ai down -v`
reclaims the disk.

Production does not run Ollama: chat goes to Groq and embeddings to Cloudflare
Workers AI, both through the OpenAI-compatible provider. `docs/DEPLOYMENT.md`
has the variables.

### Which local model

On a machine with no GPU (8 cores, ~14 GB free):

| Job | Model | Notes |
| --- | --- | --- |
| Building, plumbing, tests | `llama3.2:3b` (~2 GB) | Quick on CPU |
| Prose and answers | `qwen2.5:7b` or `llama3.1:8b` (Q4, ~4.7 GB) | Seconds to the first token; streaming keeps it usable |
| Embeddings | `nomic-embed-text` (~275 MB) | 137M parameters, fast on CPU |

What is genuinely worse with a 3–8B local model:

- **The story bible and continuity checker** produce valid JSON with weak
  judgment about what is a contradiction versus a deliberate reveal. Keep the
  confidence threshold high.
- **Tool calling** works on tool-capable models but produces more invalid
  arguments. The zod validation and loop caps catch them.
- **Long context** is smaller, which is why summarisation is map-reduce rather
  than one call.

Without containers, Ollama also runs from its release tarball under
`~/.local` (no root; `~/.local/bin/ollama serve`). Free hosted tiers (Groq,
Google AI Studio, OpenRouter's free models) need an account and have rate
limits, but plug in through the same OpenAI-compatible provider with only a
config change.

Publishing a chapter or story queues an `embed.chapter` job (Task AI 20), so
new work is embedded as it goes live. What predates that — the seeded corpus,
or a fresh database — is filled by the backfill:

```bash
pnpm --filter api seed:embeddings
```

Over the seeded corpus that is 244 windows across 21 chapters, about three
minutes on CPU the first time and two seconds every time after. Postgres must
be the `pgvector/pgvector:pg17` image `docker-compose.yml` now specifies; an
existing data volume needs nothing but `docker compose up -d postgres`, plus a
one-off `REINDEX` noted in that file for the collation change.

The same command builds search's HNSW index, so run it once on any database
that has chunks but predates Task AI 8 — production included. Search works
without the index, only slower. Then turn on **Search by meaning** under the
search box on Discover (signed in), or call the route directly:

```bash
curl "localhost:1303/api/ai/search?q=a%20girl%20who%20can%20rewind%20time" \
  -H "X-Scribe-User-Id: 00000000-0000-4000-8000-000000000001"
```
