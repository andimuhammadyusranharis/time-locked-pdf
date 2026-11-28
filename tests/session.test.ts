import { describe, expect, it } from "vitest";
import {
  computeSessionExpiry,
  evaluateViewerSession,
  isMobileBrowserUserAgent,
  parseBearer,
  resolveClientType,
  viewerCookieName,
} from "@/lib/viewerSessionPolicy";
import { randomToken, sha256Hex, signValue, unsignValue } from "@/lib/crypto";
import { decodeAdminSession, encodeAdminSession } from "@/lib/adminAuth";

const NOW = new Date("2026-06-01T12:00:00Z");
const active = { isActive: true };

describe("viewer session expiration & device binding", () => {
  it("computes expiry from the per-document session duration", () => {
    expect(computeSessionExpiry(NOW, 1800).toISOString()).toBe("2026-06-01T12:30:00.000Z");
  });

  it("is valid before expiresAt when client IP and User-Agent match", () => {
    const s = {
      expiresAt: computeSessionExpiry(NOW, 1800),
      revokedAt: null,
      ipAddress: "203.0.113.10",
      userAgent: "Mozilla/5.0 Chrome/130",
    };
    const client = { ip: "203.0.113.10", userAgent: "Mozilla/5.0 Chrome/130" };
    expect(evaluateViewerSession(s, active, NOW, client)).toBe("valid");
    expect(evaluateViewerSession(s, active, new Date(NOW.getTime() + 1799_999), client)).toBe("valid");
  });

  it("rejects mismatched IP or User-Agent (single-active-viewer device binding)", () => {
    const s = {
      expiresAt: computeSessionExpiry(NOW, 1800),
      revokedAt: null,
      ipAddress: "203.0.113.10",
      userAgent: "Mozilla/5.0 Chrome/130",
    };
    expect(evaluateViewerSession(s, active, NOW, { ip: "198.51.100.9", userAgent: s.userAgent })).toBe(
      "device_mismatch",
    );
    expect(evaluateViewerSession(s, active, NOW, { ip: s.ipAddress, userAgent: "curl/8.5.0" })).toBe(
      "device_mismatch",
    );
  });

  it("expires exactly at expiresAt and afterwards", () => {
    const s = { expiresAt: computeSessionExpiry(NOW, 60), revokedAt: null };
    expect(evaluateViewerSession(s, active, new Date(NOW.getTime() + 60_000))).toBe("expired");
    expect(evaluateViewerSession(s, active, new Date(NOW.getTime() + 3_600_000))).toBe("expired");
  });

  it("revoked sessions are rejected even if not expired", () => {
    const s = { expiresAt: computeSessionExpiry(NOW, 1800), revokedAt: NOW };
    expect(evaluateViewerSession(s, active, NOW)).toBe("revoked");
  });

  it("pausing the document blocks all sessions", () => {
    const s = { expiresAt: computeSessionExpiry(NOW, 1800), revokedAt: null };
    expect(evaluateViewerSession(s, { isActive: false }, NOW)).toBe("document_inactive");
  });

  it("missing session", () => {
    expect(evaluateViewerSession(null, active, NOW)).toBe("missing");
  });

  it("cookie names are scoped per document", () => {
    expect(viewerCookieName("abc")).not.toBe(viewerCookieName("def"));
  });
});

describe("Phase 2 native-client readiness hooks", () => {
  const live = { expiresAt: computeSessionExpiry(NOW, 1800), revokedAt: null };

  it("native-only documents reject web sessions but accept native sessions", () => {
    const nativeOnly = { isActive: true, allowWebViewer: false };
    expect(evaluateViewerSession({ ...live, clientType: "web" }, nativeOnly, NOW)).toBe("web_viewer_disabled");
    expect(evaluateViewerSession({ ...live }, nativeOnly, NOW)).toBe("web_viewer_disabled");
    expect(evaluateViewerSession({ ...live, clientType: "native" }, nativeOnly, NOW)).toBe("valid");
    expect(evaluateViewerSession({ ...live, clientType: "web" }, { isActive: true, allowWebViewer: true }, NOW)).toBe(
      "valid",
    );
  });

  it("native mode is only honoured when the native API is enabled", () => {
    const h = new Headers({ "X-TLP-Client": "native" });
    expect(resolveClientType(h, false)).toBe("web");
    expect(resolveClientType(h, true)).toBe("native");
    expect(resolveClientType(new Headers(), true)).toBe("web");
  });

  it("parses Authorization: Bearer tokens", () => {
    expect(parseBearer(new Headers({ Authorization: "Bearer abc.def" }))).toBe("abc.def");
    expect(parseBearer(new Headers({ Authorization: "Basic xyz" }))).toBeNull();
    expect(parseBearer(new Headers())).toBeNull();
  });

  it("detects iOS / Android mobile browsers and enforces allowMobileWeb=false while allowing desktop and native apps", () => {
    const iphoneSafari =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
    const androidChrome =
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
    const ipadSafari =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
    const winChrome =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

    expect(isMobileBrowserUserAgent(iphoneSafari)).toBe(true);
    expect(isMobileBrowserUserAgent(androidChrome)).toBe(true);
    expect(isMobileBrowserUserAgent(ipadSafari)).toBe(true);
    expect(isMobileBrowserUserAgent(winChrome)).toBe(false);

    const desktopOnlyDoc = { isActive: true, allowWebViewer: true, allowMobileWeb: false };
    expect(
      evaluateViewerSession(
        { ...live, clientType: "web", ipAddress: "1.1.1.1", userAgent: iphoneSafari },
        desktopOnlyDoc,
        NOW,
        { ip: "1.1.1.1", userAgent: iphoneSafari },
      ),
    ).toBe("mobile_web_disabled");

    expect(
      evaluateViewerSession(
        { ...live, clientType: "web", ipAddress: "1.1.1.1", userAgent: winChrome },
        desktopOnlyDoc,
        NOW,
        { ip: "1.1.1.1", userAgent: winChrome },
      ),
    ).toBe("valid");

    // Native mobile app (Phase 2) uses OS FLAG_SECURE / sceneWillResignActive and remains allowed
    expect(
      evaluateViewerSession(
        { ...live, clientType: "native", ipAddress: "1.1.1.1", userAgent: iphoneSafari },
        desktopOnlyDoc,
        NOW,
        { ip: "1.1.1.1", userAgent: iphoneSafari },
      ),
    ).toBe("valid");
  });
});

describe("signed cookies", () => {
  const secret = "test-secret-test-secret-test-secret!!";

  it("round-trips and rejects tampering", () => {
    const token = randomToken();
    const signed = signValue(token, secret);
    expect(unsignValue(signed, secret)).toBe(token);
    expect(unsignValue(signed.slice(0, -1) + (signed.endsWith("A") ? "B" : "A"), secret)).toBeNull();
    expect(unsignValue("x" + signed, secret)).toBeNull();
    expect(unsignValue(signed, secret + "x")).toBeNull();
    expect(unsignValue(undefined, secret)).toBeNull();
    expect(unsignValue("nodot", secret)).toBeNull();
  });

  it("stores only a hash of the session token", () => {
    const token = randomToken();
    expect(sha256Hex(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Hex(token)).not.toContain(token);
  });

  it("admin session cookie expires", () => {
    const now = Date.now();
    const c = encodeAdminSession({ uid: "u1", exp: now + 1000 }, secret);
    expect(decodeAdminSession(c, secret, now)?.uid).toBe("u1");
    expect(decodeAdminSession(c, secret, now + 1000)).toBeNull();
    expect(decodeAdminSession(c, "other-secret", now)).toBeNull();
  });
});
