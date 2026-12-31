# Scribe — Developer notes

How the code is laid out, tested and built. To get Scribe running, see
"Getting started" in the [README](../README.md).

## How the API is layered

Inside the API the layering is strict, and the backlog's house rules hold every
task to it:

```text
routes/<name>.ts      thin: auth, Zod validation, status codes
services/<name>.ts    all logic, all database access
lib/                  cross-cutting seams: storage, jwt, redis, rate-limit,
                      image, media, mailer, one-time-token
middleware/           authenticate, current-user, error-handler
```

The `services/ai/` module sits beside those with the same discipline: one
provider interface, one place a client is constructed, and a missing model
server answers 503 instead of crashing the app — the whole API boots and serves
every non-AI route on a machine that has never heard of a model.
`docs/ai-architecture.md` traces a request through it.

## Database

Scribe uses **PostgreSQL** as its only datastore for application data, with
Redis alongside it for refresh sessions, rate-limit windows, one-time email
tokens and AI budgets — state that is allowed to expire. Losing Redis signs
everyone out and forgets some counters; it loses no content.

Prisma provides schema management, type-safe queries and migrations. The schema
lives in `apps/api/src/prisma/contract.prisma`, organised into namespaces
(`auth`, `content`, `engagement`, `gamification`, `challenges`, `clubs`,
`channels`, `library`, `notifications`, `moderation`); generated types land in
`src/prisma/contract.d.ts` via `pnpm --filter api contract:emit`, and every
schema change is accompanied by a checked-in migration under
`apps/api/migrations/app/`.

There is one work entity — `content.Story`. Catalogue books are `Story` rows
with an `isbn` and no chapters, which is why every social feature attaches to a
single model instead of two. `docs/content-model.md` records that decision.

## Search by meaning and the AI evaluation

One more is not sample content but derived from it — it embeds published
chapters so the AI retrieval features have something to search — Discover's
"Search by meaning" toggle, today. It needs the Ollama container and the
`nomic-embed-text` model (see `docs/ai-architecture.md` § _Running it_),
takes a few minutes the first time, and costs nothing on every run after: it
re-embeds only prose that has changed. It also builds the search index, so run
it once on any database embedded before semantic search landed.

```bash
docker compose --profile ai up -d ollama
docker compose exec ollama ollama pull nomic-embed-text

pnpm --filter api seed:embeddings          # from the host
```

Either place works. On the host the embedder defaults to
`http://localhost:11434`; inside the `api` container `docker-compose.yml` points
it at `http://ollama:11434` instead, since there the container's own localhost
has nothing listening — `docker compose exec api pnpm --filter api
seed:embeddings`.

To measure the AI features rather than read their output, run the evaluation.
It loads the seed stories into temporary rows (your database is left as it
was), asks the configured model a fixed set of questions with known answers,
and prints what moved since the last run — see `docs/ai-architecture.md`
§ _Evaluation_. It makes real model calls, so it is not part of `pnpm test`:

```bash
pnpm --filter api ai:eval                # add --no-judge to skip the faithfulness judge
```

## Docker

### Development

```bash
docker compose up -d --build         # start everything
docker compose logs -f api           # follow one service
docker compose exec api sh           # shell into a container
docker compose down                  # stop, keeping data
docker compose down -v               # stop and delete the volumes
```

### Optional: a local model server

Opt-in, because the image plus weights run to several GB. Nothing else needs
it: with no model server the app starts normally and only the AI routes answer 503.

```bash
docker compose --profile ai up -d ollama
docker compose exec ollama ollama pull llama3.2:3b       # ~2 GB
docker compose exec ollama ollama pull nomic-embed-text  # ~275 MB
```

### Production-style

`docker-compose.prod.yml` builds the same code as release images: the API
compiled to `dist/` with dev dependencies pruned, and the web bundle served by
nginx, which also proxies `/api` to the API. Neither app is bind-mounted and
no port but nginx's is published.

```bash
cp .env.example .env                 # root .env, used by this stack only
# fill in POSTGRES_PASSWORD, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET
# on a public server also set WEB_APP_URL, or emails and link previews
# point at localhost
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml run --rm api-migrate
```

The app is then served on `WEB_PORT` (8080 by default). Secrets have no
defaults on purpose: an unset one aborts `docker compose` with the name of the
variable rather than starting the stack with a known value.

### Images

| Image                 | Stages                                                             |
| --------------------- | ------------------------------------------------------------------ |
| `apps/api/Dockerfile` | `dev` (tsx watch) · `runtime` (compiled, non-root, health-checked) |
| `apps/web/Dockerfile` | `dev` (Vite + HMR) · `runtime` (static bundle behind nginx)        |

Both build from the repository root — the pnpm lockfile and workspace manifest
live there — and install with `--frozen-lockfile` so an image never silently
resolves a different dependency tree than your machine.

## Testing

Integration tests run the real Express app against a real database through
`TestApi` (`apps/api/src/test/harness.ts`), which tracks what a test created
and tears it down afterwards.

```bash
pnpm test                            # every workspace package
docker compose exec api pnpm --filter api test
docker compose exec api pnpm --filter api test routes/authoring
```

Covered today, across 75 test files: auth (incl. Google, two-step sign-in and
the password/email flows), account, books, library, stories, authoring and scheduled chapters,
uploads, storage, reading progress, highlights, clubs, channels, comments,
paragraph comments and ratings, public profiles and follows, beta readers,
reading lists, writing challenges, author analytics, badges, notifications,
moderation and the suspension guard on every write route, and preferences and
recommendations. On the AI side: the provider seam, Scribble, the writing
assistant, generation, summaries, recaps, Ask This Book and conversations,
search, the story bible, continuity, moderation, the agent and its tools,
cost and budgets, the job queue and ops, the security audit's checks, and the
eval harness's graders.

No test calls a real model provider — a fake one lives in
`services/ai/testing.ts` — and none writes to a real object store: the Vitest
config forces `S3_BUCKET` empty so a developer with credentials in
`apps/api/.env` does not have the suite upload to a live bucket.

The web app's tests (`pnpm --filter web test`) run in jsdom with Testing
Library, against a fake `fetch` (`apps/web/src/test/fake-api.ts`) rather than
mocked data modules, so each one drives the real API client — the session
bootstrap, the refresh-and-replay, the error messages — and the real data
module above it. Covered so far (21 files) includes `lib/api-client.ts`; the
notifications page and its rows, including optimistic writes rolling back;
the offline store and sync (`lib/offline.ts`); listen mode's narration;
quote-card drawing; highlight ranges and chapter paragraphs; and the sign-in,
sign-up and onboarding return path (`pages/auth-return.test.tsx`).

### Continuous integration

`.github/workflows/ci.yml` runs on every push to `main`, every pull request
and by hand from the Actions tab: typecheck, the web app's lint, the build, the
web app's tests, then the API suite against a fresh Postgres
(`pgvector/pgvector:pg17`) and Redis, migrated with `prisma db migrate`
exactly as a deploy is. No AI provider is configured there;
the suites that reach a model use the fake one. In CI a database the suite
cannot reach fails the run (`CI` is set), where locally it skips.

Not in CI yet: `pnpm format:check` (Prettier has not been applied to the whole
tree) and `pnpm lint` at the root (the API has no ESLint config).
