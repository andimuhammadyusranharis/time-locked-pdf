# Time-Locked PDF Sharing Platform (Phase 1 MVP + Anti-Capture Layer)

Share PDFs behind a **time-based rotating access code** (default: new code every 60 s).
Viewers never receive the raw PDF — pages are rendered on the server to WebP images, stamped with a
**dense repeating diagonal forensic watermark grid** (`Session ID`, `Viewer IP`, `Document Slug`, and
`UTC Timestamp`), and painted onto an HTML `<canvas>` behind a focus/shortcut/idle privacy shield.

100% free / open-source stack: Next.js (App Router, TypeScript) · Tailwind CSS · PostgreSQL (Neon / Supabase) + Prisma ·
`pdfjs-dist` + `@napi-rs/canvas` · Node `crypto` (`HMAC-SHA256`, `AES-256-GCM`) · `bcryptjs`.

---

## Quick start (Local or Vercel)

Requirements: Node.js 20+ (tested on Node 24) and a PostgreSQL URL (e.g. a free [Neon](https://neon.tech) or [Supabase](https://supabase.com) database).

```bash
npm install
cp .env.example .env            # Windows: copy .env.example .env
# edit .env: set DATABASE_URL (postgresql://...), SESSION_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
npm run setup                   # pushes Prisma schema and seeds the admin
npm run dev                     # http://localhost:3000/admin
```

### Deploy to Vercel (\$0 Free Tier)

1. Import this repository in **Vercel** (`https://vercel.com/new`).
2. Open **Storage → Create Database → Neon Serverless Postgres (Free)** and click **Connect** (injects `DATABASE_URL`).
3. In **Settings → Environment Variables**, add:
   - `SESSION_SECRET` (64-char random hex)
   - `ADMIN_EMAIL` & `ADMIN_PASSWORD` (auto-seeded on first login)
   - `TRUST_PROXY="true"` and `SECURE_COOKIES="true"`
   - *(Optional)* `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` to store AES-256-GCM encrypted PDFs in a private Cloudflare R2 / S3 bucket instead of PostgreSQL `StoredFile`.
4. Deploy — `npm run build` automatically runs `prisma generate && prisma db push && next build` and bundles `pdfjs-dist` fonts/CMaps via `outputFileTracingIncludes`.

Generate a session secret:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Admin account

The admin is seeded from `ADMIN_EMAIL` / `ADMIN_PASSWORD`:

- `npm run db:seed` creates the admin, or **resets its password** to the current `.env` value.
- If no admin exists yet, the first login attempt also auto-seeds it from `.env`.

Defaults in `.env.example` are `admin@example.com` / `change-me-please` — **change them**.

### Production

```bash
npm run build
npm start                       # serves on :3000
```

Set `NODE_ENV=production`, a strong `SESSION_SECRET` (the server refuses placeholder secrets in
production), and serve over HTTPS (cookies are `Secure` in production unless `SECURE_COOKIES=false`).
Set `TRUST_PROXY=true` only behind a reverse proxy that sets `X-Forwarded-For`.

---

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `DATABASE_URL` | `file:./dev.db` | SQLite file (relative to `prisma/`) |
| `SESSION_SECRET` | — | HMAC key for signed admin/viewer cookies (32+ random chars) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | — | Seeded admin credentials (stored bcrypt-hashed) |
| `ADMIN_SESSION_TTL_SEC` | `28800` | Admin session lifetime |
| `MAX_UPLOAD_MB` | `50` | Max PDF size |
| `STORAGE_DIR` | `./storage/uploads` | PDF storage directory (outside `public/`) |
| `TRUST_PROXY` | `false` | Use first `X-Forwarded-For` hop as client IP |
| `SECURE_COOKIES` | `auto` | `auto` = Secure over HTTPS; `true` / `false` to force |
| `NATIVE_CLIENT_API_ENABLED` | `false` | Phase 2 hook: accept `X-TLP-Client: native` + `Authorization: Bearer` viewer sessions |

---

## Architecture & Security Controls

### 1. Rotating password engine (`src/lib/totp.ts`)

```
counter = floor(unixTime / passwordDurationSec)
code    = base32(HMAC-SHA256(docSecret, counter as uint64 BE)[0..5])   // 8 chars
```

- Alphabet `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (32 symbols, no `0/O`, `1/I/l`) → 40-bit codes, zero modulo bias.
- Per-document `passwordDurationSec` (default 60s) and `gracePeriodSec` (default 10s): during the first
  *grace* seconds of a new window the previous code is still accepted. Grace is clamped to `< duration`.
- Constant-time verification (`crypto.timingSafeEqual`) comparing both candidates without short-circuiting.
- Sliding-window brute-force limiter (`src/lib/rateLimit.ts`): 5 failed attempts/min per IP+document,
  20/min per IP, 50/min per document (`429` + `Retry-After`).

### 2. Device-Bound Resumable Viewer Sessions (`src/lib/viewerSession*.ts`)

- Unlocking creates a `ViewerSession` row (storing only `SHA-256(token)`) and sets an `HttpOnly; SameSite=Strict`
  signed cookie scoped to that document.
- **Single-Active-Viewer Guard:** Every session check and page stream verifies the unlocking client's
  `IP address` and `User-Agent`; replaying a cookie on another device or network returns `401 device_mismatch`.
- **Immediate Session Revocation:** Admins see every active viewer session (`SID`, `IP`, `User-Agent`, expiry)
  in `/admin` and can revoke any individual session or all sessions immediately.

### 3. Server-Side Page Rendering & Multi-Point Tiled Forensic Watermarking (`src/lib/pdf.ts`)

- Raw `.pdf` bytes never leave `./storage/uploads/`.
- `GET /api/view/[slug]/page/[n]` rasterizes page *n* via `pdfjs-dist` + `@napi-rs/canvas`, composites a
  **dense staggered diagonal grid** across the entire page (`SID`, `Viewer IP`, `Document Slug`, `UTC Timestamp`
  to the second), stamps a top-right render-time frame badge and bottom trace band, and streams WebP with
  `Cache-Control: no-store, no-cache, must-revalidate, private` and `Content-Disposition: inline`.

### 4. Screenshot & Screen-Recording Mitigation Layer (`src/app/view/[slug]/ViewerClient.tsx`)

- **Canvas-Only Rendering:** Authenticated `fetch` blob → decoded into an off-DOM buffer → `URL.revokeObjectURL`
  called immediately → drawn onto `<canvas>` (`ctx.drawImage`). Zero `<img>` tags or static image URLs in the DOM.
- **Live Temporal Forensic Badge:** Ticking 1-second UTC timestamp + `SID` + `IP` + `slug` overlay on the viewer
  stage so screen recordings remain traceable to an exact second.
- **Focus, Lifecycle & System-Gesture Privacy Curtain:** `window` `blur` / `pagehide` / `touchcancel` and
  `document` `visibilitychange` / `freeze` **synchronously** wipe `<canvas>` pixels (`clearRect` +
  `style.visibility = "hidden"`) and reveal the pre-mounted `[data-testid="privacy-curtain"]` (`style.display = "flex"`)
  inside the native event handler with **zero React-render delay**; touch devices hold the curtain behind a
  **"Tap to resume reading"** confirmation so mid-transition App/Tab Switcher animations cannot snapshot pages.
- **Per-Document Mobile Web Restriction (`Document.allowMobileWeb`):** Because iOS Safari and Android Chrome do not
  expose OS display locks (`FLAG_SECURE` / `sceneWillResignActive`), admins can toggle **Block mobile web** per
  document in `/admin` to reject mobile browser User-Agents across `/verify`, `/session`, and `/page/[n]` while
  still allowing desktop browsers and Phase 2 native secure apps.
- **Inactivity Auto-Lock:** Configurable idle timer (`1m` / `2m` / `5m`, default `2m`) pauses viewing and
  requires server session re-verification to resume.
- **Shortcut, Selection & Print Deterrents:** Blocks `contextmenu`, `dragstart`, `selectstart`, `copy`/`cut`, and
  `user-select: none`. Intercepts `PrintScreen`, `Ctrl/Cmd+P`, `Ctrl/Cmd+S`, `Ctrl/Cmd+Shift+S`, `Meta+Shift+S`,
  and `F12` with a 3-second privacy curtain cooldown + clipboard clear attempt on `PrintScreen`. `@media print`
  hides the entire document.

### 5. Security Boundary & Phase 2 Native Secure-Viewer Readiness

- **Browser Security Boundary:** A pure web browser cannot block OS-level screenshot tools (`PrintScreen`,
  Snipping Tool), third-party screen recorders (OBS, ShareX), VM host capture, or external cameras. Phase 1
  enforces maximum browser deterrence plus inescapable multi-point + temporal forensic attribution.
- **Native-Ready API Contract (`/api/view/[slug]/*`):**
  - `GET /api/view/[slug]/meta` exposes `apiVersion`, `allowWebViewer`, and auth capabilities.
  - `Document.allowWebViewer` (default `true`, toggleable per document in `/admin`) lets admins restrict
    ultra-sensitive documents so web browsers receive `403 native_client_required` (`web_viewer_disabled`).
  - When `NATIVE_CLIENT_API_ENABLED=true`, a Phase 2 native desktop/mobile wrapper (using OS capture locks
    such as Windows `WDA_EXCLUDEFROMCAPTURE`, macOS `NSWindow.sharingType = .none`, and Android `FLAG_SECURE`)
    can unlock via `POST /api/view/[slug]/verify` with `X-TLP-Client: native` to receive a signed `Bearer`
    `sessionToken` and consume `/api/view/[slug]/session` and `/api/view/[slug]/page/[n]` without server rewrites.

---

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run build` / `npm start` | Production build / server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest unit tests (password engine, grace period, rate limiting, session binding/expiry, validation, tiled watermark rendering) |
| `npm run e2e` | Starts `next start` on :3100 and runs the full admin → viewer → anti-hijack → individual revocation flow |
| `npm run setup` | `prisma db push` + seed admin |
