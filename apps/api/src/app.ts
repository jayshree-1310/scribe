// Load `.env` before anything else is imported. Several modules read their
// configuration at module scope — `lib/jwt.ts` throws outright if its secrets
// are missing — and until now the only `dotenv` import sat in `prisma/db.ts`,
// which happened to be pulled in first by `routes/auth.ts`. Any import added
// above that one broke startup. Loading it here makes the order irrelevant.
import "dotenv/config";

import express from "express";
import cors from "cors";
import helmet from "helmet";
import pinoHttp from "pino-http";
import { logger } from "./lib/logger.js";
import { invalidateReadCache } from "./lib/read-cache.js";
import { authenticate } from "./middleware/authenticate.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import accountRouter from "./routes/account.js";
import aiRouter from "./routes/ai.js";
import analyticsRouter from "./routes/analytics.js";
import authRouter from "./routes/auth.js";
import authSecurityRouter from "./routes/auth-security.js";
import authHandoffRouter from "./routes/auth-handoff.js";
import twoFactorRouter from "./routes/two-factor.js";
import authoringRouter from "./routes/authoring.js";
import betaRouter from "./routes/beta.js";
import booksRouter from "./routes/books.js";
import challengesRouter from "./routes/challenges.js";
import channelsRouter from "./routes/channels.js";
import clubsRouter from "./routes/clubs.js";
import engagementRouter from "./routes/engagement.js";
import gamificationRouter from "./routes/gamification.js";
import libraryRouter from "./routes/library.js";
import moderationRouter from "./routes/moderation.js";
import notificationsRouter from "./routes/notifications.js";
import preferencesRouter from "./routes/preferences.js";
import readingRouter from "./routes/reading.js";
import readingListsRouter from "./routes/reading-lists.js";
import recommendationsRouter from "./routes/recommendations.js";
import seasonsRouter from "./routes/seasons.js";
import shareRouter from "./routes/share.js";
import statsRouter from "./routes/stats.js";
import storiesRouter from "./routes/stories.js";
import uploadsRouter from "./routes/uploads.js";
import usersRouter from "./routes/users.js";
import {
  UPLOAD_ROOT,
  UPLOAD_URL_PREFIX,
  describeStorage,
  storageHealth,
} from "./lib/storage.js";
import { describeAiConfig, describeAiEmbedConfig } from "./services/ai/config.js";
import { aiHealth } from "./services/ai/health.js";
import { describeMail } from "./lib/mailer.js";

const app = express();

/**
 * `req.ip` is the socket peer unless Express is told how many proxies sit in
 * front. Left unset behind the Vite dev proxy or an nginx hop, every caller
 * looks like the proxy and the auth rate limits collapse into one shared
 * bucket that a single attacker can exhaust for everybody.
 *
 * `TRUST_PROXY` takes a hop count (`1` for one reverse proxy) or any value
 * Express accepts. It stays unset by default: trusting `X-Forwarded-For`
 * without a real proxy in front lets a client claim any address it likes and
 * mint itself an unlimited number of rate-limit buckets.
 */
if (process.env.TRUST_PROXY) {
  const hops = Number(process.env.TRUST_PROXY);
  app.set("trust proxy", Number.isInteger(hops) ? hops : process.env.TRUST_PROXY);
}

/**
 * `CORS_ORIGIN` takes a comma-separated allowlist. Left unset outside
 * production, every origin is allowed — what the Vite dev proxy expects. Left
 * unset in production, no cross-origin caller is: the refresh cookie is
 * `SameSite=None` there, so an open policy is one forgotten variable away from
 * any website being able to call the API as a signed-in reader. Same-origin
 * deployments (nginx in `docker-compose.prod.yml`) need no CORS at all.
 */
const corsOrigins = process.env.CORS_ORIGIN?.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

if (!corsOrigins?.length && process.env.NODE_ENV === "production") {
  logger.warn(
    "CORS_ORIGIN is not set: cross-origin browser requests to the API are refused",
  );
}

app.use(helmet());
app.use(
  cors(
    corsOrigins?.length
      ? { origin: corsOrigins, credentials: true }
      : process.env.NODE_ENV === "production"
        ? { origin: false }
        : undefined,
  ),
);
app.use(express.json({ limit: "256kb" }));
app.use(
  pinoHttp({
    logger,
    serializers: {
      /**
       * An AI request's query string is what a reader typed -- the search box
       * sends `/api/ai/search?q=...` -- and a request log keeps it for as long
       * as the logs are kept. The path stays, so a request can still be
       * traced; the words do not (Task AI 19, `docs/ai-security.md`).
       */
      req(req: { url?: string; query?: unknown }) {
        if (typeof req.url === "string" && req.url.startsWith("/api/ai")) {
          req.url = req.url.split("?")[0];
          delete req.query;
        }
        return req;
      },
    },
  }),
);

// Ahead of the routers, so identity is established once and no route can
// forget to look for it.
app.use(authenticate);

app.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    service: "scribe-api",
    // Which provider is selected and whether its credential is present. No
    // key, no URL; see `describeAiConfig`. Present so a deployment that is
    // still defaulting to the local provider can be spotted in one request
    // rather than inferred from a 503 that every AI failure shares.
    //
    // `status` beside it is the provider's health from recent calls -- `ok`,
    // `degraded` or `unknown` -- and never moves the top-level `status`: AI
    // being down must not take an app that works without it out of rotation
    // (Task AI 20, `docs/ai-operations.md`).
    ai: {
      ...describeAiConfig(),
      status: aiHealth(),
      // The embedder is configured separately (`AI_EMBED_*`) and serves Ask
      // This Book, the story bible and semantic search; `configured: false`
      // in production means it is still pointed at a local model server.
      embed: describeAiEmbedConfig(),
    },
    // Likewise for uploads: an object store and this instance's own disk are
    // indistinguishable from outside until a file vanishes on the next deploy.
    // `status` is the last write's outcome, and like AI's never moves the
    // top-level one: reading works with uploads down.
    storage: { ...describeStorage(), status: storageHealth() },
    // Which mail transport is live: `log` in production means password reset
    // and email verification silently send nothing.
    mail: describeMail(),
  });
});

/**
 * Uploaded files (avatars today, covers and chapter media later). Served from
 * this app so local development needs no object store, and behind
 * `helmet`'s defaults plus these two headers: a stored file must never be
 * *rendered* by the browser, only downloaded or drawn as an image, because
 * anything served from our own origin runs with our origin's privileges.
 */
app.use(
  UPLOAD_URL_PREFIX,
  express.static(UPLOAD_ROOT, {
    index: false,
    // Uploads are content-addressed by a random name, so a URL's bytes never
    // change and a long cache is safe.
    maxAge: "1y",
    setHeaders: (response) => {
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Content-Security-Policy", "default-src 'none'");
    },
  }),
);

/**
 * Clears the public read cache after a successful write to anything a story
 * card or the catalogue shows: an author's stories and chapters, an account's
 * name and avatar (printed on every card), and a moderator hiding a story or
 * a profile. On `finish`, so it runs after the handler's transaction has
 * committed -- see `invalidateReadCache`. Counters (views, likes, ratings)
 * are deliberately not here: they change on every read and are allowed the
 * cache's few seconds of lag.
 */
app.use(["/api/author", "/api/account", "/api/moderation"], (req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.on("finish", () => {
      if (res.statusCode < 400) invalidateReadCache();
    });
  }
  next();
});

app.use("/api/account", accountRouter);
/**
 * Reader preferences. A second router on `/api/account`, matching none of the
 * paths above; see the header of `routes/preferences.ts`.
 */
app.use("/api/account", preferencesRouter);
app.use("/api/ai", aiRouter);
app.use("/api/auth", authRouter);
// Passwords and email verification, split out of `auth.ts` to keep it
// readable. Two routers, one prefix: see the header of `auth-security.ts`.
app.use("/api/auth", authSecurityRouter);
// Signing the desktop app in through the browser; see `auth-handoff.ts`.
app.use("/api/auth", authHandoffRouter);
app.use("/api/auth", twoFactorRouter);
app.use("/api/author", authoringRouter);
/**
 * Author analytics. A second router on `/api/author`, matching none of the
 * authoring paths above; see the header of `routes/analytics.ts`.
 */
app.use("/api/author", analyticsRouter);
/**
 * Beta readers: invite links, joining, and private feedback. Its own prefix
 * because both sides use it -- the author managing readers and the readers
 * joining -- and neither belongs under `/api/author`.
 */
app.use("/api/beta", betaRouter);
app.use("/api/books", booksRouter);
app.use("/api/challenges", challengesRouter);
app.use("/api/channels", channelsRouter);
app.use("/api/clubs", clubsRouter);
app.use("/api/library", libraryRouter);
/**
 * Reading lists: a reader's curated, followable lists of stories. Not under
 * `/api/library`, whose every route is the caller's own private shelf.
 */
app.use("/api/lists", readingListsRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/reading", readingRouter);
app.use("/api/recommendations", recommendationsRouter);
/** Site-wide counts for the landing page; see `services/site-stats.ts`. */
app.use("/api/seasons", seasonsRouter);
app.use("/api/stats", statsRouter);
app.use("/api/stories", storiesRouter);
app.use("/api/uploads", uploadsRouter);
/**
 * Public profiles and the follow graph. Distinct from `/api/account`, which
 * serves the caller their own account and carries fields no stranger may see.
 */
app.use("/api/users", usersRouter);
/**
 * Comments and ratings, mounted at the root because their paths span both
 * `/api/stories/:id/...` and `/api/comments/:id`. After the stories router,
 * which matches none of them; see the header of `routes/engagement.ts`.
 */
app.use("/api", engagementRouter);
/**
 * Badges. Mounted at the root for the same reason: its two paths sit under
 * `/api/badges` and `/api/users/:username/badges`. After the users router,
 * which matches neither; see the header of `routes/gamification.ts`.
 */
app.use("/api", gamificationRouter);
/**
 * Reporting and the moderation queue. Mounted at the root for the same reason
 * again: `/api/reports` is the reader's half and `/api/moderation/reports` the
 * staff half, and they are one service. See the header of
 * `routes/moderation.ts`.
 */
app.use("/api", moderationRouter);

/** Share links with previews. Pages, not JSON, so outside `/api`. */
app.use("/s", shareRouter);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;