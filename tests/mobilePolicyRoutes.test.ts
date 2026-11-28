import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error - plain JS helper without types
import { makePdf } from "../scripts/make-pdf.mjs";
import { getCurrentCode } from "@/lib/totp";

const SAMPLE_PDF: Buffer = makePdf(2);

const IPHONE_SAFARI_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const ANDROID_CHROME_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const DESKTOP_CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

interface MockSessionRow {
  id: string;
  documentId: string;
  tokenHash: string;
  ipAddress: string;
  userAgent: string;
  clientType: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

const state = {
  cookieStore: new Map<string, string>(),
  sessions: new Map<string, MockSessionRow>(),
  doc: {
    id: "doc_mobile_policy_1",
    slug: "board-deck-secret",
    title: "Board Deck",
    description: null as string | null,
    fileUuid: "11111111-2222-3333-4444-555555555555",
    originalName: "deck.pdf",
    fileSize: SAMPLE_PDF.length,
    pageCount: 2,
    secret: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
    passwordDurationSec: 60,
    sessionDurationSec: 1800,
    gracePeriodSec: 10,
    isActive: true,
    allowWebViewer: true,
    allowMobileWeb: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
};

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = state.cookieStore.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
    set: (name: string, value: string, opts?: { maxAge?: number }) => {
      if (opts?.maxAge === 0 || !value) state.cookieStore.delete(name);
      else state.cookieStore.set(name, value);
    },
  }),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    document: {
      findUnique: async ({ where }: { where: { slug?: string; id?: string } }) => {
        if (where.slug && where.slug === state.doc.slug) return { ...state.doc };
        if (where.id && where.id === state.doc.id) return { ...state.doc };
        return null;
      },
    },
    viewerSession: {
      create: async ({ data }: { data: Omit<MockSessionRow, "id" | "createdAt" | "revokedAt"> }) => {
        const row: MockSessionRow = {
          id: `sess_${state.sessions.size + 1}_abcdef123456`,
          createdAt: new Date(),
          revokedAt: null,
          ...data,
        };
        state.sessions.set(row.tokenHash, row);
        return row;
      },
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        return state.sessions.get(where.tokenHash) ?? null;
      },
      updateMany: async ({ where, data }: { where: { tokenHash?: string }; data: { revokedAt: Date } }) => {
        if (where.tokenHash) {
          const r = state.sessions.get(where.tokenHash);
          if (r && !r.revokedAt) r.revokedAt = data.revokedAt;
        }
        return { count: 1 };
      },
      update: async ({ where, data }: { where: { id: string }; data: { revokedAt: Date } }) => {
        for (const r of state.sessions.values()) {
          if (r.id === where.id) r.revokedAt = data.revokedAt;
        }
      },
    },
  },
}));

vi.mock("@/lib/storage", () => ({
  getStorage: () => ({
    read: async () => SAMPLE_PDF,
    save: async () => {},
    delete: async () => {},
  }),
}));

import { POST as verifyRoute } from "@/app/api/view/[slug]/verify/route";
import { GET as sessionRoute } from "@/app/api/view/[slug]/session/route";
import { GET as pageRoute } from "@/app/api/view/[slug]/page/[n]/route";

describe("allowMobileWeb route enforcement across /verify, /session, and /page/[n]", () => {
  beforeEach(() => {
    state.cookieStore.clear();
    state.sessions.clear();
    state.doc.allowWebViewer = true;
    state.doc.allowMobileWeb = false;
  });

  it("blocks iOS Safari and Android Chrome on /verify and /session while allowing Desktop Chrome to unlock and stream /page/[n]", async () => {
    const code = getCurrentCode(state.doc.secret, state.doc.passwordDurationSec).code;

    // 1. iPhone Safari rejected on /verify (403 mobile_web_disabled) and /session
    const iosVerify = await verifyRoute(
      new NextRequest("http://localhost/api/view/board-deck-secret/verify", {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": IPHONE_SAFARI_UA, "x-forwarded-for": "198.51.100.1" },
        body: JSON.stringify({ password: code }),
      }),
      { params: Promise.resolve({ slug: state.doc.slug }) },
    );
    expect(iosVerify.status).toBe(403);
    expect(await iosVerify.json()).toMatchObject({ code: "mobile_web_disabled" });

    const iosSession = await sessionRoute(
      new NextRequest("http://localhost/api/view/board-deck-secret/session", {
        headers: { "user-agent": IPHONE_SAFARI_UA, "x-forwarded-for": "198.51.100.1" },
      }),
      { params: Promise.resolve({ slug: state.doc.slug }) },
    );
    expect(await iosSession.json()).toMatchObject({ status: "mobile_web_disabled", allowMobileWeb: false });

    // 2. Android Chrome rejected on /verify (403 mobile_web_disabled)
    const androidVerify = await verifyRoute(
      new NextRequest("http://localhost/api/view/board-deck-secret/verify", {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": ANDROID_CHROME_UA, "x-forwarded-for": "198.51.100.2" },
        body: JSON.stringify({ password: code }),
      }),
      { params: Promise.resolve({ slug: state.doc.slug }) },
    );
    expect(androidVerify.status).toBe(403);
    expect(await androidVerify.json()).toMatchObject({ code: "mobile_web_disabled" });

    // 3. Desktop Chrome unlocks cleanly and renders watermarked WebP on /page/1
    const desktopVerify = await verifyRoute(
      new NextRequest("http://localhost/api/view/board-deck-secret/verify", {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": DESKTOP_CHROME_UA, "x-forwarded-for": "198.51.100.3" },
        body: JSON.stringify({ password: code }),
      }),
      { params: Promise.resolve({ slug: state.doc.slug }) },
    );
    expect(desktopVerify.status).toBe(200);
    expect(await desktopVerify.json()).toMatchObject({ ok: true });

    const desktopSession = await sessionRoute(
      new NextRequest("http://localhost/api/view/board-deck-secret/session", {
        headers: { "user-agent": DESKTOP_CHROME_UA, "x-forwarded-for": "198.51.100.3" },
      }),
      { params: Promise.resolve({ slug: state.doc.slug }) },
    );
    expect(await desktopSession.json()).toMatchObject({ status: "valid" });

    const desktopPage = await pageRoute(
      new NextRequest("http://localhost/api/view/board-deck-secret/page/1", {
        headers: { "user-agent": DESKTOP_CHROME_UA, "x-forwarded-for": "198.51.100.3" },
      }),
      { params: Promise.resolve({ slug: state.doc.slug, n: "1" }) },
    );
    expect(desktopPage.status).toBe(200);
    expect(desktopPage.headers.get("content-type")).toBe("image/webp");
  }, 30_000);

  it("revokes access on /session and /page/[n] immediately when allowMobileWeb is toggled off mid-session", async () => {
    state.doc.allowMobileWeb = true;
    const code = getCurrentCode(state.doc.secret, state.doc.passwordDurationSec).code;

    // Unlock from iPhone while allowMobileWeb is true
    const unlock = await verifyRoute(
      new NextRequest("http://localhost/api/view/board-deck-secret/verify", {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": IPHONE_SAFARI_UA, "x-forwarded-for": "198.51.100.9" },
        body: JSON.stringify({ password: code }),
      }),
      { params: Promise.resolve({ slug: state.doc.slug }) },
    );
    expect(unlock.status).toBe(200);

    // Admin disables mobile web on the document
    state.doc.allowMobileWeb = false;

    const afterSession = await sessionRoute(
      new NextRequest("http://localhost/api/view/board-deck-secret/session", {
        headers: { "user-agent": IPHONE_SAFARI_UA, "x-forwarded-for": "198.51.100.9" },
      }),
      { params: Promise.resolve({ slug: state.doc.slug }) },
    );
    expect(await afterSession.json()).toMatchObject({ status: "mobile_web_disabled" });

    const afterPage = await pageRoute(
      new NextRequest("http://localhost/api/view/board-deck-secret/page/1", {
        headers: { "user-agent": IPHONE_SAFARI_UA, "x-forwarded-for": "198.51.100.9" },
      }),
      { params: Promise.resolve({ slug: state.doc.slug, n: "1" }) },
    );
    expect(afterPage.status).toBe(401);
    expect(await afterPage.json()).toMatchObject({ status: "mobile_web_disabled" });
  });
});
