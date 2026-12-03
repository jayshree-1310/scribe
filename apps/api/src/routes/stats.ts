/**
 * Site-wide figures for the landing page. Open to everybody, and the same
 * for everybody, so one cached answer serves every caller (see
 * `lib/read-cache.ts` for how stale it can be).
 */

import { Router } from "express";
import { readThrough } from "../lib/read-cache.js";
import { getSiteStats } from "../services/site-stats.js";

const router = Router();

router.get("/", async (_req, res, next) => {
  try {
    res.json(await readThrough("site:stats", getSiteStats));
  } catch (error) {
    next(error);
  }
});

export default router;
