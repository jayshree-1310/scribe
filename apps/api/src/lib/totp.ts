/**
 * Time-based one-time codes (RFC 6238), as every authenticator app computes
 * them: HMAC-SHA1 over the number of 30-second steps since 1970, six digits.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const STEP_SECONDS = 30;
const DIGITS = 6;
/** Steps either side that are still accepted, for a phone's clock drift. */
const WINDOW = 1;

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";

  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0x1fff;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  return bits > 0 ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}

export function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (const char of text) {
    value = ((value << 5) | ALPHABET.indexOf(char)) & 0x1fff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }

  return Buffer.from(out);
}

/** A new 160-bit secret, in the base32 that apps take typed by hand. */
export function newTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function currentStep(now = Date.now()): number {
  return Math.floor(now / 1000 / STEP_SECONDS);
}

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));

  const mac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  const number = mac.readUInt32BE(offset) & 0x7fffffff;

  return String(number % 10 ** DIGITS).padStart(DIGITS, "0");
}

/** The time step `code` belongs to, or null when it is not a current code. */
export function matchTotp(
  secret: string,
  code: string,
  now = Date.now(),
): number | null {
  const step = currentStep(now);

  for (let offset = -WINDOW; offset <= WINDOW; offset += 1) {
    const expected = Buffer.from(totpCode(secret, step + offset));
    const given = Buffer.from(code);

    if (given.length === expected.length && timingSafeEqual(given, expected)) {
      return step + offset;
    }
  }

  return null;
}

/** What the QR code holds. */
export function otpauthUri(secret: string, account: string): string {
  const label = encodeURIComponent(`Scribe:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=Scribe`;
}
