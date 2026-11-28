# Product Requirements Document (PRD): Time-Locked PDF Sharing Platform

## 1. Overview & Objectives

### 1.1 Problem Statement
Sharing sensitive or time-restricted PDF documents online often relies on static passwords that remain valid indefinitely once shared. If a static password leaks, unauthorized users retain access until the owner manually rotates it.

### 1.2 Solution
A web application that hosts and displays PDF files behind a **time-based rotating password** (defaulting to a **60-second** reset interval). An **Admin Panel** allows authorized administrators to upload PDFs, configure the password rotation duration, view the live active password with a countdown timer, and manage shared documents.

### 1.3 Success Criteria
- **Secure Access:** PDFs cannot be accessed directly via static URLs; all file streams require a valid, server-verified session.
- **Reliable Rotation:** Passwords automatically rotate on the configured interval (default 60s) with synchronized countdowns between server and admin UI.
- **Seamless Viewing:** Authorized viewers can read PDFs smoothly in-browser across desktop and mobile devices without requiring external plugins.

---

## 2. User Roles

| Role | Description | Key Capabilities |
| :--- | :--- | :--- |
| **Admin** | Document owner or organization administrator. | Sign in to Admin Panel, upload/delete PDFs, configure password duration, view live active password & countdown, toggle document availability. |
| **Viewer** | Recipient of a shared PDF link. | Visit shared URL, enter the current time-valid password, and read the PDF in the embedded viewer. |

---

## 3. Functional Requirements

### 3.1 Time-Based Rotating Password System
- **Default Duration:** `60 seconds` (1 minute), reset automatically on each time window boundary.
- **Per-Document Duration:** Admins can configure a distinct password rotation duration for each uploaded PDF (e.g., `30s`, `60s`, `2m`, `5m`, or custom seconds/minutes), defaulting to `60s`.
- **Grace Period (Time Allowance):** When verifying a password, the server accepts the current window's code **and** the immediately preceding window's code within a short grace period (e.g., `10 seconds` into the new window) to account for typing and communication delays.
- **Password Generation:**
  - Deterministic time-step derivation using `HMAC-SHA256(doc_secret, floor(unix_timestamp / duration_seconds))` formatted into a human-friendly code (e.g., 6-digit numeric PIN or 6–8 character alphanumeric code).
  - Eliminates race conditions between background cron jobs and verification checks.
- **Live Admin Display:** The Admin Panel displays each document's current active password, a real-time countdown bar/timer showing seconds until the next reset, and a one-click copy button.
- **Brute-Force Protection:** Rate-limit password verification attempts per IP/session (e.g., max 5 failed attempts per minute) to prevent guessing short-lived codes.

### 3.2 Public PDF Viewer (View-Only)
- **Password Gate:**
  - Clean, focused prompt requesting the current access code for the requested document.
  - Clear inline error messaging on invalid or expired passwords.
- **Resumable Active Sessions:**
  - Upon successful verification, the server issues a signed, HTTP-only viewer session cookie with an explicit expiration timestamp.
  - If the user refreshes or disconnects while their session is still active, they can seamlessly resume reading without re-entering the code.
  - Once the session duration expires, access is revoked and the user must contact the administrator for a newly rotated password.
- **Server-Side Page Rendering & Dynamic Watermarking (View-Only):**
  - **Zero Raw PDF Exposure:** The original `.pdf` file is **never** sent to the client browser. Instead, the server renders each requested page into a WebP/PNG image using free, open-source tooling (`pdfjs-dist` + `@napi-rs/canvas` / `sharp`, or `mupdf`) and streams only the rendered page image to an authenticated viewer.
  - **Dynamic Forensic Watermarking:** Every rendered page image is dynamically stamped on the server with a semi-transparent diagonal watermark containing the viewer's session ID, IP address, and access timestamp to deter and trace screenshots/photos.
  - **Standard Reading Controls:** Page navigation (prev/next/jump), zoom in/out, fit-to-width, and full-screen mode.
  - **Strict View-Only Enforcement:** No download or print buttons in the viewer UI; `Cache-Control: no-store, no-cache, must-revalidate, private` and `Content-Disposition: inline` headers on page image responses; `@media print` CSS rules hiding document content; and disabled context-menu/save shortcuts (`Ctrl+S`, `Ctrl+P`) as a client-side deterrent.

### 3.3 Admin Panel
- **Authentication:** Protected admin login route using hashed credentials and HTTP-only session cookies.
- **PDF Upload & Management:**
  - Drag-and-drop or file-picker upload supporting `.pdf` files (with MIME type, magic-byte `%PDF-` header, and max file size validation).
  - Document metadata: Title, optional description, **per-document password duration**, **session duration**, active/paused status toggle, and unique shareable link (`/view/[slug]`).
  - Ability to delete documents (removing both database record and stored file).
- **Live Password & Monitoring:**
  - View and copy the active rotating password for any document with a synchronized countdown timer.
- **Access & Audit Logs (Phase 2):**
  - Record timestamped unlock attempts (success/failure) per document.

---

## 4. System Architecture & Flow

### 4.1 High-Level Flow

```mermaid
sequenceDiagram
    participant Admin
    participant Server
    participant Viewer

    Admin->>Server: Login & Upload PDF + Set Duration (e.g., 60s)
    Server-->>Admin: Save PDF & Secret, Return Share URL (/view/doc-id)
    Admin->>Server: Poll / Subscribe to Current Password
    Server-->>Admin: Active Password + Remaining Seconds

    Admin-->>Viewer: Shares URL + Current Password (out-of-band)
    Viewer->>Server: GET /view/doc-id
    Server-->>Viewer: Render Password Gate
    Viewer->>Server: POST /api/view/doc-id/verify { password }
    alt Password Matches Current Window (or Grace Period)
        Server-->>Viewer: Set Short-Lived HTTP-Only Viewer Cookie
        Viewer->>Server: GET /api/view/doc-id/page/[n] (with Cookie)
        Server->>Server: Render Page [n] + Stamp Dynamic Watermark
        Server-->>Viewer: Stream Watermarked Page Image (no-store)
    else Invalid or Expired
        Server-->>Viewer: 401 Unauthorized (Rate-limited)
    end
```

### 4.2 Proposed Tech Stack (100% Free & Open-Source)
- **Framework:** Next.js (App Router, TypeScript — MIT) — unified frontend and backend API routes.
- **Styling & UI:** Tailwind CSS (MIT) for a clean, modern admin dashboard and distraction-free viewer.
- **Server-Side PDF Rendering & Watermarking:** `pdfjs-dist` (Apache-2.0) + `@napi-rs/canvas` (MIT) and/or `sharp` (Apache-2.0) to rasterize PDF pages to WebP/PNG and composite dynamic forensic watermarks on the server.
- **Database:** SQLite with Prisma or Drizzle ORM (Apache-2.0) for zero-config local persistence of document metadata, secrets, active viewer sessions, and settings.
- **File Storage:** Local filesystem (`./storage/uploads/`, outside web root) behind an abstract storage service interface (allowing future migration to self-hosted MinIO / S3 / R2).
- **Security Primitives:** Node `crypto` (`HMAC-SHA256`, `timingSafeEqual`, AES-256-GCM), `bcryptjs` (MIT) for admin passwords, `HttpOnly` + `SameSite=Strict` signed session cookies.

---

## 5. Non-Functional & Security Requirements

- **Zero Raw PDF Exposure:**
  - Uploaded PDFs must be stored outside the `public/` directory with random UUID filenames so they are never directly reachable via static URLs.
  - Raw `.pdf` bytes are never transmitted to the viewer; only server-rendered, watermarked page images are served with `Cache-Control: no-store, private`.
- **Authentication & Session Hardening:**
  - Constant-time comparison (`crypto.timingSafeEqual`) for password verification.
  - Per-IP + per-document rate limiting on `/verify` (e.g., max 5 failed attempts/minute) and 8-character alphanumeric codes (excluding ambiguous characters) to prevent brute-forcing.
  - Server-tracked viewer sessions in SQLite so admins can revoke active sessions immediately.
- **Upload Validation:**
  - Validate MIME type, `%PDF-` magic-byte header, and max file size (e.g., 50 MB); sanitize all metadata.
- **Performance & Usability:**
  - Admin countdown timer synchronized using server timestamp offset to avoid client clock skew.
  - Responsive layout supporting desktop, tablet, and mobile viewports.

---

## 6. Phased Delivery Plan

### Phase 1: MVP (Core Platform)
1. Project scaffolding in `D:\Dev\time-locked-pdf` using 100% free/open-source packages (Next.js, TypeScript, Tailwind CSS, SQLite/Prisma).
2. Admin authentication and protected `/admin` dashboard.
3. PDF upload (with `%PDF-` validation & UUID storage), listing, per-document password & session duration configuration, active/inactive toggle, and deletion.
4. Time-based rotating password engine (default 60s, per-document configurable, with grace period, rate limiting) and live Admin countdown UI.
5. Public `/view/[slug]` password gate, resumable server-tracked HTTP-only viewer session, and server-side page rendering with dynamic forensic watermarking (`no-store` image streaming) in a strict view-only UI.

### Phase 2: Enhancements (Post-MVP)
1. Password format customization (numeric vs. alphanumeric) per document.
2. Viewer access & audit logs UI (successful unlocks, failed attempts, active session revocation).
3. At-rest AES-256-GCM encryption for stored PDF files.
4. Cloud / self-hosted object storage adapter (MinIO / S3 / R2) for production deployments.

---

## 7. Finalized Product Decisions

1. **Resumable Active Sessions:** Unlocked viewers receive a time-limited, server-tracked session cookie. If disconnected or refreshed while the session is still active, they can resume reading; once the session expires, they must request a new password from the administrator.
2. **Per-Document Duration:** Password rotation duration (and session duration) can be configured independently for each uploaded PDF, defaulting to 60 seconds.
3. **Grace Period Enabled:** Password verification accepts the previous time window's code for a short grace period (e.g., 10 seconds) to account for typing and communication delays.
4. **Strict View-Only via Server-Side Rendering & Dynamic Watermarking:** Raw PDFs are never sent to the browser; pages are rendered server-side to watermarked images (using free, open-source libraries), with download/print disabled and `no-store` cache headers.
