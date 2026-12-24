import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { redis } from "../lib/redis.js";
import { resetSeasonSwitchCache } from "../services/seasons.js";
import { TestApi, databaseAvailable } from "../test/harness.js";

const api = new TestApi();
const available = await databaseAvailable();

let admin: string;
let reader: string;

describe.skipIf(!available)("season switches", () => {
  beforeAll(async () => {
    await api.start();
    admin = await api.createUser("sadm");
    await api.setAdmin(admin);
    reader = await api.createUser("srdr");
    await redis.del("seasons:off");
    resetSeasonSwitchCache();
  });

  afterAll(async () => {
    await redis.del("seasons:off");
    resetSeasonSwitchCache();
    await api.stop();
  });

  it("turns a season off for everybody, and on again", async () => {
    const put = (as: string, season: string, enabled: boolean) =>
      api.request<{ off: string[] }>("/api/seasons/switches", { method: "PUT", as, body: { season, enabled } });

    expect((await put(reader, "eid", false)).status).toBe(403);
    expect((await put(admin, "birthday", false)).status).toBe(400);

    expect((await put(admin, "eid", false)).body.off).toEqual(["eid"]);
    // Open to a signed-out visitor: the theme is chosen before anybody signs in.
    expect((await api.request<{ off: string[] }>("/api/seasons")).body.off).toEqual(["eid"]);

    expect((await put(admin, "eid", true)).body.off).toEqual([]);
    expect((await api.request<{ off: string[] }>("/api/seasons")).body.off).toEqual([]);
  });
});
