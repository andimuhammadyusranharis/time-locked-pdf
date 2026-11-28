export type CurtainReason = "shortcut" | "inactive" | "idle" | null;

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
  idleLocked: boolean;
}): CurtainReason {
  if (state.captureCooldownUntil > state.now) return "shortcut";
  if (state.windowInactive) return "inactive";
  if (state.idleLocked) return "idle";
  return null;
}

export interface Canvas2DTarget {
  width: number;
  height: number;
  getContext(contextId: "2d"): {
    clearRect(x: number, y: number, w: number, h: number): void;
    drawImage(image: unknown, dx: number, dy: number): void;
  } | null;
}

/**
 * Synchronize visible `<canvas>` pixels with the current curtain state:
 * immediately wipes framebuffer (`clearRect`) whenever obscured, and repaints
 * from the closure-held offscreen buffer when unobstructed.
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
    return "cleared";
  }
  if (canvas.width !== source.width || canvas.height !== source.height) {
    canvas.width = source.width;
    canvas.height = source.height;
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0);
  return "drawn";
}

export interface EventSubscribable {
  addEventListener(type: string, listener: () => void): unknown;
  removeEventListener(type: string, listener: () => void): unknown;
}

/** Attach focus, blur, and visibilitychange listeners that keep `onInactiveChange` synchronized. */
export function bindFocusVisibilityGuard(
  win: EventSubscribable,
  doc: EventSubscribable & { readonly hidden?: boolean },
  onInactiveChange: (inactive: boolean) => void,
): () => void {
  const onBlur = () => onInactiveChange(true);
  const onFocus = () => {
    if (!doc.hidden) onInactiveChange(false);
  };
  const onVisibility = () => onInactiveChange(Boolean(doc.hidden));
  win.addEventListener("blur", onBlur);
  win.addEventListener("focus", onFocus);
  doc.addEventListener("visibilitychange", onVisibility);
  return () => {
    win.removeEventListener("blur", onBlur);
    win.removeEventListener("focus", onFocus);
    doc.removeEventListener("visibilitychange", onVisibility);
  };
}
