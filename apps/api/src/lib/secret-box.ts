/**
 * Encryption at rest for a value the API has to read back (AES-256-GCM).
 *
 * The key is derived from `TWO_FACTOR_SECRET`, or from `JWT_REFRESH_SECRET`
 * when that is unset. Changing whichever is in use makes every stored value
 * unreadable.
 */

import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";

function key(): Buffer {
  const secret =
    process.env.TWO_FACTOR_SECRET || process.env.JWT_REFRESH_SECRET;

  if (!secret) throw new Error("JWT_REFRESH_SECRET is not configured");

  return Buffer.from(hkdfSync("sha256", secret, "", "scribe:two-factor", 32));
}

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);

  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export function open(sealed: string): string {
  const data = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key(), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));

  return Buffer.concat([
    decipher.update(data.subarray(28)),
    decipher.final(),
  ]).toString("utf8");
}
