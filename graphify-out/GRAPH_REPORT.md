# Graph Report - time-locked-pdf  (2026-11-28)

## Corpus Check
- 52 files · ~25,277 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 456 nodes · 878 edges · 24 communities (18 shown, 2 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 22 edges (avg confidence: 0.88)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `f435fac7`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- viewerSession.ts
- Product Requirements (PRD)
- package.json
- documents/route.ts
- ViewerClient.tsx
- Auth & Rate Limiting
- TypeScript Config
- [n]/route.ts
- AdminDashboard.tsx
- totp.ts
- scripts
- next.config.ts
- storage.ts
- adminAuth.ts
- Graphify Usage Rules
- devDependencies
- db-push-if-configured.mjs
- dependencies
- @prisma/client
- e2e.mjs

## God Nodes (most connected - your core abstractions)
1. `getStorage()` - 16 edges
2. `compilerOptions` - 16 edges
3. `getViewerSession()` - 15 edges
4. `Reader()` - 13 edges
5. `prisma` - 13 edges
6. `scripts` - 12 edges
7. `getClientIp()` - 12 edges
8. `createViewerSession()` - 12 edges
9. `POST()` - 11 edges
10. `isMobileBrowserUserAgent()` - 11 edges

## Surprising Connections (you probably didn't know these)
- `Rotating Password Engine (src/lib/totp.ts)` --implements--> `Constant-Time Comparison (timingSafeEqual)`  [INFERRED]
  README.md → PRD-time-locked-pdf.md
- `Rotating Password Engine (src/lib/totp.ts)` --implements--> `HMAC-SHA256 Time-Step Derivation`  [INFERRED]
  README.md → PRD-time-locked-pdf.md
- `Immediate Session Revocation` --conceptually_related_to--> `Access & Audit Logs (Phase 2)`  [INFERRED]
  README.md → PRD-time-locked-pdf.md
- `Environment Variables (SESSION_SECRET, STORAGE_DIR, TRUST_PROXY, ...)` --shares_data_with--> `Security Primitives (crypto, bcryptjs, signed cookies)`  [INFERRED]
  README.md → PRD-time-locked-pdf.md
- `GET /api/view/[slug]/page/[n]` --implements--> `Server-Side Page Rendering`  [INFERRED]
  README.md → PRD-time-locked-pdf.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Anti-Capture / Leak Traceability Controls** — readme_tiled_forensic_watermarking, readme_canvas_only_rendering, readme_live_temporal_forensic_badge, readme_privacy_curtain, readme_shortcut_print_deterrents [INFERRED 0.85]
- **Rotating Password Security Mechanisms** — prd_time_locked_pdf_hmac_time_step_derivation, prd_time_locked_pdf_grace_period, prd_time_locked_pdf_brute_force_protection, prd_time_locked_pdf_constant_time_comparison [INFERRED 0.85]
- **Viewer Unlock & Page Streaming Flow** — prd_time_locked_pdf_password_gate, readme_rotating_password_engine, readme_sliding_window_rate_limiter, readme_device_bound_viewer_sessions, readme_page_stream_endpoint [INFERRED 0.85]

## Communities (24 total, 2 thin omitted)

### Community 0 - "viewerSession.ts"
Cohesion: 0.11
Nodes (42): Ctx, DELETE(), dynamic, GET(), NO_STORE, runtime, dynamic, NO_STORE (+34 more)

### Community 1 - "Product Requirements (PRD)"
Cohesion: 0.05
Nodes (50): Admin Panel, Admin Role, At-Rest AES-256-GCM Encryption (Phase 2), Access & Audit Logs (Phase 2), Brute-Force Rate Limiting, Constant-Time Comparison (timingSafeEqual), Dynamic Forensic Watermarking, Finalized Product Decisions (+42 more)

### Community 2 - "package.json"
Cohesion: 0.14
Nodes (13): name, private, version, pdfjs-dist, prisma, react-dom, tailwindcss, @tailwindcss/postcss (+5 more)

### Community 3 - "documents/route.ts"
Cohesion: 0.07
Nodes (44): AdminPage(), dynamic, dynamic, GET(), runtime, Ctx, DELETE(), dynamic (+36 more)

### Community 4 - "ViewerClient.tsx"
Cohesion: 0.08
Nodes (29): decodeBlobToOffscreenCanvas(), detectClientMobileOrTabletBrowser(), detectTouchCapableDevice(), fmtClock(), fmtUtcSecond(), formatInput(), IDLE_OPTIONS_SEC, PasswordGate() (+21 more)

### Community 5 - "Auth & Rate Limiting"
Cohesion: 0.12
Nodes (10): vitest, g, getVerifyGuard(), LimitStatus, SlidingWindowLimiter, VERIFY_MAX_FAILURES_PER_DOC, VERIFY_MAX_FAILURES_PER_IP, VERIFY_MAX_FAILURES_PER_IP_DOC (+2 more)

### Community 6 - "TypeScript Config"
Cohesion: 0.11
Nodes (18): compilerOptions, allowJs, esModuleInterop, incremental, isolatedModules, jsx, lib, module (+10 more)

### Community 7 - "[n]/route.ts"
Cohesion: 0.20
Nodes (16): @napi-rs/canvas, dynamic, GET(), maxDuration, NO_STORE, runtime, applyWatermark(), encodeWebp() (+8 more)

### Community 8 - "AdminDashboard.tsx"
Cohesion: 0.15
Nodes (12): AdminDashboard(), CodeInfo, copyText(), DocumentCard(), remove(), DurationPicker(), fmtBytes(), fmtDuration() (+4 more)

### Community 9 - "totp.ts"
Cohesion: 0.27
Nodes (14): assertDuration(), CODE_ALPHABET, CODE_LENGTH, constantTimeEquals(), CurrentCode, effectiveGraceSec(), formatCode(), generateCode() (+6 more)

### Community 10 - "scripts"
Cohesion: 0.17
Nodes (12): scripts, build, db:push, db:seed, dev, e2e, postinstall, setup (+4 more)

### Community 11 - "next.config.ts"
Cohesion: 0.25
Nodes (5): nextConfig, pdfjsTracedAssets, securityHeaders, next, metadata

### Community 12 - "storage.ts"
Cohesion: 0.09
Nodes (23): getStorageBackend(), getStorageDir(), getStorageEncryptionKey(), assertUuid(), DatabaseFileStorage, decryptPdfParts(), deriveStorageKey(), encodeRfc3986() (+15 more)

### Community 13 - "adminAuth.ts"
Cohesion: 0.11
Nodes (23): react, LoginForm(), AdminLoginPage(), dynamic, dynamic, POST(), runtime, POST() (+15 more)

### Community 19 - "devDependencies"
Cohesion: 0.20
Nodes (10): devDependencies, prisma, tailwindcss, @tailwindcss/postcss, tsx, @types/node, @types/react, @types/react-dom (+2 more)

### Community 21 - "dependencies"
Cohesion: 0.25
Nodes (8): dependencies, bcryptjs, @napi-rs/canvas, next, pdfjs-dist, @prisma/client, react, react-dom

### Community 22 - "@prisma/client"
Cohesion: 0.40
Nodes (3): prisma, bcryptjs, @prisma/client

### Community 23 - "e2e.mjs"
Cohesion: 0.21
Nodes (9): check(), failures, Jar, main(), OUT, PORT, req(), waitForServer() (+1 more)

## Knowledge Gaps
- **147 isolated node(s):** `securityHeaders`, `pdfjsTracedAssets`, `nextConfig`, `name`, `version` (+142 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 186 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `vitest` connect `Auth & Rate Limiting` to `viewerSession.ts`, `package.json`, `documents/route.ts`, `ViewerClient.tsx`, `[n]/route.ts`, `totp.ts`, `storage.ts`?**
  _High betweenness centrality (0.135) - this node is a cross-community bridge._
- **Why does `prisma` connect `documents/route.ts` to `viewerSession.ts`, `storage.ts`, `adminAuth.ts`, `[n]/route.ts`?**
  _High betweenness centrality (0.041) - this node is a cross-community bridge._
- **Why does `react` connect `adminAuth.ts` to `AdminDashboard.tsx`, `package.json`, `ViewerClient.tsx`?**
  _High betweenness centrality (0.040) - this node is a cross-community bridge._
- **What connects `securityHeaders`, `pdfjsTracedAssets`, `nextConfig` to the rest of the system?**
  _147 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `viewerSession.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.10775510204081633 - nodes in this community are weakly interconnected._
- **Should `Product Requirements (PRD)` be split into smaller, more focused modules?**
  _Cohesion score 0.054693877551020405 - nodes in this community are weakly interconnected._
- **Should `package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.14285714285714285 - nodes in this community are weakly interconnected._