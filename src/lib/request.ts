import { trustProxy } from "./env";

/**
 * Best-effort client IP. The Next.js server appends the socket address to
 * X-Forwarded-For, so without a trusted proxy we take the LAST hop (not spoofable by
 * the client); behind a trusted proxy (TRUST_PROXY=true) we take the first.
 */
export function getClientIp(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  let ip = "";
  if (xff) {
    const parts = xff.split(",").map((p) => p.trim()).filter(Boolean);
    ip = (trustProxy() ? parts[0] : parts[parts.length - 1]) ?? "";
  }
  if (!ip) ip = headers.get("x-real-ip")?.trim() ?? "";
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  if (ip === "::1") ip = "127.0.0.1";
  return ip.slice(0, 64) || "unknown";
}

export function getUserAgent(headers: Headers): string {
  return (headers.get("user-agent") ?? "unknown").slice(0, 300);
}
