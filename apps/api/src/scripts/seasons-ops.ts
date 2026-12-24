/**
 * Turning a seasonal theme off or on without a deploy (I-74).
 *
 *   pnpm --filter api seasons:ops status       which seasons are switched off
 *   pnpm --filter api seasons:ops off <season> pull a season (e.g. eid)
 *   pnpm --filter api seasons:ops on <season>  put it back
 *
 * Takes effect for a reader on their next page load, within ten seconds.
 */

import { redis } from "../lib/redis.js";
import { SWITCHABLE_SEASONS, seasonsOff, setSeason, type SwitchableSeason } from "../services/seasons.js";

const [command, argument] = process.argv.slice(2);

async function main(): Promise<number> {
  if (command === "status") {
    const off = await seasonsOff();
    console.log(off.length === 0 ? "Every season is on." : `Switched off: ${off.join(", ")}`);
    return 0;
  }
  if ((command === "off" || command === "on") && argument) {
    if (!(SWITCHABLE_SEASONS as readonly string[]).includes(argument)) {
      console.error(`Unknown season "${argument}". One of: ${SWITCHABLE_SEASONS.join(", ")}`);
      return 1;
    }
    const off = await setSeason(argument as SwitchableSeason, command === "on");
    console.log("Switched off:", off.join(", ") || "nothing");
    return 0;
  }
  console.error("Usage: seasons:ops status | off <season> | on <season>");
  return 1;
}

let code = 1;
try {
  code = await main();
} finally {
  if (redis.isOpen) await redis.quit();
}
process.exit(code);
