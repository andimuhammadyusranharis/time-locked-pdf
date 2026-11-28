import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { requireAdminApi } from "@/lib/adminAuth";
import { prisma } from "@/lib/db";
import { getAdminDocumentDTO } from "@/lib/documents";
import { getStorage } from "@/lib/storage";
import { validateDocumentSettings } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const { response } = await requireAdminApi();
  if (response) return response;
  const { id } = await params;

  const doc = await prisma.document.findUnique({ where: { id } });
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const result = validateDocumentSettings(body, doc);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  const data: Record<string, unknown> = { ...result.value };
  if (body.rotateSecret === true) data.secret = randomBytes(32).toString("hex");

  const revokeSessionId = typeof body.revokeSessionId === "string" ? body.revokeSessionId.trim() : "";

  const now = new Date();
  const ops = [];
  if (Object.keys(data).length > 0) {
    ops.push(prisma.document.update({ where: { id }, data }));
  }
  if (body.revokeSessions === true) {
    ops.push(prisma.viewerSession.updateMany({ where: { documentId: id, revokedAt: null }, data: { revokedAt: now } }));
  } else if (revokeSessionId) {
    ops.push(
      prisma.viewerSession.updateMany({
        where: { id: revokeSessionId, documentId: id, revokedAt: null },
        data: { revokedAt: now },
      }),
    );
  }
  if (ops.length > 0) await prisma.$transaction(ops);

  const dto = await getAdminDocumentDTO(id);
  return NextResponse.json({ document: dto });
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const { response } = await requireAdminApi();
  if (response) return response;
  const { id } = await params;

  const doc = await prisma.document.findUnique({ where: { id } });
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await prisma.document.delete({ where: { id } }); // cascades viewer sessions
  await getStorage().delete(doc.fileUuid);
  return NextResponse.json({ ok: true });
}
