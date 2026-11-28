import { describe, expect, it } from "vitest";
import { SlidingWindowLimiter, VerifyGuard } from "@/lib/rateLimit";

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("SlidingWindowLimiter", () => {
  it("allows up to the limit then blocks", () => {
    const c = clock();
    const l = new SlidingWindowLimiter(5, 60_000, c.now);
    for (let i = 0; i < 4; i++) expect(l.hit("k").allowed).toBe(true);
    const fifth = l.hit("k");
    expect(fifth.allowed).toBe(false);
    expect(fifth.remaining).toBe(0);
    expect(fifth.retryAfterMs).toBe(60_000);
  });

  it("releases capacity as old hits slide out of the window", () => {
    const c = clock();
    const l = new SlidingWindowLimiter(2, 60_000, c.now);
    l.hit("k");
    c.advance(30_000);
    l.hit("k");
    expect(l.status("k").allowed).toBe(false);
    expect(l.status("k").retryAfterMs).toBe(30_000);
    c.advance(30_001);
    expect(l.status("k")).toMatchObject({ allowed: true, remaining: 1 });
  });

  it("keys are independent and reset clears a key", () => {
    const l = new SlidingWindowLimiter(1, 60_000, clock().now);
    l.hit("a");
    expect(l.status("a").allowed).toBe(false);
    expect(l.status("b").allowed).toBe(true);
    l.reset("a");
    expect(l.status("a").allowed).toBe(true);
  });
});

describe("VerifyGuard (verify endpoint)", () => {
  it("blocks after 5 failed attempts per IP+document per minute", () => {
    const c = clock();
    const g = new VerifyGuard(c.now);
    for (let i = 0; i < 4; i++) expect(g.recordFailure("1.1.1.1", "doc1").allowed).toBe(true);
    expect(g.recordFailure("1.1.1.1", "doc1").allowed).toBe(false);
    expect(g.check("1.1.1.1", "doc1").allowed).toBe(false);
    // Other IPs and other documents are unaffected
    expect(g.check("2.2.2.2", "doc1").allowed).toBe(true);
    expect(g.check("1.1.1.1", "doc2").allowed).toBe(true);
    // Unblocks after the window passes
    c.advance(60_001);
    expect(g.check("1.1.1.1", "doc1").allowed).toBe(true);
  });

  it("reports remaining attempts", () => {
    const g = new VerifyGuard(clock().now);
    expect(g.recordFailure("ip", "d").remaining).toBe(4);
    expect(g.recordFailure("ip", "d").remaining).toBe(3);
  });

  it("limits a single IP across many documents", () => {
    const g = new VerifyGuard(clock().now);
    for (let i = 0; i < 20; i++) g.recordFailure("9.9.9.9", `doc${i % 10}`);
    expect(g.check("9.9.9.9", "fresh-doc").allowed).toBe(false);
  });

  it("limits distributed guessing against one document", () => {
    const g = new VerifyGuard(clock().now);
    for (let i = 0; i < 50; i++) g.recordFailure(`10.0.0.${i}`, "target");
    expect(g.check("10.0.1.1", "target").allowed).toBe(false);
    expect(g.check("10.0.1.1", "other").allowed).toBe(true);
  });

  it("successful unlock clears the IP+document failure bucket", () => {
    const g = new VerifyGuard(clock().now);
    for (let i = 0; i < 4; i++) g.recordFailure("ip", "d");
    g.recordSuccess("ip", "d");
    expect(g.check("ip", "d").remaining).toBe(5);
  });
});
