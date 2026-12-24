/**
 * Which seasonal themes are switched off (I-74). Reading is open to everybody,
 * since the theme is chosen before anyone signs in; flipping a switch is for
 * administrators.
 */

import { Router } from "express";
import { z } from "zod";
import { requireUser, requireUserId } from "../middleware/current-user.js";
import { parseOrThrow } from "../lib/validate.js";
import { assertAdmin } from "../services/roles.js";
import { SWITCHABLE_SEASONS, seasonsOff, setSeason } from "../services/seasons.js";

const router = Router();

router.get("/", async (_req, res, next) => {
  try {
    res.json({ off: await seasonsOff() });
  } catch (error) {
    next(error);
  }
});

const switchSchema = z.object({
  season: z.enum(SWITCHABLE_SEASONS),
  enabled: z.boolean(),
});

/** Off within ten seconds of the next page load, on as fast, no deploy. */
router.put("/switches", requireUser, async (req, res, next) => {
  try {
    await assertAdmin(requireUserId(res));
    const { season, enabled } = parseOrThrow(switchSchema, req.body);
    res.json({ off: await setSeason(season, enabled) });
  } catch (error) {
    next(error);
  }
});

export default router;
