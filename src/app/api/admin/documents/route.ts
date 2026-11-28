import { randomBytes, randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { requireAdminApi } from "@/lib/adminAuth";
import { prisma } from "@/lib/db";
import { listAdminDocuments, toAdminDTO } from "@/lib/documents";
import { getMaxUploadBytes } from "@/lib/env";
import { getPdfPageCount } from "@/lib/pdf";
import { getStorage } from "@/lib/storage";
import { DEFAULT_GRACE_PERIOD_SEC, DEFAULT_PASSWORD_DURATION_SEC } from "@/lib/totp";
import { slugify, validateDocumentSettings, validatePdfUpload } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET() {
  const { response } = await requireAdminApi();
  if (response) return response;
  return NextResponse.json({ documents: await listAdminDocuments() });
}

export async function POST(req: NextRequest) {
  const { response } = await requireAdminApi();
  if (response) return response;

  const maxBytes = getMaxUploadBytes();
  const contentLength = Number(req.headers.get("content-length") ?? 0);
  if (contentLength > maxBytes + 1024 * 1024) {
    return NextResponse.json({ error: "Upload exceeds the maximum size." }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart/form-data." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "A PDF file is required." }, { status: 400 });

  const buf = Buffer.from(await file.arrayBuffer());
  const uploadError = validatePdfUpload({ name: file.name, type: file.type, size: buf.length }, buf, maxBytes);
  if (uploadError) return NextResponse.json({ error: uploadError }, { status: 400 });

  const settings = validateDocumentSettings({
    title: (form.get("title") as string | null) || file.name.replace(/\.pdf$/i, ""),
    description: (form.get("description") as string | null) ?? "",
    passwordDurationSec: form.get("passwordDurationSec") ?? DEFAULT_PASSWORD_DURATION_SEC,
    sessionDurationSec: form.get("sessionDurationSec") ?? 1800,
    gracePeriodSec: form.get("gracePeriodSec") ?? DEFAULT_GRACE_PERIOD_SEC,
    allowMobileWeb: form.get("allowMobileWeb") ?? true,
  });
  if (!settings.ok) return NextResponse.json({ error: settings.error }, { status: 400 });

  let pageCount: number;
  try {
    pageCount = await getPdfPageCount(buf);
  } catch {
    return NextResponse.json({ error: "Could not parse PDF (corrupted or password-protected)." }, { status: 400 });
  }
  if (pageCount < 1) return NextResponse.json({ error: "PDF has no pages." }, { status: 400 });

  const fileUuid = randomUUID();
  const storage = getStorage();
  await storage.save(fileUuid, buf);

  try {
    const v = settings.value;
    const doc = await prisma.document.create({
      data: {
        slug: `${slugify(v.title!)}-${randomBytes(6).toString("base64url").replace(/[-_]/g, "x").toLowerCase()}`,
        title: v.title!,
        description: v.description ?? null,
        fileUuid,
        originalName: file.name.slice(0, 255),
        fileSize: buf.length,
        pageCount,
        secret: randomBytes(32).toString("hex"),
        passwordDurationSec: v.passwordDurationSec!,
        sessionDurationSec: v.sessionDurationSec!,
        gracePeriodSec: v.gracePeriodSec!,
        allowMobileWeb: v.allowMobileWeb ?? true,
      },
    });
    return NextResponse.json({ document: toAdminDTO(doc) }, { status: 201 });
  } catch (err) {
    await storage.delete(fileUuid);
    throw err;
  }
}
