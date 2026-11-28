import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { nativeClientApiEnabled } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VIEWER_API_VERSION = 1;

/**
 * Public, unauthenticated document discovery for web and (Phase 2) native clients.
 * Exposes no secrets and no page content — only what a client needs to decide how to unlock.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const doc = await prisma.document.findUnique({
    where: { slug },
    select: { title: true, isActive: true, allowWebViewer: true, allowMobileWeb: true },
  });
  const headers = { "Cache-Control": "no-store, no-cache, must-revalidate, private" };
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404, headers });
  return NextResponse.json(
    {
      apiVersion: VIEWER_API_VERSION,
      title: doc.title,
      isActive: doc.isActive,
      allowWebViewer: doc.allowWebViewer,
      allowMobileWeb: doc.allowMobileWeb,
      nativeClientSupported: nativeClientApiEnabled(),
      auth: {
        web: "HttpOnly SameSite=Strict cookie set by POST verify",
        native: nativeClientApiEnabled()
          ? "POST verify with header X-TLP-Client: native -> sessionToken; send Authorization: Bearer <sessionToken>"
          : "disabled",
      },
      endpoints: {
        verify: `/api/view/${slug}/verify`,
        session: `/api/view/${slug}/session`,
        page: `/api/view/${slug}/page/{n}`,
      },
    },
    { headers },
  );
}
