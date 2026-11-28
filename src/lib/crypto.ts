import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function mac(value: string, secret: string): string {
  return createHmac("sha256", secret).update(value).digest("base64url");
}

/** `value.signature` where signature = HMAC-SHA256(secret, value). */
export function signValue(value: string, secret: string): string {
  return `${value}.${mac(value, secret)}`;
}

/** Returns the original value if the signature is valid, otherwise null (constant-time). */
export function unsignValue(signed: string | undefined | null, secret: string): string | null {
  if (!signed) return null;
  const idx = signed.lastIndexOf(".");
  if (idx <= 0) return null;
  const value = signed.slice(0, idx);
  const given = Buffer.from(signed.slice(idx + 1));
  const expected = Buffer.from(mac(value, secret));
  if (given.length !== expected.length) return null;
  return timingSafeEqual(given, expected) ? value : null;
}
