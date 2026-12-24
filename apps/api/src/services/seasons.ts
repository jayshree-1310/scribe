/**
 * Turning a seasonal theme off without a deploy (I-74).
 *
 * The festivals and their dates live in the web app, so a season that turns
 * out wrong (a date a day out, art that offends somewhere) could only be
 * pulled by shipping. The switches live in Redis, as the AI ones do
 * (`services/ai/switches.ts`): a set of season ids that are off, which the web
 * app reads once at load and treats as "not offered", so nobody is told about
 * it, picks it, or is shown it. A reader who had picked it gets their colour
 * back. The birthday theme is the reader's own and has no switch.
 *
 * Read through a ten-second in-memory cache. Redis away fails open: a switch
 * that took every theme down with Redis would be a second outage.
 */

import { logger } from "../lib/logger.js";
import { connectRedis, redis } from "../lib/redis.js";

/** The festivals the web app knows (`SEASON_IDS` there), less the birthday. */
export const SWITCHABLE_SEASONS = ["halloween", "diwali", "christmas", "newyear", "lunarnewyear", "eid"] as const;
export type SwitchableSeason = (typeof SWITCHABLE_SEASONS)[number];

const KEY = "seasons:off";
const CACHE_MS = 10_000;

let cache: { at: number; off: string[] } | null = null;

export async function seasonsOff(): Promise<string[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.off;
  try {
    await connectRedis();
    const off = (await redis.sMembers(KEY)).filter((id) => (SWITCHABLE_SEASONS as readonly string[]).includes(id)).sort();
    cache = { at: Date.now(), off };
    return off;
  } catch (error) {
    logger.warn({ err: error }, "Season switches unreadable; assuming all on");
    return cache?.off ?? [];
  }
}

export async function setSeason(id: SwitchableSeason, enabled: boolean): Promise<string[]> {
  await connectRedis();
  if (enabled) await redis.sRem(KEY, id);
  else await redis.sAdd(KEY, id);
  cache = null;
  return seasonsOff();
}

/** Test seam: forget the cached read. */
export function resetSeasonSwitchCache(): void {
  cache = null;
}
