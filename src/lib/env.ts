import path from "node:path";

let warned = false;

export function getSessionSecret(): string {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 32 && !s.startsWith("change-me")) return s;
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_INSECURE_SECRET !== "true") {
    if (s && s.length >= 16) {
      if (!warned) console.warn("[time-locked-pdf] SESSION_SECRET looks weak; set a 32+ char random value.");
      warned = true;
      return s;
    }
    throw new Error("SESSION_SECRET must be set (32+ random characters) in production.");
  }
  if (!warned) console.warn("[time-locked-pdf] Using a weak/dev SESSION_SECRET. Set SESSION_SECRET in .env.");
  warned = true;
  return s && s.length > 0 ? s : "dev-only-insecure-session-secret-do-not-use-in-prod";
}

export function getMaxUploadBytes(): number {
  const mb = Number(process.env.MAX_UPLOAD_MB ?? 50);
  return (Number.isFinite(mb) && mb > 0 ? mb : 50) * 1024 * 1024;
}

export function getStorageDir(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), process.env.STORAGE_DIR || "./storage/uploads");
}

export function getAdminSessionTtlSec(): number {
  const n = Number(process.env.ADMIN_SESSION_TTL_SEC ?? 28_800);
  return Number.isFinite(n) && n > 60 ? Math.floor(n) : 28_800;
}

export function isHttpsRequest(req?: { headers: Headers; url?: string }): boolean {
  if (!req) return false;
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (proto === "https") return true;
  if (proto === "http") return false;
  return Boolean(req.url?.startsWith("https://"));
}

export function useSecureCookies(req?: { headers: Headers; url?: string }): boolean {
  const v = (process.env.SECURE_COOKIES ?? "auto").toLowerCase();
  if (v === "true") return true;
  if (v === "false") return false;
  // In "auto" mode, enable Secure when the request actually arrived over HTTPS
  // (avoids silently dropping cookies when testing `next start` on plain http://localhost).
  if (req) return isHttpsRequest(req);
  return process.env.NODE_ENV === "production";
}

export function trustProxy(): boolean {
  return process.env.TRUST_PROXY === "true";
}

/** Phase 2 hook: accept `X-TLP-Client: native` + `Authorization: Bearer` viewer sessions. */
export function nativeClientApiEnabled(): boolean {
  return process.env.NATIVE_CLIENT_API_ENABLED === "true";
}
