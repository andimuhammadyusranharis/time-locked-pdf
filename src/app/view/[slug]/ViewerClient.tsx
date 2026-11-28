"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  bindFocusVisibilityGuard,
  isCaptureOrRestrictedKey,
  resolveCurtainReason,
  syncCanvasFramebuffer,
} from "@/lib/antiCapture";

type Phase = "checking" | "locked" | "reading" | "unavailable" | "native_required";

interface SessionInfo {
  expiresAt: number; // server ms
  offset: number; // serverNow - clientNow
  pageCount: number;
  sessionId: string;
  viewerIp: string;
  key: number;
}

function formatInput(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 8);
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

function fmtClock(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(sec).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function fmtUtcSecond(ms: number): string {
  return new Date(ms).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

export default function ViewerClient({
  slug,
  title,
  description,
  isActive,
  allowWebViewer = true,
}: {
  slug: string;
  title: string;
  description: string | null;
  isActive: boolean;
  allowWebViewer?: boolean;
}) {
  const [phase, setPhase] = useState<Phase>(
    !isActive ? "unavailable" : !allowWebViewer ? "native_required" : "checking",
  );
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const checkSession = useCallback(async () => {
    try {
      const t0 = Date.now();
      const res = await fetch(`/api/view/${slug}/session`, { cache: "no-store", credentials: "same-origin" });
      const data = await res.json();
      if (data.status === "valid") {
        setSession({
          expiresAt: Date.parse(data.expiresAt),
          offset: data.serverNow - (t0 + Date.now()) / 2,
          pageCount: data.pageCount,
          sessionId: data.sessionId ?? "ACTIVE",
          viewerIp: data.viewerIp ?? "bound",
          key: Date.now(),
        });
        setPhase("reading");
        return true;
      }
      setSession(null);
      if (data.status === "document_inactive" || data.status === "not_found") {
        setPhase("unavailable");
      } else if (data.status === "web_viewer_disabled") {
        setPhase("native_required");
      } else {
        if (data.status === "device_mismatch") {
          setNotice("This session is bound to another device or network. Please enter a fresh access code.");
        } else if (data.status === "expired" || data.status === "revoked") {
          setNotice("Your viewing session has ended. Please ask the document owner for a new access code.");
        }
        setPhase("locked");
      }
      return false;
    } catch {
      setPhase("locked");
      return false;
    }
  }, [slug]);

  useEffect(() => {
    if (isActive && allowWebViewer) checkSession();
  }, [isActive, allowWebViewer, checkSession]);

  if (phase === "native_required") {
    return (
      <Centered>
        <div
          className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm"
          data-testid="native-required"
        >
          <div className="mb-3 text-4xl">🖥️</div>
          <h1 className="text-lg font-semibold">Secure viewer required</h1>
          <p className="mt-2 text-sm text-slate-500">
            The owner has restricted &ldquo;{title}&rdquo; to the secure desktop/mobile viewer app. It cannot be opened
            in a web browser.
          </p>
        </div>
      </Centered>
    );
  }

  if (phase === "checking") {
    return (
      <Centered>
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-indigo-200 border-t-indigo-600" />
      </Centered>
    );
  }

  if (phase === "unavailable") {
    return (
      <Centered>
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="mb-3 text-4xl">⏸️</div>
          <h1 className="text-lg font-semibold">This document is currently unavailable</h1>
          <p className="mt-2 text-sm text-slate-500">The owner has paused access. Please check back later.</p>
        </div>
      </Centered>
    );
  }

  if (phase === "locked" || !session) {
    return (
      <PasswordGate
        slug={slug}
        title={title}
        description={description}
        notice={notice}
        onUnlocked={(info) => {
          setNotice(null);
          setSession(info);
          setPhase("reading");
        }}
      />
    );
  }

  return (
    <Reader
      slug={slug}
      title={title}
      session={session}
      onEnded={(msg) => {
        setSession(null);
        setNotice(msg);
        setPhase((p) => (p === "native_required" || p === "unavailable" ? p : "locked"));
      }}
      recheck={checkSession}
    />
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <main className="flex min-h-screen items-center justify-center px-4">{children}</main>;
}

function PasswordGate({
  slug,
  title,
  description,
  notice,
  onUnlocked,
}: {
  slug: string;
  title: string;
  description: string | null;
  notice: string | null;
  onUnlocked: (s: SessionInfo) => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lockedUntil, setLockedUntil] = useState(0);
  const [, force] = useState(0);

  useEffect(() => {
    if (lockedUntil <= Date.now()) return;
    const t = setInterval(() => force((x) => x + 1), 500);
    return () => clearInterval(t);
  }, [lockedUntil]);

  const lockRemaining = Math.max(0, Math.ceil((lockedUntil - Date.now()) / 1000));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const t0 = Date.now();
      const res = await fetch(`/api/view/${slug}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: code }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        onUnlocked({
          expiresAt: Date.parse(data.expiresAt),
          offset: data.serverNow - (t0 + Date.now()) / 2,
          pageCount: data.pageCount,
          sessionId: data.sessionId ?? "ACTIVE",
          viewerIp: data.viewerIp ?? "bound",
          key: Date.now(),
        });
        return;
      }
      if (res.status === 429 || data.retryAfterSec > 0) {
        setLockedUntil(Date.now() + (data.retryAfterSec ?? 60) * 1000);
      }
      if (res.status === 401) {
        const left = typeof data.remainingAttempts === "number" ? data.remainingAttempts : null;
        setError(
          `That code is invalid or has expired. Codes rotate frequently — ask the sender for the current one.` +
            (left !== null && left > 0 ? ` (${left} attempt${left === 1 ? "" : "s"} left)` : ""),
        );
      } else setError(data.error ?? "Something went wrong. Please try again.");
      setCode("");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Centered>
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-2xl text-white">
            🔒
          </div>
          <h1 className="text-xl font-semibold break-words">{title}</h1>
          {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
          <p className="mt-3 text-sm text-slate-600">Enter the current access code to view this document.</p>
        </div>
        {notice && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{notice}</p>}
        <form onSubmit={submit} className="space-y-4">
          <input
            value={code}
            onChange={(e) => setCode(formatInput(e.target.value))}
            placeholder="XXXX-XXXX"
            autoFocus
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            inputMode="text"
            aria-label="Access code"
            className="w-full rounded-xl border border-slate-300 px-4 py-3 text-center font-mono text-2xl tracking-[0.25em] uppercase outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200"
          />
          {error && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy || code.replace("-", "").length !== 8 || lockRemaining > 0}
            className="w-full rounded-xl bg-indigo-600 px-4 py-3 font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {lockRemaining > 0 ? `Too many attempts — wait ${lockRemaining}s` : busy ? "Verifying…" : "Unlock document"}
          </button>
        </form>
        <p className="mt-6 text-center text-xs text-slate-400">
          View-only · Forensic watermark · Anti-capture shield · Downloads disabled
        </p>
      </div>
    </Centered>
  );
}

const ZOOM_STEPS = [50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300];
const IDLE_OPTIONS_SEC = [
  { label: "1m idle", value: 60 },
  { label: "2m idle", value: 120 },
  { label: "5m idle", value: 300 },
];
const CAPTURE_COOLDOWN_MS = 3_000;

/**
 * Decode an authenticated page blob into an off-DOM canvas buffer via URL.createObjectURL
 * and immediately revoke the temporary object URL before returning.
 */
async function decodeBlobToOffscreenCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "sync";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Failed to decode rendered page"));
      img.src = objectUrl;
    });
    const offscreen = document.createElement("canvas");
    offscreen.width = img.naturalWidth || 1;
    offscreen.height = img.naturalHeight || 1;
    const ctx = offscreen.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    ctx.drawImage(img, 0, 0);
    // Detach source immediately so nothing holds onto the revoked object URL
    img.src = "";
    return offscreen;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function Reader({
  slug,
  title,
  session,
  onEnded,
  recheck,
}: {
  slug: string;
  title: string;
  session: SessionInfo;
  onEnded: (msg: string) => void;
  recheck: () => Promise<boolean>;
}) {
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [zoom, setZoom] = useState(100);
  const [loading, setLoading] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(true);
  const [now, setNow] = useState(() => Date.now());

  // Anti-screenshot & anti-idle state
  const [windowInactive, setWindowInactive] = useState(() =>
    typeof document !== "undefined" ? document.hidden : false,
  );
  const [captureCooldownUntil, setCaptureCooldownUntil] = useState(0);
  const [idleTimeoutSec, setIdleTimeoutSec] = useState(120);
  const [idleLocked, setIdleLocked] = useState(false);
  const [resumingIdle, setResumingIdle] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Decoded page pixels live ONLY in this JS closure ref, never in an <img> DOM node.
  const frameBufferRef = useRef<HTMLCanvasElement | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  const total = session.pageCount;
  const serverNowMs = now + session.offset;
  const remaining = session.expiresAt - serverNowMs;
  const captureCooldownLeftSec = Math.max(0, Math.ceil((captureCooldownUntil - now) / 1000));

  const curtainReason = resolveCurtainReason({
    now,
    captureCooldownUntil,
    windowInactive,
    idleLocked,
  });

  /** Paint from closure frameBuffer when unobstructed; wipe canvas framebuffer when curtain is active. */
  const syncCanvasVisibility = useCallback((obscured: boolean) => {
    syncCanvasFramebuffer(canvasRef.current, frameBufferRef.current, obscured);
  }, []);

  useEffect(() => {
    syncCanvasVisibility(curtainReason !== null);
  }, [curtainReason, syncCanvasVisibility]);

  const engageCaptureCurtain = useCallback(
    (clearClipboard: boolean) => {
      const until = Date.now() + CAPTURE_COOLDOWN_MS;
      setCaptureCooldownUntil(until);
      setNow(Date.now());
      syncCanvasVisibility(true);
      if (clearClipboard && typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText("").catch(() => {
          /* Clipboard write permission may not be granted; ignore silently */
        });
      }
    },
    [syncCanvasVisibility],
  );

  // Fetch page as authenticated Blob -> draw onto <canvas> -> immediately URL.revokeObjectURL
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);

    (async () => {
      try {
        const res = await fetch(
          `/api/view/${encodeURIComponent(slug)}/page/${page}?k=${session.key}`,
          { cache: "no-store", credentials: "same-origin", signal: controller.signal },
        );
        if (!res.ok) {
          let errStatus = "";
          try {
            const errJson = await res.json();
            errStatus = errJson?.status ?? "";
          } catch {}
          if (cancelled) return;
          setLoading(false);
          if (errStatus === "device_mismatch") {
            onEnded("This session is bound to another device or network. Please enter a fresh access code.");
            return;
          }
          const ok = await recheck();
          if (!ok) {
            onEnded("Your viewing session is no longer valid. Please ask the document owner for a new access code.");
          }
          return;
        }
        const blob = await res.blob();
        const decoded = await decodeBlobToOffscreenCanvas(blob);
        if (cancelled) {
          decoded.width = 0;
          decoded.height = 0;
          return;
        }
        frameBufferRef.current = decoded;
        const canvas = canvasRef.current;
        if (canvas) {
          canvas.width = decoded.width;
          canvas.height = decoded.height;
        }
        setLoading(false);
        syncCanvasVisibility(
          captureCooldownUntil > Date.now() ||
            (typeof document !== "undefined" && document.hidden) ||
            windowInactive ||
            idleLocked,
        );
      } catch (err) {
        if (cancelled || (err as Error)?.name === "AbortError") return;
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, page, session.key]);

  // Wipe offscreen buffer on unmount + detect Fullscreen API support (e.g. iOS iPhone Safari lacks it)
  useEffect(() => {
    setCanFullscreen(Boolean(document.fullscreenEnabled));
    return () => {
      if (frameBufferRef.current) {
        frameBufferRef.current.width = 0;
        frameBufferRef.current.height = 0;
        frameBufferRef.current = null;
      }
    };
  }, []);

  const go = useCallback(
    (n: number) => {
      const next = Math.min(total, Math.max(1, n));
      setPage(next);
      setPageInput(String(next));
      scrollRef.current?.scrollTo({ top: 0 });
    },
    [total],
  );

  // Clock tick (updates live forensic timestamp, session timer, cooldown countdown, and idle check)
  useEffect(() => {
    const t = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (!idleLocked && current - lastActivityRef.current >= idleTimeoutSec * 1000) {
        setIdleLocked(true);
      }
    }, 250);
    return () => clearInterval(t);
  }, [idleLocked, idleTimeoutSec]);

  // Reset inactivity timer on user interaction
  useEffect(() => {
    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    const events = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const ev of events) window.addEventListener(ev, bump, { passive: true });
    const scroller = scrollRef.current;
    scroller?.addEventListener("scroll", bump, { passive: true });
    return () => {
      for (const ev of events) window.removeEventListener(ev, bump);
      scroller?.removeEventListener("scroll", bump);
    };
  }, []);

  // Focus & Visibility Privacy Curtain (anti-Snipping Tool / Alt-Tab / app switcher)
  useEffect(() => {
    return bindFocusVisibilityGuard(window, document, (inactive) => {
      setWindowInactive(inactive);
      if (inactive) syncCanvasVisibility(true);
    });
  }, [syncCanvasVisibility]);

  // Shortcut, Selection, Drag, ContextMenu & Print Deterrents
  useEffect(() => {
    const prevent = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (e.type === "selectstart" && target?.tagName === "INPUT") return;
      e.preventDefault();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const hit = isCaptureOrRestrictedKey(e);
      if (hit.matched) {
        e.preventDefault();
        e.stopPropagation();
        engageCaptureCurtain(hit.isPrintScreen);
        return;
      }
      if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "SELECT") return;
      if (curtainReason !== null) return;
      if (e.key === "ArrowRight" || e.key === "PageDown") go(page + 1);
      else if (e.key === "ArrowLeft" || e.key === "PageUp") go(page - 1);
      else if (e.key === "+" || e.key === "=") setZoom((z) => ZOOM_STEPS.find((s) => s > z) ?? z);
      else if (e.key === "-") setZoom((z) => [...ZOOM_STEPS].reverse().find((s) => s < z) ?? z);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const hit = isCaptureOrRestrictedKey(e);
      if (hit.matched) {
        e.preventDefault();
        e.stopPropagation();
        engageCaptureCurtain(hit.isPrintScreen);
      }
    };
    const onBeforePrint = () => engageCaptureCurtain(false);
    const onFs = () => setIsFullscreen(document.fullscreenElement === rootRef.current);

    window.addEventListener("contextmenu", prevent, true);
    window.addEventListener("dragstart", prevent, true);
    document.addEventListener("selectstart", prevent, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("beforeprint", onBeforePrint);
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      window.removeEventListener("contextmenu", prevent, true);
      window.removeEventListener("dragstart", prevent, true);
      document.removeEventListener("selectstart", prevent, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("beforeprint", onBeforePrint);
      document.removeEventListener("fullscreenchange", onFs);
    };
  }, [curtainReason, engageCaptureCurtain, go, page]);

  useEffect(() => {
    if (remaining <= 0) {
      onEnded("Your viewing session has expired. Please ask the document owner for a new access code.");
    }
  }, [remaining, onEnded]);

  async function resumeFromIdle() {
    setResumingIdle(true);
    const ok = await recheck();
    setResumingIdle(false);
    if (ok) {
      lastActivityRef.current = Date.now();
      setIdleLocked(false);
    }
  }

  async function endSession() {
    await fetch(`/api/view/${slug}/session`, { method: "DELETE" });
    onEnded("You ended your session. A new access code is required to view this document again.");
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else rootRef.current?.requestFullscreen?.();
  }

  const btn =
    "rounded-md px-2.5 py-1.5 text-sm text-slate-200 hover:bg-white/10 disabled:opacity-40 disabled:hover:bg-transparent";
  const liveUtc = fmtUtcSecond(serverNowMs);

  return (
    <div
      ref={rootRef}
      className="protected-content flex h-dvh flex-col bg-slate-800"
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      onCopy={(e) => e.preventDefault()}
      onCut={(e) => e.preventDefault()}
    >
      {/* Top toolbar — strictly view-only (no download or print controls) */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-700 bg-slate-900 px-3 py-2 text-white">
        <div className="mr-auto min-w-0 max-w-xs truncate text-sm font-medium" title={title}>
          🔒 {title}
        </div>

        <div className="flex items-center gap-1">
          <button className={btn} onClick={() => go(page - 1)} disabled={page <= 1} aria-label="Previous page">
            ‹ Prev
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const n = parseInt(pageInput, 10);
              if (Number.isFinite(n)) go(n);
              else setPageInput(String(page));
            }}
            className="flex items-center gap-1 text-sm"
          >
            <input
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ""))}
              onBlur={() => setPageInput(String(page))}
              className="w-12 rounded bg-slate-700 px-1.5 py-1 text-center text-white outline-none focus:ring-2 focus:ring-indigo-400"
              aria-label="Page number"
            />
            <span className="text-slate-400">/ {total}</span>
          </form>
          <button className={btn} onClick={() => go(page + 1)} disabled={page >= total} aria-label="Next page">
            Next ›
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            className={btn}
            onClick={() => setZoom((z) => [...ZOOM_STEPS].reverse().find((s) => s < z) ?? z)}
            disabled={zoom <= ZOOM_STEPS[0]}
            aria-label="Zoom out"
          >
            −
          </button>
          <span className="w-12 text-center text-sm tabular-nums text-slate-300">{zoom}%</span>
          <button
            className={btn}
            onClick={() => setZoom((z) => ZOOM_STEPS.find((s) => s > z) ?? z)}
            disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
            aria-label="Zoom in"
          >
            +
          </button>
          <button className={btn} onClick={() => setZoom(100)} aria-label="Fit to width">
            Fit width
          </button>
          {canFullscreen && (
            <button className={btn} onClick={toggleFullscreen} aria-label="Toggle full screen">
              {isFullscreen ? "Exit full screen" : "Full screen"}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <select
            value={idleTimeoutSec}
            onChange={(e) => {
              lastActivityRef.current = Date.now();
              setIdleTimeoutSec(Number(e.target.value));
            }}
            aria-label="Auto-lock inactivity timer"
            className="rounded-md bg-slate-800 px-2 py-1 text-xs text-slate-300 outline-none ring-1 ring-slate-700"
          >
            {IDLE_OPTIONS_SEC.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <span
            className={`rounded-md px-2 py-1 font-mono tabular-nums ${
              remaining < 60_000 ? "bg-rose-600/30 text-rose-200" : "bg-white/10 text-slate-300"
            }`}
            title="Time left in your viewing session"
          >
            ⏱ {fmtClock(remaining)}
          </span>
          <button className={btn} onClick={endSession}>
            End session
          </button>
        </div>
      </div>

      {/* Stage */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={scrollRef} className="relative flex-1 overflow-auto">
          <div className="mx-auto px-2 py-4 sm:px-6" style={{ width: `${zoom}%`, minWidth: "280px" }}>
            <div className="relative overflow-hidden bg-white shadow-2xl">
              <canvas
                ref={canvasRef}
                data-testid="page-canvas"
                className={`block h-auto w-full transition duration-75 ${
                  curtainReason !== null ? "invisible opacity-0 blur-2xl" : "visible opacity-100"
                }`}
              />

              {/* Live temporal forensic watermark overlay for screen-recording attribution */}
              {curtainReason === null && (
                <div
                  aria-hidden="true"
                  data-testid="live-forensic-badge"
                  className="pointer-events-none absolute inset-0 overflow-hidden"
                >
                  <div className="absolute bottom-2 right-2 rounded bg-slate-900/65 px-2 py-0.5 font-mono text-[10px] tracking-wide text-slate-100 backdrop-blur-[1px]">
                    LIVE {liveUtc} • SID {session.sessionId} • IP {session.viewerIp} • {slug}
                  </div>
                </div>
              )}

              {loading && curtainReason === null && (
                <div className="absolute inset-0 flex min-h-[60vh] items-center justify-center bg-white/80">
                  <div className="h-8 w-8 animate-spin rounded-full border-4 border-indigo-200 border-t-indigo-600" />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Focus / Visibility / Capture-Shortcut / Inactivity Privacy Curtain */}
        {curtainReason !== null && (
          <div
            data-testid="privacy-curtain"
            data-reason={curtainReason}
            className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/96 px-6 text-center text-white backdrop-blur-xl"
          >
            <div className="max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-2xl">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-rose-600/20 text-2xl">
                🛡️
              </div>
              {curtainReason === "inactive" && (
                <>
                  <h2 className="text-lg font-semibold">Document hidden while window is inactive</h2>
                  <p className="mt-2 text-sm text-slate-400">
                    For security against screen capture tools, pages are cleared whenever this browser window or tab
                    loses focus. Click inside this window to continue reading.
                  </p>
                </>
              )}
              {curtainReason === "shortcut" && (
                <>
                  <h2 className="text-lg font-semibold">Screen capture, printing & saving are restricted</h2>
                  <p className="mt-2 text-sm text-slate-400">
                    Protected view was temporarily hidden after a capture, print, save, or inspection shortcut.
                    Resuming in <span className="font-mono font-semibold text-rose-300">{captureCooldownLeftSec}s</span>…
                  </p>
                </>
              )}
              {curtainReason === "idle" && (
                <>
                  <h2 className="text-lg font-semibold">Viewing paused due to inactivity</h2>
                  <p className="mt-2 text-sm text-slate-400">
                    No activity was detected for {Math.round(idleTimeoutSec / 60)} minute
                    {idleTimeoutSec === 60 ? "" : "s"}. Resume to verify your session and continue reading.
                  </p>
                  <button
                    type="button"
                    disabled={resumingIdle}
                    onClick={resumeFromIdle}
                    className="mt-5 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {resumingIdle ? "Checking session…" : "Resume reading"}
                  </button>
                </>
              )}
              <p className="mt-4 font-mono text-[11px] text-slate-500">
                SID {session.sessionId} • IP {session.viewerIp} • {liveUtc}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
