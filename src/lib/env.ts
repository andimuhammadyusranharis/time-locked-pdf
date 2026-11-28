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
  const raw = process.env.MAX_UPLOAD_MB;
  // On Vercel serverless functions, request bodies cap at 4.5 MB unless overridden.
  const defaultMb = process.env.VERCEL === "1" ? 4 : 50;
  const mb = raw !== undefined && raw !== "" ? Number(raw) : defaultMb;
  return (Number.isFinite(mb) && mb > 0 ? mb : defaultMb) * 1024 * 1024;
}

export type StorageBackendMode = "auto" | "db" | "s3" | "local";

export function getStorageBackend(): StorageBackendMode {
  const v = (process.env.STORAGE_BACKEND ?? "auto").trim().toLowerCase();
  if (v === "db" || v === "s3" || v === "local") return v;
  return "auto";
}

export function getStorageEncryptionKey(): string | null {
  const k = process.env.STORAGE_ENCRYPTION_KEY?.trim();
  return k && k.length >= 16 ? k : null;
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
  if (req) return isHttpsRequest(req);
  return process.env.NODE_ENV === "production";
}

export function trustProxy(): boolean {
  return process.env.TRUST_PROXY === "true" || process.env.VERCEL === "1";
}

/** Phase 2 hook: accept `X-TLP-Client: native` + `Authorization: Bearer` viewer sessions. */
export function nativeClientApiEnabled(): boolean {
  return process.env.NATIVE_CLIENT_API_ENABLED === "true";
}
