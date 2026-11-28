import { NextResponse, type NextRequest } from "next/server";
import { ensureAdminSeeded, setAdminCookie, verifyAdminCredentials } from "@/lib/adminAuth";
import { getLoginLimiter } from "@/lib/rateLimit";
import { getClientIp } from "@/lib/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const ip = getClientIp(req.headers);
  const limiter = getLoginLimiter();
  const status = limiter.status(ip);
  if (!status.allowed) {
    return NextResponse.json(
      { error: "Too many failed login attempts. Try again later.", retryAfterSec: Math.ceil(status.retryAfterMs / 1000) },
      { status: 429, headers: { "Retry-After": String(Math.ceil(status.retryAfterMs / 1000)) } },
    );
  }

  let body: { email?: unknown; password?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const email = typeof body.email === "string" ? body.email.slice(0, 200) : "";
  const password = typeof body.password === "string" ? body.password.slice(0, 200) : "";
  if (!email || !password) return NextResponse.json({ error: "Email and password are required." }, { status: 400 });

  await ensureAdminSeeded();
  const user = await verifyAdminCredentials(email, password);
  if (!user) {
    limiter.hit(ip);
    return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
  }
  limiter.reset(ip);
  await setAdminCookie(user.id, req);
  return NextResponse.json({ ok: true });
}
