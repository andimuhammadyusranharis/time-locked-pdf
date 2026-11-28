export type CurtainReason = "shortcut" | "inactive" | "idle" | null;

export type InactiveTrigger =
  | "blur"
  | "visibilitychange"
  | "pagehide"
  | "freeze"
  | "touchcancel"
  | "focus"
  | "pageshow"
  | "resume";

export interface CaptureKeyMatch {
  matched: boolean;
  isPrintScreen: boolean;
}

export interface KeyEventLike {
  key?: string;
  code?: string;
  keyCode?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

/** Detect common screenshot, print, save, and DevTools shortcuts. */
export function isCaptureOrRestrictedKey(e: KeyEventLike): CaptureKeyMatch {
  const k = (e.key || "").toLowerCase();
  const code = (e.code || "").toLowerCase();
  const isPrintScreen = k === "printscreen" || code === "printscreen" || e.keyCode === 44;
  if (isPrintScreen) return { matched: true, isPrintScreen: true };
  if (k === "f12") return { matched: true, isPrintScreen: false };
  // Ctrl/Cmd + P (print) or Ctrl/Cmd + S / Ctrl/Cmd + Shift + S (save / browser capture)
  if ((e.ctrlKey || e.metaKey) && (k === "p" || k === "s")) return { matched: true, isPrintScreen: false };
  // Win+Shift+S / Cmd+Shift+3/4/5/S
  if (e.metaKey && e.shiftKey && (k === "s" || k === "3" || k === "4" || k === "5")) {
    return { matched: true, isPrintScreen: false };
  }
  return { matched: false, isPrintScreen: false };
}

/** Priority-ordered privacy curtain resolver. */
export function resolveCurtainReason(state: {
  now: number;
  captureCooldownUntil: number;
  windowInactive: boolean;
  touchResumePending?: boolean;
  idleLocked: boolean;
}): CurtainReason {
  if (state.captureCooldownUntil > state.now) return "shortcut";
  if (state.windowInactive || state.touchResumePending) return "inactive";
  if (state.idleLocked) return "idle";
  return null;
}

export interface DomStyleTarget {
  style?: {
    visibility?: string;
    opacity?: string;
    display?: string;
  };
  setAttribute?(name: string, value: string): void;
  removeAttribute?(name: string): void;
}

export interface Canvas2DTarget extends DomStyleTarget {
  width: number;
  height: number;
  getContext(contextId: "2d"): {
    clearRect(x: number, y: number, w: number, h: number): void;
    drawImage(image: unknown, dx: number, dy: number): void;
  } | null;
}

/**
 * Synchronously update `<canvas>` pixels AND inline visibility styles with zero React render delay:
 * - When `obscured` (or no `source`), immediately wipes the framebuffer (`clearRect`) and sets
 *   `canvas.style.visibility = "hidden"` / `opacity = "0"`.
 * - When unobstructed, repaints from the closure-held offscreen buffer and restores visibility.
 */
export function syncCanvasFramebuffer(
  canvas: Canvas2DTarget | null,
  source: { width: number; height: number } | null,
  obscured: boolean,
): "cleared" | "drawn" | "noop" {
  if (!canvas) return "noop";
  const ctx = canvas.getContext("2d");
  if (!ctx) return "noop";
  if (obscured || !source) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (canvas.style) {
      canvas.style.visibility = "hidden";
      canvas.style.opacity = "0";
    }
    return "cleared";
  }
  if (canvas.width !== source.width || canvas.height !== source.height) {
    canvas.width = source.width;
    canvas.height = source.height;
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0);
  if (canvas.style) {
    canvas.style.visibility = "visible";
    canvas.style.opacity = "1";
  }
  return "drawn";
}

/**
 * Zero-React-latency DOM shield controller: synchronously wipes/repaints `<canvas>` and toggles
 * a pre-mounted `[data-testid="privacy-curtain"]` element (`style.display = "flex" | "none"`)
 * inside the native browser event handler before the OS app/tab switcher can snapshot the page.
 */
export function syncPrivacyShieldDom(
  canvas: Canvas2DTarget | null,
  source: { width: number; height: number } | null,
  curtainEl: DomStyleTarget | null,
  reason: CurtainReason,
): "cleared" | "drawn" | "noop" {
  const obscured = reason !== null;
  if (curtainEl) {
    if (obscured) {
      if (curtainEl.style) curtainEl.style.display = "flex";
      curtainEl.setAttribute?.("data-reason", reason);
      curtainEl.setAttribute?.("data-active", "true");
      curtainEl.removeAttribute?.("aria-hidden");
    } else {
      if (curtainEl.style) curtainEl.style.display = "none";
      curtainEl.removeAttribute?.("data-reason");
      curtainEl.setAttribute?.("data-active", "false");
      curtainEl.setAttribute?.("aria-hidden", "true");
    }
  }
  return syncCanvasFramebuffer(canvas, source, obscured);
}

export interface EventSubscribable {
  addEventListener(type: string, listener: () => void, options?: boolean | AddEventListenerOptions): unknown;
  removeEventListener(type: string, listener: () => void, options?: boolean | EventListenerOptions): unknown;
}

export interface FocusGuardDocument extends EventSubscribable {
  readonly hidden?: boolean;
  readonly visibilityState?: string;
  hasFocus?(): boolean;
}

export interface FocusGuardOptions {
  /**
   * Optional gate for `touchcancel`: return `true` when the user is mid-scroll so incidental
   * touch stream handoffs during momentum scrolling do not cause false lockouts.
   */
  isScrollingRecently?: () => boolean;
}

function isDocHiddenOrUnfocused(doc: FocusGuardDocument): boolean {
  if (doc.hidden || doc.visibilityState === "hidden") return true;
  if (typeof doc.hasFocus === "function" && !doc.hasFocus()) return true;
  return false;
}

/**
 * Attach desktop + mobile lifecycle & system-gesture listeners:
 * - `blur`, `pagehide` (window) and `visibilitychange`, `freeze` (document) -> immediately obscure.
 * - `touchcancel` (window) -> immediately obscure when an iOS/Android system gesture (App Switcher
 *   home-bar swipe, Control Center, incoming call) cancels an active touch outside normal scrolling.
 * - `focus`, `pageshow` (window) and `resume` (document) -> restore only when visible AND focused.
 */
export function bindFocusVisibilityGuard(
  win: EventSubscribable,
  doc: FocusGuardDocument,
  onInactiveChange: (inactive: boolean, trigger: InactiveTrigger) => void,
  options?: FocusGuardOptions,
): () => void {
  const onBlur = () => onInactiveChange(true, "blur");
  const onPageHide = () => onInactiveChange(true, "pagehide");
  const onFreeze = () => onInactiveChange(true, "freeze");
  const onTouchCancel = () => {
    if (options?.isScrollingRecently?.()) return;
    onInactiveChange(true, "touchcancel");
  };
  const onFocus = () => {
    if (!doc.hidden && doc.visibilityState !== "hidden") {
      if (typeof doc.hasFocus === "function" && !doc.hasFocus()) {
        onInactiveChange(true, "focus");
        return;
      }
      onInactiveChange(false, "focus");
    }
  };
  const onPageShow = () => {
    onInactiveChange(isDocHiddenOrUnfocused(doc), "pageshow");
  };
  const onResume = () => {
    onInactiveChange(isDocHiddenOrUnfocused(doc), "resume");
  };
  const onVisibility = () => {
    if (doc.hidden || doc.visibilityState === "hidden") {
      onInactiveChange(true, "visibilitychange");
    } else if (typeof doc.hasFocus === "function" && !doc.hasFocus()) {
      onInactiveChange(true, "visibilitychange");
    } else {
      onInactiveChange(false, "visibilitychange");
    }
  };

  win.addEventListener("blur", onBlur);
  win.addEventListener("focus", onFocus);
  win.addEventListener("pagehide", onPageHide);
  win.addEventListener("pageshow", onPageShow);
  win.addEventListener("touchcancel", onTouchCancel);
  doc.addEventListener("visibilitychange", onVisibility);
  doc.addEventListener("freeze", onFreeze);
  doc.addEventListener("resume", onResume);

  return () => {
    win.removeEventListener("blur", onBlur);
    win.removeEventListener("focus", onFocus);
    win.removeEventListener("pagehide", onPageHide);
    win.removeEventListener("pageshow", onPageShow);
    win.removeEventListener("touchcancel", onTouchCancel);
    doc.removeEventListener("visibilitychange", onVisibility);
    doc.removeEventListener("freeze", onFreeze);
    doc.removeEventListener("resume", onResume);
  };
}
