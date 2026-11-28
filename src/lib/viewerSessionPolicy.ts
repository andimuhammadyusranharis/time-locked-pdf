export type ViewerSessionStatus =
  | "valid"
  | "missing"
  | "expired"
  | "revoked"
  | "document_inactive"
  | "device_mismatch"
  | "web_viewer_disabled";

export type ClientType = "web" | "native";

export interface SessionLike {
  expiresAt: Date;
  revokedAt: Date | null;
  ipAddress?: string;
  userAgent?: string;
  clientType?: string;
}

export interface DocumentLike {
  isActive: boolean;
  allowWebViewer?: boolean;
}

export interface ClientFingerprint {
  ip: string;
  userAgent: string;
}

/**
 * Pure decision function: is this viewer session currently allowed to read the document?
 * When `client` is supplied, enforces single-device binding against the unlocking client's
 * IP address and User-Agent so copied session tokens cannot stream on another device.
 * Web sessions are rejected when the document is restricted to the native viewer.
 */
export function evaluateViewerSession(
  session: SessionLike | null | undefined,
  doc: DocumentLike,
  now: Date = new Date(),
  client?: ClientFingerprint,
): ViewerSessionStatus {
  if (!session) return "missing";
  if (!doc.isActive) return "document_inactive";
  if (session.revokedAt) return "revoked";
  if (session.expiresAt.getTime() <= now.getTime()) return "expired";
  if (doc.allowWebViewer === false && (session.clientType ?? "web") === "web") return "web_viewer_disabled";
  if (client) {
    if (session.ipAddress && session.ipAddress !== client.ip) return "device_mismatch";
    if (session.userAgent && session.userAgent !== client.userAgent) return "device_mismatch";
  }
  return "valid";
}

export function computeSessionExpiry(now: Date, sessionDurationSec: number): Date {
  return new Date(now.getTime() + sessionDurationSec * 1000);
}

export function viewerCookieName(documentId: string): string {
  return `tlp_v_${documentId}`;
}

export const NATIVE_CLIENT_HEADER = "x-tlp-client";

/**
 * Determine which client type is making a request. Native mode is only honoured when the
 * operator enabled the Phase 2 native API; otherwise every request is treated as web.
 * NOTE: a header is a declaration, not proof. Phase 2 must add client attestation
 * (signed app builds / device keys) before `allowWebViewer=false` becomes a hard guarantee.
 */
export function resolveClientType(headers: Headers, nativeApiEnabled: boolean): ClientType {
  if (!nativeApiEnabled) return "web";
  return headers.get(NATIVE_CLIENT_HEADER)?.trim().toLowerCase() === "native" ? "native" : "web";
}

/** Extract `Bearer <token>` from an Authorization header. */
export function parseBearer(headers: Headers): string | null {
  const auth = headers.get("authorization");
  if (!auth) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(auth.trim());
  return m ? m[1] : null;
}
