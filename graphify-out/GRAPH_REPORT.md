# Graph Report - time-locked-pdf  (2026-11-28)

## Corpus Check
- 49 files · ~20,265 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 397 nodes · 724 edges · 19 communities (13 shown, 2 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 19 edges (avg confidence: 0.89)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Viewer Session API
- Product Requirements (PRD)
- Build Config & Dependencies
- Admin Documents API
- Secure PDF Viewer
- Auth & Rate Limiting
- TypeScript Config
- PDF Rendering & Watermark
- Admin Dashboard UI
- Rotating Password Engine
- E2E Test Scripts
- Dev Dependencies
- File Storage Adapter
- Admin Login Page
- Graphify Usage Rules

## God Nodes (most connected - your core abstractions)
1. `compilerOptions` - 16 edges
2. `getViewerSession()` - 15 edges
3. `scripts` - 12 edges
4. `prisma` - 12 edges
5. `getClientIp()` - 12 edges
6. `createViewerSession()` - 12 edges
7. `Reader()` - 11 edges
8. `requireAdminApi()` - 10 edges
9. `SlidingWindowLimiter` - 10 edges
10. `POST()` - 9 edges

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

## Communities (19 total, 2 thin omitted)

### Community 0 - "Viewer Session API"
Cohesion: 0.09
Nodes (44): dynamic, GET(), runtime, Ctx, DELETE(), dynamic, GET(), NO_STORE (+36 more)

### Community 1 - "Product Requirements (PRD)"
Cohesion: 0.05
Nodes (50): Admin Panel, Admin Role, At-Rest AES-256-GCM Encryption (Phase 2), Access & Audit Logs (Phase 2), Brute-Force Rate Limiting, Constant-Time Comparison (timingSafeEqual), Dynamic Forensic Watermarking, Finalized Product Decisions (+42 more)

### Community 2 - "Build Config & Dependencies"
Cohesion: 0.05
Nodes (38): nextConfig, securityHeaders, dependencies, bcryptjs, @napi-rs/canvas, next, pdfjs-dist, @prisma/client (+30 more)

### Community 3 - "Admin Documents API"
Cohesion: 0.10
Nodes (34): AdminPage(), dynamic, Ctx, DELETE(), dynamic, PATCH(), runtime, dynamic (+26 more)

### Community 4 - "Secure PDF Viewer"
Cohesion: 0.08
Nodes (25): dynamic, generateMetadata(), getDoc(), Props, ViewPage(), decodeBlobToOffscreenCanvas(), fmtClock(), fmtUtcSecond() (+17 more)

### Community 5 - "Auth & Rate Limiting"
Cohesion: 0.12
Nodes (10): vitest, g, getVerifyGuard(), LimitStatus, SlidingWindowLimiter, VERIFY_MAX_FAILURES_PER_DOC, VERIFY_MAX_FAILURES_PER_IP, VERIFY_MAX_FAILURES_PER_IP_DOC (+2 more)

### Community 6 - "TypeScript Config"
Cohesion: 0.11
Nodes (18): compilerOptions, allowJs, esModuleInterop, incremental, isolatedModules, jsx, lib, module (+10 more)

### Community 7 - "PDF Rendering & Watermark"
Cohesion: 0.22
Nodes (14): @napi-rs/canvas, dynamic, GET(), NO_STORE, runtime, applyWatermark(), encodeWebp(), getPdfPageCount() (+6 more)

### Community 8 - "Admin Dashboard UI"
Cohesion: 0.15
Nodes (12): AdminDashboard(), CodeInfo, copyText(), DocumentCard(), remove(), DurationPicker(), fmtBytes(), fmtDuration() (+4 more)

### Community 9 - "Rotating Password Engine"
Cohesion: 0.20
Nodes (17): dynamic, GET(), runtime, assertDuration(), CODE_ALPHABET, CODE_LENGTH, constantTimeEquals(), CurrentCode (+9 more)

### Community 10 - "E2E Test Scripts"
Cohesion: 0.21
Nodes (9): check(), failures, Jar, main(), OUT, PORT, req(), waitForServer() (+1 more)

### Community 11 - "Dev Dependencies"
Cohesion: 0.17
Nodes (12): scripts, build, db:push, db:seed, dev, e2e, postinstall, setup (+4 more)

### Community 13 - "Admin Login Page"
Cohesion: 0.13
Nodes (19): react, LoginForm(), AdminLoginPage(), dynamic, dynamic, POST(), runtime, POST() (+11 more)

## Knowledge Gaps
- **135 isolated node(s):** `securityHeaders`, `nextConfig`, `name`, `version`, `private` (+130 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 169 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `vitest` connect `Auth & Rate Limiting` to `Viewer Session API`, `Build Config & Dependencies`, `Admin Documents API`, `Secure PDF Viewer`, `PDF Rendering & Watermark`, `Rotating Password Engine`?**
  _High betweenness centrality (0.109) - this node is a cross-community bridge._
- **Why does `prisma` connect `Viewer Session API` to `Admin Documents API`, `Secure PDF Viewer`, `PDF Rendering & Watermark`, `Rotating Password Engine`, `Admin Login Page`?**
  _High betweenness centrality (0.050) - this node is a cross-community bridge._
- **Why does `@prisma/client` connect `Build Config & Dependencies` to `Viewer Session API`, `Admin Documents API`?**
  _High betweenness centrality (0.047) - this node is a cross-community bridge._
- **What connects `securityHeaders`, `nextConfig`, `name` to the rest of the system?**
  _135 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Viewer Session API` be split into smaller, more focused modules?**
  _Cohesion score 0.09361393323657474 - nodes in this community are weakly interconnected._
- **Should `Product Requirements (PRD)` be split into smaller, more focused modules?**
  _Cohesion score 0.054693877551020405 - nodes in this community are weakly interconnected._
- **Should `Build Config & Dependencies` be split into smaller, more focused modules?**
  _Cohesion score 0.046511627906976744 - nodes in this community are weakly interconnected._