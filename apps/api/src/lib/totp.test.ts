import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, matchTotp, totpCode } from "./totp.js";

/** The RFC 6238 appendix B secret, and its SHA-1 values cut to six digits. */
const SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("totp", () => {
  it("matches the RFC 6238 vectors", () => {
    for (const [seconds, expected] of [
      [59, "287082"],
      [1111111109, "081804"],
      [1234567890, "005924"],
      [2000000000, "279037"],
    ] as const) {
      expect(totpCode(SECRET, Math.floor(seconds / 30))).toBe(expected);
    }
  });

  it("round-trips base32", () => {
    expect(base32Decode(SECRET).toString()).toBe("12345678901234567890");
  });

  it("accepts one step of clock drift and no more", () => {
    const now = 1_000_000 * 30_000;
    expect(matchTotp(SECRET, totpCode(SECRET, 999_999), now)).toBe(999_999);
    expect(matchTotp(SECRET, totpCode(SECRET, 999_998), now)).toBeNull();
  });
});
