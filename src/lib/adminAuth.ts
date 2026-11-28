import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "./db";
import { sha256Hex, signValue, unsignValue } from "./crypto";
import { getAdminSessionTtlSec, getSessionSecret, useSecureCookies } from "./env";

export const ADMIN_COOKIE = "tlp_admin";

interface AdminPayload {
  uid: string;
  exp: number; // unix ms
}

export function encodeAdminSession(payload: AdminPayload, secret: string): string {
  return signValue(Buffer.from(JSON.stringify(payload)).toString("base64url"), secret);
}

export function decodeAdminSession(cookie: string | undefined, secret: string, now = Date.now()): AdminPayload | null {
  const raw = unsignValue(cookie, secret);
  if (!raw) return null;
  try {
    const p = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as AdminPayload;
    if (typeof p.uid !== "string" || typeof p.exp !== "number" || p.exp <= now) return null;
    return p;
  } catch {
    return null;
  }
}

let lastSyncedEnvFingerprint: string | null = null;

/**
 * Sync the `.env`-configured `ADMIN_EMAIL` / `ADMIN_PASSWORD` into SQLite automatically:
 * - Creates the admin user if `ADMIN_EMAIL` is not in `AdminUser` yet.
 * - Updates its bcrypt hash if `ADMIN_PASSWORD` in `.env` changed since last sync.
 */
export async function ensureAdminSeeded(): Promise<void> {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) return;

  const fingerprint = sha256Hex(`${email}\0${password}`);
  const existing = await prisma.adminUser.findUnique({ where: { email } });
  if (!existing) {
    await prisma.adminUser.create({ data: { email, passwordHash: await bcrypt.hash(password, 12) } });
    lastSyncedEnvFingerprint = fingerprint;
    console.log(`[time-locked-pdf] Seeded admin user ${email}`);
    return;
  }

  if (lastSyncedEnvFingerprint === fingerprint) return;
  const matches = await bcrypt.compare(password, existing.passwordHash);
  if (!matches) {
    await prisma.adminUser.update({
      where: { id: existing.id },
      data: { passwordHash: await bcrypt.hash(password, 12) },
    });
    console.log(`[time-locked-pdf] Synced updated password for admin user ${email}`);
  }
  lastSyncedEnvFingerprint = fingerprint;
}

// Used to equalize timing when the email doesn't exist.
const DUMMY_HASH = "$2a$12$CwTycUXWue0Thq9StjUM0uJ8.Zx6i6zb6fJpZxqYzMEOvF1oGKqSa";

export async function verifyAdminCredentials(email: string, password: string) {
  const user = await prisma.adminUser.findUnique({ where: { email: email.trim().toLowerCase() } });
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  return ok && user ? user : null;
}

export async function setAdminCookie(uid: string, req?: { headers: Headers; url?: string }) {
  const ttl = getAdminSessionTtlSec();
  const value = encodeAdminSession({ uid, exp: Date.now() + ttl * 1000 }, getSessionSecret());
  (await cookies()).set(ADMIN_COOKIE, value, {
    httpOnly: true,
    sameSite: "strict",
    secure: useSecureCookies(req),
    path: "/",
    maxAge: ttl,
  });
}

export async function clearAdminCookie() {
  (await cookies()).set(ADMIN_COOKIE, "", { httpOnly: true, sameSite: "strict", path: "/", maxAge: 0 });
}

export async function getAdmin() {
  const payload = decodeAdminSession((await cookies()).get(ADMIN_COOKIE)?.value, getSessionSecret());
  if (!payload) return null;
  return prisma.adminUser.findUnique({ where: { id: payload.uid }, select: { id: true, email: true } });
}

/** For API routes: returns the admin, or a 401 response to return directly. */
export async function requireAdminApi() {
  const admin = await getAdmin();
  if (!admin) return { admin: null, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) } as const;
  return { admin, response: null } as const;
}
