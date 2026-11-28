import { cookies } from "next/headers";
import type { Document, ViewerSession } from "@prisma/client";
import { prisma } from "./db";
import { randomToken, sha256Hex, signValue, unsignValue } from "./crypto";
import { getSessionSecret, nativeClientApiEnabled, useSecureCookies } from "./env";
import { getClientIp, getUserAgent } from "./request";
import {
  computeSessionExpiry,
  evaluateViewerSession,
  parseBearer,
  viewerCookieName,
  type ClientFingerprint,
  type ClientType,
  type ViewerSessionStatus,
} from "./viewerSessionPolicy";

/**
 * Create a device-bound viewer session.
 * - web: token delivered only as an HttpOnly + SameSite=Strict signed cookie.
 * - native (Phase 2): token returned to the caller so the native app can store it in the OS
 *   keystore and send it as `Authorization: Bearer <token>`.
 */
export async function createViewerSession(
  doc: Document,
  ip: string,
  userAgent: string,
  req?: { headers: Headers; url?: string },
  clientType: ClientType = "web",
  now = new Date(),
) {
  const jar = await cookies();
  const secret = getSessionSecret();

  // Single-active-viewer tightening: revoke this client's previous session for the document.
  const prevSigned = jar.get(viewerCookieName(doc.id))?.value ?? (req ? parseBearer(req.headers) : null);
  const prevToken = unsignValue(prevSigned, secret);
  if (prevToken) {
    await prisma.viewerSession.updateMany({
      where: { documentId: doc.id, tokenHash: sha256Hex(prevToken), revokedAt: null },
      data: { revokedAt: now },
    });
  }

  const token = randomToken(32);
  const session = await prisma.viewerSession.create({
    data: {
      documentId: doc.id,
      tokenHash: sha256Hex(token),
      ipAddress: ip,
      userAgent,
      clientType,
      expiresAt: computeSessionExpiry(now, doc.sessionDurationSec),
    },
  });
  const signed = signValue(token, secret);

  if (clientType === "web") {
    const maxAge = Math.max(1, Math.ceil((session.expiresAt.getTime() - now.getTime()) / 1000));
    jar.set(viewerCookieName(doc.id), signed, {
      httpOnly: true,
      sameSite: "strict",
      secure: useSecureCookies(req),
      path: "/",
      maxAge,
    });
    return { session, bearerToken: null as string | null };
  }
  return { session, bearerToken: signed };
}

/**
 * Resolve the viewer session from the HttpOnly cookie (web) or, when the native API is
 * enabled, from `Authorization: Bearer <token>` (Phase 2 native client). Both paths share
 * the exact same policy evaluation, so `/api/view/[slug]/*` serves either client unchanged.
 */
export async function getViewerSession(
  doc: Document,
  reqHeaders?: Headers,
): Promise<{ status: ViewerSessionStatus; session: ViewerSession | null }> {
  const secret = getSessionSecret();
  const bearer = reqHeaders && nativeClientApiEnabled() ? parseBearer(reqHeaders) : null;
  const signed = bearer ?? (await cookies()).get(viewerCookieName(doc.id))?.value;
  const token = unsignValue(signed, secret);
  if (!token) return { status: "missing", session: null };
  const session = await prisma.viewerSession.findUnique({ where: { tokenHash: sha256Hex(token) } });
  if (!session || session.documentId !== doc.id) return { status: "missing", session: null };
  // A bearer token must belong to a native session and a cookie to a web session.
  if ((bearer ? "native" : "web") !== session.clientType) return { status: "missing", session: null };
  const client: ClientFingerprint | undefined = reqHeaders
    ? { ip: getClientIp(reqHeaders), userAgent: getUserAgent(reqHeaders) }
    : undefined;
  return { status: evaluateViewerSession(session, doc, new Date(), client), session };
}

export async function clearViewerCookie(doc: Document) {
  (await cookies()).set(viewerCookieName(doc.id), "", { httpOnly: true, sameSite: "strict", path: "/", maxAge: 0 });
}

/** Short, non-secret identifier stamped into watermarks and admin session tables. */
export function publicSessionId(session: Pick<ViewerSession, "id">): string {
  return session.id.slice(-12).toUpperCase();
}
