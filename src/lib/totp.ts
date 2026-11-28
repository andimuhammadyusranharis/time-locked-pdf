import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Human-friendly alphabet: digits + uppercase letters, excluding the ambiguous
 * characters 0/O, 1/I and lowercase l. Exactly 32 symbols, so every character
 * encodes 5 bits with zero modulo bias.
 */
export const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const CODE_LENGTH = 8;

export const DEFAULT_PASSWORD_DURATION_SEC = 60;
export const DEFAULT_GRACE_PERIOD_SEC = 10;

/** Index of the time window that `nowMs` falls into. */
export function windowCounter(nowMs: number, durationSec: number): number {
  assertDuration(durationSec);
  return Math.floor(nowMs / 1000 / durationSec);
}

/**
 * Deterministically derive the code for a given window counter:
 * HMAC-SHA256(docSecret, counter as 8-byte big-endian) -> first 40 bits -> 8 x 5-bit symbols.
 */
export function generateCode(secret: string, counter: number): string {
  if (!secret) throw new Error("Document secret is required");
  if (!Number.isSafeInteger(counter) || counter < 0) throw new Error("Invalid window counter");
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha256", secret).update(msg).digest();

  let bits = 0n;
  for (let i = 0; i < 5; i++) bits = (bits << 8n) | BigInt(mac[i]);

  let out = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    out = CODE_ALPHABET[Number(bits & 31n)] + out;
    bits >>= 5n;
  }
  return out;
}

export interface CurrentCode {
  code: string;
  counter: number;
  durationSec: number;
  windowStartMs: number;
  windowEndMs: number;
  remainingMs: number;
}

export function getCurrentCode(secret: string, durationSec: number, nowMs: number = Date.now()): CurrentCode {
  const counter = windowCounter(nowMs, durationSec);
  const windowStartMs = counter * durationSec * 1000;
  const windowEndMs = windowStartMs + durationSec * 1000;
  return {
    code: generateCode(secret, counter),
    counter,
    durationSec,
    windowStartMs,
    windowEndMs,
    remainingMs: windowEndMs - nowMs,
  };
}

/** Uppercase and strip spaces / dashes so "abcd-efgh" and "ABCD EFGH" both work. */
export function normalizeCode(input: string): string {
  return String(input ?? "")
    .toUpperCase()
    .replace(/[\s-]+/g, "");
}

/** Pretty-print a code as XXXX-XXXX for display. */
export function formatCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

/** Grace can never cover a whole window (otherwise the previous code would always be valid). */
export function effectiveGraceSec(durationSec: number, graceSec: number): number {
  return Math.max(0, Math.min(Math.floor(graceSec), durationSec - 1));
}

function constantTimeEquals(a: string, b: string): boolean {
  // Pad both to a fixed length so timingSafeEqual never throws and timing doesn't leak length.
  const len = Math.max(CODE_LENGTH, 64);
  const ba = Buffer.alloc(len);
  const bb = Buffer.alloc(len);
  ba.write(a.slice(0, len));
  bb.write(b.slice(0, len));
  return timingSafeEqual(ba, bb) && a.length === b.length;
}

export type VerifyResult = { ok: true; matched: "current" | "previous" } | { ok: false; matched: null };

/**
 * Verify a submitted code against the current window and, if we are within the grace
 * period at the start of a new window, the immediately preceding window.
 * Both candidates are always compared (no short-circuit) using constant-time equality.
 */
export function verifyCode(
  secret: string,
  input: string,
  durationSec: number,
  graceSec: number,
  nowMs: number = Date.now(),
): VerifyResult {
  const candidate = normalizeCode(input);
  const counter = windowCounter(nowMs, durationSec);
  const windowStartMs = counter * durationSec * 1000;
  const grace = effectiveGraceSec(durationSec, graceSec);
  const inGrace = counter > 0 && nowMs - windowStartMs < grace * 1000;

  const current = generateCode(secret, counter);
  const previous = counter > 0 ? generateCode(secret, counter - 1) : "";

  const matchCurrent = constantTimeEquals(candidate, current);
  const matchPrevious = constantTimeEquals(candidate, previous) && inGrace;

  if (matchCurrent) return { ok: true, matched: "current" };
  if (matchPrevious) return { ok: true, matched: "previous" };
  return { ok: false, matched: null };
}

function assertDuration(durationSec: number) {
  if (!Number.isInteger(durationSec) || durationSec <= 0) {
    throw new Error("durationSec must be a positive integer");
  }
}
