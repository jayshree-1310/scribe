# Scribe

**Scribe** is a social reading and story publishing platform. Readers discover,
read and collect stories; authors write, publish and manage them; and AI helps
both along the way.

It runs in the browser, installs as an app, and has a desktop version for Mac,
Windows and Linux.

**Live app:** [scribe-web-7mpz.onrender.com](https://scribe-web-7mpz.onrender.com)

- [Features](#features)
- [Technologies](#technologies)
- [Services and apps we use](#services-and-apps-we-use)
- [Architecture](#architecture)
- [Getting started](#getting-started)
- [Everyday commands](#everyday-commands)
- [Documentation](#documentation)

## Features

**Reading**

- Read chapter by chapter, scrolling or as turning book pages, with a choice of
  page colour, font size and width
- Pick up where you stopped, keep a reading streak, and save stories to read
  offline
- Highlight passages, add private notes and make shareable quote cards
- Listen to a chapter read aloud by the browser
- Organise stories in a library and in public or private reading lists

**Community**

- Comment on stories, chapters and single paragraphs, and rate what you read
- Follow authors, and join book clubs, broadcast channels and writing challenges
- Earn badges and levels, and get notifications you can mute by type

**Writing**

- Write in a markdown editor with live preview, autosave, images, audio and
  video
- Publish now or schedule chapters, and invite beta readers by private link
- See views, reads and the most highlighted passages in analytics

**AI**

- **Scribble**, a chat assistant that recommends real stories from Scribe
- Ask This Book, explanations of a passage, recaps, and search by meaning
- For authors: a writing assistant, Idea Studio, story bible, continuity checker
  and an editor that suggests changes to accept or reject

**Accounts and safety**

- Email or Google sign-in, with optional two-step sign-in by authenticator app
- Reporting, a moderation queue and AI screening of new comments
- Light and dark modes, colour themes, and seasonal and birthday themes

[docs/FEATURES.md](docs/FEATURES.md) describes every feature in detail.

## Technologies

| Part                           | Built with                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| Web app                        | React 19, TypeScript, Vite, React Router, hand-written CSS                           |
| API                            | Node.js 22, TypeScript, Express 5, Zod                                               |
| Database                       | PostgreSQL 17 with `pgvector`, through Prisma ORM 8                                  |
| Sessions, rate limits and jobs | Redis 8                                                                              |
| Sign-in                        | JSON Web Tokens, Argon2 password hashing, Google sign-in, authenticator codes (TOTP) |
| Desktop app                    | Electron, electron-builder, electron-updater                                         |
| Tests                          | Vitest, Testing Library                                                              |
| Tooling                        | Docker Compose, pnpm workspaces, Turborepo, ESLint, Prettier, GitHub Actions         |

## Services and apps we use

| Service                                                                | What it does for Scribe                                                       | Settings                                      |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------- |
| [Render](https://render.com)                                           | Hosts the web app, the API and Redis                                          | `render.yaml`, `REDIS_URL`                    |
| [Neon](https://neon.tech)                                              | Hosts the PostgreSQL database                                                 | `DATABASE_URL`, `MIGRATE_DATABASE_URL`        |
| [Supabase](https://supabase.com)                                       | Stores uploaded images, audio and video                                       | `S3_*`                                        |
| [Groq](https://groq.com)                                               | Runs the AI model that reads and writes text                                  | `AI_*`                                        |
| [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/) | Turns text into embeddings, for search by meaning and similar stories         | `AI_EMBED_*`                                  |
| [Ollama](https://ollama.com)                                           | Runs AI models on your own machine, for local development                     | `AI_*`, `AI_EMBED_*`                          |
| Google Identity                                                        | "Continue with Google"                                                        | `GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_ID`   |
| [Brevo](https://www.brevo.com) or [Resend](https://resend.com)         | Sends password reset and email confirmation links; only one is needed         | `MAIL_*`, `BREVO_API_KEY` or `RESEND_API_KEY` |
| [GitHub](https://github.com)                                           | Holds the code, runs the checks, and hosts the desktop installers and updates | `.github/workflows/`                          |
| [Google Fonts](https://fonts.google.com)                               | Newsreader, Inter and Great Vibes                                             | None                                          |

None of these accounts is needed to run Scribe on your own machine.

## Architecture

```text
                     ┌──────────────────┐
                     │   React Client   │
                     │  TypeScript/Vite │
                     └─────────┬────────┘
                               │
                        REST API + SSE
                               │
                     ┌─────────▼────────┐        ┌────────────────┐
                     │    Node.js API   │───────▶│ Model provider │
                     │TypeScript/Express│        │ Ollama, or any │
                     └──┬────────┬────┬─┘        │ OpenAI-compat. │
                        │        │    │          └────────────────┘
       ┌────────────────┘        │    └─────────────┐
       │                         │                  │
┌──────▼───────┐         ┌───────▼──────┐   ┌───────▼──────┐
│  Prisma ORM  │         │    Redis     │   │ Disk  or  S3 │
└──────┬───────┘         │  sessions,   │   │uploaded files│
       │                 │ rate limits, │   └──────────────┘
┌──────▼───────┐         │  AI budgets  │
│  PostgreSQL  │         └──────────────┘
└──────────────┘
```

```text
scribe/
├── apps/
│   ├── api/                  # Node.js + Express + Prisma API
│   │   ├── src/
│   │   │   ├── routes/       # one thin router per resource (+ its tests)
│   │   │   ├── services/     # all logic and data access
│   │   │   │   └── ai/       # provider seam, Scribble, prompts, streaming
│   │   │   ├── lib/          # storage, jwt, redis, rate-limit, image, media,
│   │   │   │                 # mailer, one-time-token, slug…
│   │   │   ├── middleware/
│   │   │   ├── prisma/       # contract.prisma + generated contract types
│   │   │   ├── scripts/      # seed-books, seed-stories, seed-challenges, grant-admin
│   │   │   ├── test/         # TestApi harness
│   │   │   ├── app.ts
│   │   │   └── server.ts
│   │   ├── migrations/app/   # checked-in SQL migrations
│   │   ├── Dockerfile
│   │   └── package.json
│   │
│   ├── desktop/              # Electron shell: a window onto the live web app
│   └── web/                  # React + Vite client
│       ├── src/
│       │   ├── pages/        # incl. pages/author (the author studio)
│       │   ├── components/   # layout, ui, story, books, charts, ai, settings
│       │   ├── data/         # one *-api.ts per API service
│       │   ├── hooks/  lib/  types/
│       │   └── index.css
│       ├── Dockerfile
│       ├── nginx.conf
│       └── package.json
│
├── docs/                     # Reference docs, listed under Documentation
├── docker-compose.yml        # Development stack
├── docker-compose.prod.yml   # Production-style stack
├── render.yaml               # The deployed stack, as a Render blueprint
├── .env.example              # Root env, for the production-style stack only
├── turbo.json
├── pnpm-workspace.yaml
└── README.md
```

## Getting started

### 1. Install what you need

- [Git](https://git-scm.com)
- [Docker](https://docs.docker.com/get-docker/) 24 or newer, with Compose v2

Docker runs everything else: the database, Redis, the API and the web app.

### 2. Get the code

```bash
git clone https://github.com/jsargusoft/scribe.git
cd scribe
```

### 3. Create the settings files

```bash
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

Open `apps/api/.env` and fill in `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`,
which the API needs to start. Run this twice, once for each:

```bash
openssl rand -base64 48
```

Everything else is optional:

| To use             | Set                                                                                                    | Without it                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| Google sign-in     | `GOOGLE_CLIENT_ID` in `apps/api/.env` and the same value as `VITE_GOOGLE_CLIENT_ID` in `apps/web/.env` | Sign in with email and password                      |
| Real emails        | `MAIL_TRANSPORT` and its keys                                                                          | Emails, links included, are printed in the API log   |
| Cloud file storage | `S3_*`                                                                                                 | Uploads are saved on your disk                       |
| AI                 | A local model (step 6) or a hosted one with `AI_*`                                                     | AI features say they are unavailable; the rest works |

### 4. Start Scribe

```bash
docker compose up -d --build
docker compose run --rm api-migrate
```

The second command creates the database tables. Then open
**<http://localhost:1302>** and create an account.

| Service    | Address                                    |
| ---------- | ------------------------------------------ |
| Web app    | <http://localhost:1302>                    |
| API        | <http://localhost:1303> (check: `/health`) |
| PostgreSQL | `localhost:1301`                           |
| Redis      | `localhost:1304`                           |

### 5. Add sample content (optional)

```bash
docker compose exec api pnpm --filter api seed:books
docker compose exec api pnpm --filter api seed:stories
docker compose exec api pnpm --filter api seed:challenges
```

To make an account an administrator:

```bash
docker compose exec api pnpm --filter api admin:grant <username>
```

### 6. Turn on local AI (optional)

The models are a download of about 2.3 GB. In `apps/api/.env`, set
`AI_BASE_URL=http://ollama:11434`, then:

```bash
docker compose --profile ai up -d ollama
docker compose exec ollama ollama pull llama3.2:3b
docker compose exec ollama ollama pull nomic-embed-text
docker compose up -d api
docker compose exec api pnpm --filter api seed:embeddings
```

### 7. Run the desktop app (optional)

This needs Node.js 22 and pnpm 10 on your machine. It opens the live site unless
you point it at your own copy:

```bash
pnpm install
SCRIBE_WEB_URL=http://localhost:1302 pnpm --filter desktop dev
```

## Everyday commands

```bash
docker compose logs -f api                      # follow the API log
docker compose exec api pnpm --filter api test  # API tests
pnpm --filter web test                          # web tests (needs pnpm install)
docker compose up -d --build                    # rebuild after dependencies change
docker compose down                             # stop, keeping your data
docker compose down -v                          # stop and delete your data
```

Code changes show up without a rebuild.

## Documentation

| Document                                                                                                         | What is in it                                       |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| [FEATURES](docs/FEATURES.md)                                                                                     | Every feature in detail                             |
| [DEVELOPMENT](docs/DEVELOPMENT.md)                                                                               | Code layout, database, Docker and testing           |
| [API](docs/API.md)                                                                                               | Every API endpoint                                  |
| [DEPLOYMENT](docs/DEPLOYMENT.md)                                                                                 | Putting Scribe online                               |
| [ISSUES](docs/ISSUES.md)                                                                                         | Known issues and planned work                       |
| [SCRIBBLE](docs/SCRIBBLE.md)                                                                                     | How the chat assistant works, step by step          |
| [AI architecture](docs/ai-architecture.md), [operations](docs/ai-operations.md), [security](docs/ai-security.md) | How the AI features are built, run and protected    |
| [Content model](docs/content-model.md)                                                                           | Why books and stories are one thing in the database |
| [Load testing](docs/LOAD-TESTING.md)                                                                             | Testing Scribe under heavy use                      |
| [Desktop app](docs/DESKTOP-APP.md), [mobile app](docs/MOBILE-APP.md)                                             | How the desktop app is built, and the mobile plan   |

## License

This project is currently for personal learning and portfolio development.
