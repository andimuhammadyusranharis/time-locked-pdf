import { describe, expect, it } from "vitest";
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  effectiveGraceSec,
  formatCode,
  generateCode,
  getCurrentCode,
  normalizeCode,
  verifyCode,
  windowCounter,
} from "@/lib/totp";

const SECRET = "a3f1c9e8b7d6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0";
// A timestamp exactly on a 60s boundary: 2026-01-01T00:00:00Z
const T0 = Date.UTC(2026, 0, 1, 0, 0, 0);

describe("rotating password engine", () => {
  it("is deterministic for a given secret and window", () => {
    expect(generateCode(SECRET, 12345)).toBe(generateCode(SECRET, 12345));
    expect(getCurrentCode(SECRET, 60, T0 + 5_000).code).toBe(getCurrentCode(SECRET, 60, T0 + 59_999).code);
  });

  it("produces 8-char codes from the unambiguous alphabet", () => {
    for (let i = 0; i < 2000; i++) {
      const code = generateCode(SECRET, i);
      expect(code).toHaveLength(CODE_LENGTH);
      for (const ch of code) expect(CODE_ALPHABET).toContain(ch);
      expect(code).not.toMatch(/[01OIl]/);
    }
  });

  it("uses HMAC-SHA256 over floor(unixTime / duration)", () => {
    expect(windowCounter(T0, 60)).toBe(Math.floor(T0 / 1000 / 60));
    expect(getCurrentCode(SECRET, 60, T0).code).toBe(generateCode(SECRET, Math.floor(T0 / 60_000)));
  });

  it("rotates at each window boundary", () => {
    const a = getCurrentCode(SECRET, 60, T0 + 59_999);
    const b = getCurrentCode(SECRET, 60, T0 + 60_000);
    expect(b.counter).toBe(a.counter + 1);
    expect(a.code).not.toBe(b.code);
    expect(a.remainingMs).toBe(1);
    expect(b.remainingMs).toBe(60_000);
  });

  it("differs across secrets", () => {
    expect(generateCode(SECRET, 1)).not.toBe(generateCode(SECRET + "x", 1));
  });

  it("supports per-document durations", () => {
    const d30 = getCurrentCode(SECRET, 30, T0 + 31_000);
    expect(d30.windowStartMs).toBe(T0 + 30_000);
    expect(d30.windowEndMs).toBe(T0 + 60_000);
    const d300 = getCurrentCode(SECRET, 300, T0 + 299_000);
    expect(d300.windowStartMs).toBe(T0);
    expect(() => getCurrentCode(SECRET, 0, T0)).toThrow();
  });

  it("normalizes user input (case, dashes, spaces)", () => {
    expect(normalizeCode(" abcd-efgh ")).toBe("ABCDEFGH");
    expect(formatCode("ABCDEFGH")).toBe("ABCD-EFGH");
    const code = getCurrentCode(SECRET, 60, T0 + 1000).code;
    expect(verifyCode(SECRET, formatCode(code).toLowerCase(), 60, 10, T0 + 1000).ok).toBe(true);
  });

  it("rejects wrong, empty, or malformed codes", () => {
    expect(verifyCode(SECRET, "", 60, 10, T0).ok).toBe(false);
    expect(verifyCode(SECRET, "AAAAAAAA", 60, 10, T0).ok).toBe(false);
    const code = getCurrentCode(SECRET, 60, T0).code;
    expect(verifyCode(SECRET, code + "X", 60, 10, T0).ok).toBe(false);
    expect(verifyCode(SECRET, code.slice(0, 7), 60, 10, T0).ok).toBe(false);
    expect(verifyCode(SECRET, "x".repeat(500), 60, 10, T0).ok).toBe(false);
  });
});

describe("grace period", () => {
  const prev = getCurrentCode(SECRET, 60, T0 - 1).code; // window ending at T0
  const curr = getCurrentCode(SECRET, 60, T0).code;

  it("accepts the current code anywhere in its window", () => {
    expect(verifyCode(SECRET, curr, 60, 10, T0)).toEqual({ ok: true, matched: "current" });
    expect(verifyCode(SECRET, curr, 60, 10, T0 + 59_999)).toEqual({ ok: true, matched: "current" });
  });

  it("accepts the previous code during the first 10s of the new window", () => {
    expect(verifyCode(SECRET, prev, 60, 10, T0)).toEqual({ ok: true, matched: "previous" });
    expect(verifyCode(SECRET, prev, 60, 10, T0 + 9_999)).toEqual({ ok: true, matched: "previous" });
  });

  it("rejects the previous code once the grace period has elapsed", () => {
    expect(verifyCode(SECRET, prev, 60, 10, T0 + 10_000).ok).toBe(false);
    expect(verifyCode(SECRET, prev, 60, 10, T0 + 30_000).ok).toBe(false);
  });

  it("never accepts codes two windows old or future codes", () => {
    const older = getCurrentCode(SECRET, 60, T0 - 60_001).code;
    const next = getCurrentCode(SECRET, 60, T0 + 60_000).code;
    expect(verifyCode(SECRET, older, 60, 10, T0 + 1).ok).toBe(false);
    expect(verifyCode(SECRET, next, 60, 10, T0 + 1).ok).toBe(false);
  });

  it("grace = 0 disables previous-code acceptance", () => {
    expect(verifyCode(SECRET, prev, 60, 0, T0).ok).toBe(false);
  });

  it("clamps grace so it never covers an entire window", () => {
    expect(effectiveGraceSec(30, 60)).toBe(29);
    expect(effectiveGraceSec(60, 10)).toBe(10);
    const p30 = getCurrentCode(SECRET, 30, T0 - 1).code;
    expect(verifyCode(SECRET, p30, 30, 999, T0 + 29_000).ok).toBe(false);
  });
});
