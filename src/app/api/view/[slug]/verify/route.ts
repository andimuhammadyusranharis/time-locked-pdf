import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { nativeClientApiEnabled } from "@/lib/env";
import { getVerifyGuard } from "@/lib/rateLimit";
import { getClientIp, getUserAgent } from "@/lib/request";
import { verifyCode } from "@/lib/totp";
import { createViewerSession, publicSessionId } from "@/lib/viewerSession";
import { isMobileBrowserUserAgent, resolveClientType } from "@/lib/viewerSessionPolicy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, no-cache, must-revalidate, private" };

export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ip = getClientIp(req.headers);
  const ua = getUserAgent(req.headers);
  const clientType = resolveClientType(req.headers, nativeClientApiEnabled());

  const doc = await prisma.document.findUnique({ where: { slug } });
  if (!doc || !doc.isActive) {
    return NextResponse.json({ error: "This document is not available." }, { status: 404, headers: NO_STORE });
  }
  if (clientType === "web" && !doc.allowWebViewer) {
    return NextResponse.json(
      { error: "This document can only be opened in the secure native viewer.", code: "native_client_required" },
      { status: 403, headers: NO_STORE },
    );
  }
  if (clientType === "web" && !doc.allowMobileWeb && isMobileBrowserUserAgent(ua)) {
    return NextResponse.json(
      {
        error: "Mobile web browsers are disabled for this document. Please open on a desktop browser or the secure native viewer.",
        code: "mobile_web_disabled",
      },
      { status: 403, headers: NO_STORE },
    );
  }

  const guard = getVerifyGuard();
  const gate = guard.check(ip, doc.id);
  if (!gate.allowed) {
    const retryAfterSec = Math.ceil(gate.retryAfterMs / 1000);
    return NextResponse.json(
      { error: `Too many failed attempts. Try again in ${retryAfterSec}s.`, retryAfterSec },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(retryAfterSec) } },
    );
  }

  let password = "";
  try {
    const body = await req.json();
    password = typeof body?.password === "string" ? body.password.slice(0, 64) : "";
  } catch {
    /* fall through to invalid */
  }

  const result = verifyCode(doc.secret, password, doc.passwordDurationSec, doc.gracePeriodSec);
  if (!result.ok) {
    const after = guard.recordFailure(ip, doc.id);
    return NextResponse.json(
      {
        error: "Invalid or expired access code.",
        remainingAttempts: after.remaining,
        retryAfterSec: after.allowed ? 0 : Math.ceil(after.retryAfterMs / 1000),
      },
      { status: 401, headers: NO_STORE },
    );
  }

  guard.recordSuccess(ip, doc.id);
  const { session, bearerToken } = await createViewerSession(doc, ip, ua, req, clientType);
  return NextResponse.json(
    {
      ok: true,
      clientType,
      expiresAt: session.expiresAt.toISOString(),
      serverNow: Date.now(),
      pageCount: doc.pageCount,
      sessionId: publicSessionId(session),
      viewerIp: ip,
      ...(bearerToken ? { sessionToken: bearerToken, tokenType: "Bearer" } : {}),
    },
    { headers: NO_STORE },
  );
}
