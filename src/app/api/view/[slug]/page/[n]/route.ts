import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { applyWatermark, encodeWebp, renderPdfPage } from "@/lib/pdf";
import { getClientIp } from "@/lib/request";
import { getStorage } from "@/lib/storage";
import { getViewerSession, publicSessionId } from "@/lib/viewerSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const NO_STORE = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  Expires: "0",
};

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string; n: string }> }) {
  const { slug, n } = await params;

  const doc = await prisma.document.findUnique({ where: { slug } });
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });

  const { status, session } = await getViewerSession(doc, req.headers);
  if (status !== "valid" || !session) {
    return NextResponse.json({ error: "Unauthorized", status }, { status: 401, headers: NO_STORE });
  }

  if (!/^\d{1,5}$/.test(n)) return NextResponse.json({ error: "Invalid page" }, { status: 400, headers: NO_STORE });
  const pageNumber = Number(n);
  if (pageNumber < 1 || pageNumber > doc.pageCount) {
    return NextResponse.json({ error: "Page out of range" }, { status: 400, headers: NO_STORE });
  }

  const data = await getStorage().read(doc.fileUuid);
  const canvas = await renderPdfPage(data, pageNumber);
  const timestamp = new Date().toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
  applyWatermark(canvas, {
    sessionId: publicSessionId(session),
    ip: getClientIp(req.headers),
    slug: doc.slug,
    timestamp,
    pageNumber,
    pageCount: doc.pageCount,
  });
  const image = await encodeWebp(canvas);

  return new NextResponse(new Uint8Array(image), {
    status: 200,
    headers: {
      ...NO_STORE,
      "Content-Type": "image/webp",
      "Content-Length": String(image.length),
      "Content-Disposition": `inline; filename="page-${pageNumber}.webp"`,
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
    },
  });
}
