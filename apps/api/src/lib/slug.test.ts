import { describe, expect, it } from "vitest";
import { slugify, uniqueSlug } from "./slug.js";

const ID = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";

describe("slugify", () => {
  it("never returns something shaped like an id", async () => {
    expect(slugify(ID)).toBe(`s-${ID}`);
    expect(slugify(`  ${ID.toUpperCase()}! `)).toBe(`s-${ID}`);
    expect(await uniqueSlug(ID, async () => false)).toBe(`s-${ID}`);
  });
});
