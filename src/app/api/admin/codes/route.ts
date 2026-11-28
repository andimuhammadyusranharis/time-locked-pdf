import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/adminAuth";
import { prisma } from "@/lib/db";
import { getCurrentCode } from "@/lib/totp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Current rotating code for every document plus the server clock (for skew correction). */
export async function GET() {
  const { response } = await requireAdminApi();
  if (response) return response;

  const docs = await prisma.document.findMany({
    select: { id: true, secret: true, passwordDurationSec: true, gracePeriodSec: true },
  });
  const now = Date.now();
  const codes = docs.map((d) => {
    const c = getCurrentCode(d.secret, d.passwordDurationSec, now);
    return {
      id: d.id,
      code: c.code,
      durationSec: c.durationSec,
      gracePeriodSec: d.gracePeriodSec,
      windowStartMs: c.windowStartMs,
      windowEndMs: c.windowEndMs,
    };
  });
  return NextResponse.json(
    { serverNow: now, codes },
    { headers: { "Cache-Control": "no-store, no-cache, must-revalidate, private" } },
  );
}
