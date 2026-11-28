import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { nativeClientApiEnabled } from "@/lib/env";
import { getClientIp, getUserAgent } from "@/lib/request";
import { clearViewerCookie, getViewerSession, publicSessionId } from "@/lib/viewerSession";
import { isMobileBrowserUserAgent, resolveClientType } from "@/lib/viewerSessionPolicy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, no-cache, must-revalidate, private" };
type Ctx = { params: Promise<{ slug: string }> };

/** Resume check for web (cookie) and native (Bearer) clients; bound to unlocking IP + User-Agent. */
export async function GET(req: NextRequest, { params }: Ctx) {
  const { slug } = await params;
  const doc = await prisma.document.findUnique({ where: { slug } });
  if (!doc) return NextResponse.json({ status: "not_found" }, { status: 404, headers: NO_STORE });
  if (!doc.isActive) return NextResponse.json({ status: "document_inactive" }, { headers: NO_STORE });

  const { status, session } = await getViewerSession(doc, req.headers);
  if (status !== "valid" || !session) {
    const clientType = resolveClientType(req.headers, nativeClientApiEnabled());
    let effectiveStatus = status;
    if (status === "missing" && clientType === "web") {
      if (!doc.allowWebViewer) effectiveStatus = "web_viewer_disabled";
      else if (!doc.allowMobileWeb && isMobileBrowserUserAgent(getUserAgent(req.headers))) {
        effectiveStatus = "mobile_web_disabled";
      }
    }
    return NextResponse.json(
      { status: effectiveStatus, allowWebViewer: doc.allowWebViewer, allowMobileWeb: doc.allowMobileWeb },
      { headers: NO_STORE },
    );
  }
  return NextResponse.json(
    {
      status,
      clientType: session.clientType,
      expiresAt: session.expiresAt.toISOString(),
      serverNow: Date.now(),
      pageCount: doc.pageCount,
      sessionId: publicSessionId(session),
      viewerIp: getClientIp(req.headers),
    },
    { headers: NO_STORE },
  );
}

/** Viewer-initiated "end session". */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const { slug } = await params;
  const doc = await prisma.document.findUnique({ where: { slug } });
  if (!doc) return NextResponse.json({ ok: true }, { headers: NO_STORE });
  const { session } = await getViewerSession(doc, req.headers);
  if (session && !session.revokedAt) {
    await prisma.viewerSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
  }
  await clearViewerCookie(doc);
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
