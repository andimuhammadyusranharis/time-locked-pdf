// End-to-end smoke test against a production build.
// Usage: npm run build && npm run e2e
// Spawns `next start` on E2E_PORT (default 3100) unless BASE_URL is given, then exercises:
// admin login -> upload -> live code -> viewer unlock -> watermarked page render ->
// single-active-viewer User-Agent binding -> individual session revocation -> rate limit -> pause -> delete.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { makePdf } from "./make-pdf.mjs";

try {
  process.loadEnvFile?.(".env");
} catch {}

const PORT = Number(process.env.E2E_PORT ?? 3100);
const BASE = process.env.BASE_URL ?? `http://localhost:${PORT}`;
const OUT = path.resolve("e2e-output");
mkdirSync(OUT, { recursive: true });

let server;
let passed = 0;
const failures = [];

function check(name, cond, extra = "") {
  if (cond) {
    passed++;
    console.log(`  ✔ ${name}`);
  } else {
    failures.push(name);
    console.log(`  ✘ ${name} ${extra}`);
  }
}

class Jar {
  cookies = new Map();
  raw = [];
  userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) E2EViewer/1.0";
  constructor(ua) {
    if (ua) this.userAgent = ua;
  }
  store(res) {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      this.raw.push(c);
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
  }
  header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

async function req(jar, method, url, { json, body, headers = {} } = {}) {
  const h = { "user-agent": jar?.userAgent ?? "E2EClient/1.0", ...headers };
  if (jar && jar.cookies.size) h.cookie = jar.header();
  if (json !== undefined) {
    h["content-type"] = "application/json";
    body = JSON.stringify(json);
  }
  const res = await fetch(BASE + url, { method, headers: h, body, redirect: "manual" });
  jar?.store(res);
  return res;
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/admin/login`);
      if (r.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("Server did not start");
}

async function main() {
  if (!process.env.BASE_URL) {
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT)], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NODE_ENV: "production", SECURE_COOKIES: "false", NATIVE_CLIENT_API_ENABLED: "true" },
    });
    server.stderr.on("data", (d) => process.stderr.write(`[server] ${d}`));
  }
  await waitForServer();
  console.log(`Server ready at ${BASE}\n`);

  const admin = new Jar("AdminBrowser/1.0");
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;

  console.log("Admin auth");
  check("unauthenticated /admin redirects to login", [307, 308].includes((await req(null, "GET", "/admin")).status));
  check("unauthenticated admin API is 401", (await req(null, "GET", "/api/admin/documents")).status === 401);
  check("wrong admin password rejected", (await req(null, "POST", "/api/admin/login", { json: { email, password: "nope-nope" } })).status === 401);
  const login = await req(admin, "POST", "/api/admin/login", { json: { email, password } });
  check("admin login succeeds", login.status === 200);
  const adminCookie = admin.raw.find((c) => c.startsWith("tlp_admin=")) ?? "";
  check("admin cookie is HttpOnly + SameSite=Strict", /httponly/i.test(adminCookie) && /samesite=strict/i.test(adminCookie), adminCookie);
  const dash = await req(admin, "GET", "/admin");
  check("admin dashboard renders", dash.status === 200 && (await dash.text()).includes("Upload PDF"));

  console.log("\nUpload validation");
  const fake = new FormData();
  fake.append("file", new Blob(["<html>not a pdf</html>"], { type: "application/pdf" }), "evil.pdf");
  let r = await req(admin, "POST", "/api/admin/documents", { body: fake });
  check("non-PDF bytes rejected (magic header)", r.status === 400, String(r.status));
  const wrongExt = new FormData();
  wrongExt.append("file", new Blob([makePdf(1)], { type: "application/pdf" }), "doc.txt");
  r = await req(admin, "POST", "/api/admin/documents", { body: wrongExt });
  check("wrong extension rejected", r.status === 400);

  const fd = new FormData();
  fd.append("file", new Blob([makePdf(3)], { type: "application/pdf" }), "e2e-sample.pdf");
  fd.append("title", "E2E Sample Report");
  fd.append("passwordDurationSec", "60");
  fd.append("sessionDurationSec", "900");
  r = await req(admin, "POST", "/api/admin/documents", { body: fd });
  const { document: doc } = await r.json();
  check("valid PDF upload -> 201", r.status === 201);
  check("page count detected", doc?.pageCount === 3);
  check("secret / fileUuid not exposed", doc && !("secret" in doc) && !("fileUuid" in doc));

  console.log("\nLive password");
  r = await req(admin, "GET", "/api/admin/codes");
  const codes = await r.json();
  const live = codes.codes.find((c) => c.id === doc.id);
  check("codes endpoint returns server time", typeof codes.serverNow === "number");
  check("8-char unambiguous code", /^[2-9A-HJ-NP-Z]{8}$/.test(live?.code ?? ""), live?.code);
  check("window aligned to duration", live.windowEndMs - live.windowStartMs === 60_000 && live.windowEndMs > codes.serverNow);
  check("codes endpoint is no-store", (r.headers.get("cache-control") ?? "").includes("no-store"));

  console.log("\nViewer & Device Binding");
  const viewer = new Jar("ViewerBrowser/1.0");
  r = await req(viewer, "GET", `/view/${doc.slug}`);
  check("viewer page renders", r.status === 200);
  check("unknown slug 404", (await req(null, "GET", "/view/does-not-exist")).status === 404);
  r = await req(viewer, "GET", `/api/view/${doc.slug}/page/1`);
  check("page image without session -> 401", r.status === 401);
  r = await req(viewer, "GET", `/api/view/${doc.slug}/session`);
  check("session status 'missing' before unlock", (await r.json()).status === "missing");

  r = await req(viewer, "POST", `/api/view/${doc.slug}/verify`, { json: { password: "ZZZZ-ZZZZ" } });
  const bad = await r.json();
  check("wrong code -> 401 with remaining attempts", r.status === 401 && bad.remainingAttempts === 4, JSON.stringify(bad));

  const fresh = (await (await req(admin, "GET", "/api/admin/codes")).json()).codes.find((c) => c.id === doc.id);
  r = await req(viewer, "POST", `/api/view/${doc.slug}/verify`, {
    json: { password: `${fresh.code.slice(0, 4)}-${fresh.code.slice(4).toLowerCase()}` },
  });
  const ok = await r.json();
  check("correct code unlocks + returns sessionId", r.status === 200 && ok.ok === true && typeof ok.sessionId === "string", JSON.stringify(ok));
  const vCookie = viewer.raw.find((c) => c.startsWith(`tlp_v_${doc.id}=`)) ?? "";
  check("viewer cookie HttpOnly + SameSite=Strict + Max-Age", /httponly/i.test(vCookie) && /samesite=strict/i.test(vCookie) && /max-age=9\d\d/i.test(vCookie), vCookie);
  const exp = Date.parse(ok.expiresAt) - ok.serverNow;
  check("session expires per document session duration (~900s)", exp > 895_000 && exp <= 900_000, String(exp));

  r = await req(viewer, "GET", `/api/view/${doc.slug}/session`);
  check("session resumable on same device (refresh)", (await r.json()).status === "valid");

  // Single-Active-Viewer Guard: replay exact same cookie from a different User-Agent -> rejected!
  const hijacker = new Jar("StolenCookieDevice/9.9");
  hijacker.cookies = new Map(viewer.cookies);
  r = await req(hijacker, "GET", `/api/view/${doc.slug}/page/1`);
  const hijackBody = await r.json();
  check("stolen cookie on mismatched User-Agent -> 401 device_mismatch", r.status === 401 && hijackBody.status === "device_mismatch", JSON.stringify(hijackBody));

  for (const n of [1, 3]) {
    const t = Date.now();
    r = await req(viewer, "GET", `/api/view/${doc.slug}/page/${n}`);
    const buf = Buffer.from(await r.arrayBuffer());
    writeFileSync(path.join(OUT, `page-${n}.webp`), buf);
    check(`page ${n} -> 200 image/webp (${buf.length} bytes, ${Date.now() - t}ms)`, r.status === 200 && r.headers.get("content-type") === "image/webp");
    check(`page ${n} is WebP, not PDF`, buf.subarray(8, 12).toString() === "WEBP" && !buf.subarray(0, 5).toString().startsWith("%PDF"));
    check(`page ${n} Cache-Control strict`, r.headers.get("cache-control") === "no-store, no-cache, must-revalidate, private", r.headers.get("cache-control"));
    check(`page ${n} Content-Disposition inline`, (r.headers.get("content-disposition") ?? "").startsWith("inline"));
  }
  check("page 0 rejected", (await req(viewer, "GET", `/api/view/${doc.slug}/page/0`)).status === 400);
  check("page 99 rejected", (await req(viewer, "GET", `/api/view/${doc.slug}/page/99`)).status === 400);
  check("page traversal rejected", (await req(viewer, "GET", `/api/view/${doc.slug}/page/..%2F..%2Fx`)).status >= 400);
  check("storage not publicly reachable", (await req(null, "GET", "/storage/uploads")).status === 404 && (await req(null, "GET", "/storage/uploads/test.pdf")).status === 404);

  const otherViewer = new Jar();
  otherViewer.cookies.set(`tlp_v_${doc.id}`, "forged.signature");
  check("forged viewer cookie -> 401", (await req(otherViewer, "GET", `/api/view/${doc.slug}/page/1`)).status === 401);

  console.log("\nRate limiting");
  const fd2 = new FormData();
  fd2.append("file", new Blob([makePdf(1)], { type: "application/pdf" }), "rl.pdf");
  const doc2 = (await (await req(admin, "POST", "/api/admin/documents", { body: fd2 })).json()).document;
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    statuses.push((await req(null, "POST", `/api/view/${doc2.slug}/verify`, { json: { password: "WRONG234" } })).status);
  }
  check("5 failures then 429", statuses.slice(0, 4).every((s) => s === 401) && statuses[5] === 429, statuses.join(","));
  const code2 = (await (await req(admin, "GET", "/api/admin/codes")).json()).codes.find((c) => c.id === doc2.id).code;
  r = await req(null, "POST", `/api/view/${doc2.slug}/verify`, { json: { password: code2 } });
  check("even correct code blocked while rate-limited", r.status === 429 && Number(r.headers.get("retry-after")) > 0);

  console.log("\nAdmin controls & individual session revocation");
  r = await req(admin, "PATCH", `/api/admin/documents/${doc.id}`, { json: { passwordDurationSec: 120, sessionDurationSec: 3600 } });
  const upd = (await r.json()).document;
  check("update durations", r.status === 200 && upd.passwordDurationSec === 120 && upd.sessionDurationSec === 3600);
  check("active session listed in admin DTO", upd.activeSessions === 1 && upd.sessions.length === 1, JSON.stringify(upd.sessions));
  const targetSessionId = upd.sessions[0]?.id;

  r = await req(admin, "PATCH", `/api/admin/documents/${doc.id}`, { json: { gracePeriodSec: 500 } });
  check("invalid grace rejected", r.status === 400);
  await req(admin, "PATCH", `/api/admin/documents/${doc.id}`, { json: { isActive: false } });
  check("paused doc blocks page rendering", (await req(viewer, "GET", `/api/view/${doc.slug}/page/1`)).status === 401);
  check("paused doc blocks verify", (await req(null, "POST", `/api/view/${doc.slug}/verify`, { json: { password: "AAAAAAAA" } })).status === 404);
  await req(admin, "PATCH", `/api/admin/documents/${doc.id}`, { json: { isActive: true } });
  check("resumed doc serves pages again", (await req(viewer, "GET", `/api/view/${doc.slug}/page/2`)).status === 200);

  // Individual session revocation via revokeSessionId
  r = await req(admin, "PATCH", `/api/admin/documents/${doc.id}`, { json: { revokeSessionId: targetSessionId } });
  const afterSingleRevoke = (await r.json()).document;
  check("individual session revoked in admin DTO", afterSingleRevoke.activeSessions === 0);
  check("individually revoked session -> 401", (await req(viewer, "GET", `/api/view/${doc.slug}/page/1`)).status === 401);
  r = await req(viewer, "GET", `/api/view/${doc.slug}/session`);
  check("session status reports revoked", (await r.json()).status === "revoked");

  console.log("\nPhase 2 native-client readiness hooks");
  r = await req(null, "GET", `/api/view/${doc.slug}/meta`);
  const meta = await r.json();
  check("meta endpoint exposes apiVersion & allowWebViewer", r.status === 200 && meta.apiVersion === 1 && meta.allowWebViewer === true);
  r = await req(admin, "PATCH", `/api/admin/documents/${doc.id}`, { json: { allowWebViewer: false } });
  check("admin sets allowWebViewer=false", r.status === 200 && (await r.json()).document.allowWebViewer === false);
  const freshNativeCode = (await (await req(admin, "GET", "/api/admin/codes")).json()).codes.find((c) => c.id === doc.id).code;
  r = await req(viewer, "POST", `/api/view/${doc.slug}/verify`, { json: { password: freshNativeCode } });
  check("web client blocked on native-only document (403)", r.status === 403);

  const nativeJar = new Jar("TimeLockedNativeViewer/2.0 (Windows NT 10.0)");
  r = await req(nativeJar, "POST", `/api/view/${doc.slug}/verify`, {
    json: { password: freshNativeCode },
    headers: { "x-tlp-client": "native" },
  });
  const nativeUnlock = await r.json();
  check(
    "native client unlocks and receives Bearer sessionToken",
    r.status === 200 && nativeUnlock.clientType === "native" && typeof nativeUnlock.sessionToken === "string",
    JSON.stringify(nativeUnlock),
  );
  // Stream page 1 using Authorization: Bearer without any cookies
  const bearerOnly = new Jar("TimeLockedNativeViewer/2.0 (Windows NT 10.0)");
  r = await req(bearerOnly, "GET", `/api/view/${doc.slug}/page/1`, {
    headers: { authorization: `Bearer ${nativeUnlock.sessionToken}` },
  });
  check("native client streams watermarked page via Authorization: Bearer", r.status === 200 && r.headers.get("content-type") === "image/webp");
  await req(admin, "PATCH", `/api/admin/documents/${doc.id}`, { json: { allowWebViewer: true } });

  r = await req(admin, "DELETE", `/api/admin/documents/${doc.id}`);
  check("delete document", r.status === 200);
  check("deleted doc viewer 404", (await req(null, "GET", `/view/${doc.slug}`)).status === 404);
  await req(admin, "DELETE", `/api/admin/documents/${doc2.id}`);

  await req(admin, "POST", "/api/admin/logout");
  check("logout clears admin access", (await req(admin, "GET", "/api/admin/documents")).status === 401);

  if (process.env.E2E_KEEP_DOC) {
    const keep = new Jar();
    await req(keep, "POST", "/api/admin/login", { json: { email, password } });
    const fd3 = new FormData();
    fd3.append("file", new Blob([makePdf(4)], { type: "application/pdf" }), "demo.pdf");
    fd3.append("title", "Demo Confidential Report");
    const d = (await (await req(keep, "POST", "/api/admin/documents", { body: fd3 })).json()).document;
    console.log(`\nKept demo document: ${BASE}/view/${d.slug}`);
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => server?.kill());
