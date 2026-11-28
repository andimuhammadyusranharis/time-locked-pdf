/**
 * In-memory sliding-window limiter. Suitable for a single Node.js process (the MVP
 * deployment model). Swap for Redis or similar when running multiple instances.
 */
export interface LimitStatus {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export class SlidingWindowLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private prune(key: string): number[] {
    const cutoff = this.now() - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  status(key: string): LimitStatus {
    const list = this.prune(key);
    const remaining = Math.max(0, this.limit - list.length);
    const allowed = list.length < this.limit;
    const retryAfterMs = allowed ? 0 : Math.max(0, list[0] + this.windowMs - this.now());
    return { allowed, remaining, retryAfterMs };
  }

  hit(key: string): LimitStatus {
    const list = this.prune(key);
    list.push(this.now());
    this.hits.set(key, list);
    return this.status(key);
  }

  reset(key: string) {
    this.hits.delete(key);
  }

  /** Drop all empty/expired buckets (call occasionally to bound memory). */
  sweep() {
    for (const key of [...this.hits.keys()]) this.prune(key);
  }
}

export const VERIFY_MAX_FAILURES_PER_IP_DOC = 5;
export const VERIFY_MAX_FAILURES_PER_IP = 20;
export const VERIFY_MAX_FAILURES_PER_DOC = 50;
export const VERIFY_WINDOW_MS = 60_000;

/**
 * Failed-attempt guard for /api/view/[slug]/verify. Combines:
 *  - per IP + document (5 failures / minute)
 *  - per IP across all documents (20 / minute)
 *  - per document across all IPs (50 / minute, slows distributed guessing)
 */
export class VerifyGuard {
  readonly ipDoc: SlidingWindowLimiter;
  readonly ip: SlidingWindowLimiter;
  readonly doc: SlidingWindowLimiter;

  constructor(now: () => number = () => Date.now()) {
    this.ipDoc = new SlidingWindowLimiter(VERIFY_MAX_FAILURES_PER_IP_DOC, VERIFY_WINDOW_MS, now);
    this.ip = new SlidingWindowLimiter(VERIFY_MAX_FAILURES_PER_IP, VERIFY_WINDOW_MS, now);
    this.doc = new SlidingWindowLimiter(VERIFY_MAX_FAILURES_PER_DOC, VERIFY_WINDOW_MS, now);
  }

  check(ip: string, docId: string): LimitStatus {
    const all = [this.ipDoc.status(`${ip}|${docId}`), this.ip.status(ip), this.doc.status(docId)];
    const blocked = all.filter((s) => !s.allowed);
    return {
      allowed: blocked.length === 0,
      remaining: Math.min(...all.map((s) => s.remaining)),
      retryAfterMs: blocked.length ? Math.max(...blocked.map((s) => s.retryAfterMs)) : 0,
    };
  }

  recordFailure(ip: string, docId: string): LimitStatus {
    this.ipDoc.hit(`${ip}|${docId}`);
    this.ip.hit(ip);
    this.doc.hit(docId);
    return this.check(ip, docId);
  }

  recordSuccess(ip: string, docId: string) {
    this.ipDoc.reset(`${ip}|${docId}`);
  }

  sweep() {
    this.ipDoc.sweep();
    this.ip.sweep();
    this.doc.sweep();
  }
}

const g = globalThis as unknown as { __tlpVerifyGuard?: VerifyGuard; __tlpLoginLimiter?: SlidingWindowLimiter };

/** Process-wide singleton (survives Next.js dev hot reloads). */
export function getVerifyGuard(): VerifyGuard {
  if (!g.__tlpVerifyGuard) {
    g.__tlpVerifyGuard = new VerifyGuard();
    setInterval(() => g.__tlpVerifyGuard?.sweep(), 5 * 60_000).unref?.();
  }
  return g.__tlpVerifyGuard;
}

/** Admin login: 10 failures per 15 minutes per IP. */
export function getLoginLimiter(): SlidingWindowLimiter {
  if (!g.__tlpLoginLimiter) g.__tlpLoginLimiter = new SlidingWindowLimiter(10, 15 * 60_000);
  return g.__tlpLoginLimiter;
}
