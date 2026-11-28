import { EventEmitter } from "node:events";
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import {
  bindFocusVisibilityGuard,
  isCaptureOrRestrictedKey,
  resolveCurtainReason,
  syncCanvasFramebuffer,
  syncPrivacyShieldDom,
  type Canvas2DTarget,
  type DomStyleTarget,
  type InactiveTrigger,
} from "@/lib/antiCapture";

function makeMockEnv() {
  const winBus = new EventEmitter();
  const docBus = new EventEmitter();
  let focused = true;
  const doc = {
    hidden: false,
    visibilityState: "visible",
    hasFocus: () => focused,
    setFocused: (v: boolean) => {
      focused = v;
    },
    addEventListener: (t: string, cb: () => void) => docBus.on(t, cb),
    removeEventListener: (t: string, cb: () => void) => docBus.off(t, cb),
    emit: (t: string) => docBus.emit(t),
  };
  const win = {
    addEventListener: (t: string, cb: () => void) => winBus.on(t, cb),
    removeEventListener: (t: string, cb: () => void) => winBus.off(t, cb),
    emit: (t: string) => winBus.emit(t),
  };
  return { win, doc };
}

function makeMockCurtain() {
  const attrs = new Map<string, string>();
  const style: { display?: string; visibility?: string; opacity?: string } = { display: "none" };
  const curtain: DomStyleTarget = {
    style,
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
  };
  return { curtain, style, attrs };
}

function alphaSum(canvas: Canvas): number {
  const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  let sum = 0;
  for (let i = 3; i < data.length; i += 4) sum += data[i];
  return sum;
}

describe("synchronous privacy curtain & mobile lifecycle guards", () => {
  it("synchronously wipes <canvas>, hides canvas style, and sets curtain display=flex on blur, visibilitychange, pagehide, freeze, and touchcancel", () => {
    const source = createCanvas(200, 200);
    const sctx = source.getContext("2d");
    sctx.fillStyle = "#1e293b";
    sctx.fillRect(0, 0, 200, 200);

    const rawCanvas = createCanvas(200, 200);
    const canvasStyle: { visibility?: string; opacity?: string } = { visibility: "visible", opacity: "1" };
    const visible = Object.assign(rawCanvas, { style: canvasStyle }) as unknown as Canvas2DTarget;
    const { curtain, style: curtainStyle, attrs: curtainAttrs } = makeMockCurtain();

    let windowInactive = false;
    let scrollingRecently = false;
    const triggers: Array<{ inactive: boolean; trigger: InactiveTrigger }> = [];

    const apply = (inactive: boolean, trigger: InactiveTrigger) => {
      triggers.push({ inactive, trigger });
      windowInactive = inactive;
      const reason = resolveCurtainReason({
        now: 1000,
        captureCooldownUntil: 0,
        windowInactive,
        idleLocked: false,
      });
      syncPrivacyShieldDom(visible, source, curtain, reason);
    };

    // Initial unobscured render
    syncPrivacyShieldDom(visible, source, curtain, null);
    expect(alphaSum(rawCanvas)).toBe(200 * 200 * 255);
    expect(canvasStyle.visibility).toBe("visible");
    expect(curtainStyle.display).toBe("none");
    expect(curtainAttrs.get("data-active")).toBe("false");

    const { win, doc } = makeMockEnv();
    const unbind = bindFocusVisibilityGuard(win, doc, apply, {
      isScrollingRecently: () => scrollingRecently,
    });

    const expectObscured = () => {
      expect(windowInactive).toBe(true);
      expect(alphaSum(rawCanvas)).toBe(0);
      expect(canvasStyle.visibility).toBe("hidden");
      expect(canvasStyle.opacity).toBe("0");
      expect(curtainStyle.display).toBe("flex");
      expect(curtainAttrs.get("data-reason")).toBe("inactive");
      expect(curtainAttrs.get("data-active")).toBe("true");
    };

    const expectRestored = () => {
      expect(windowInactive).toBe(false);
      expect(alphaSum(rawCanvas)).toBe(200 * 200 * 255);
      expect(canvasStyle.visibility).toBe("visible");
      expect(curtainStyle.display).toBe("none");
      expect(curtainAttrs.has("data-reason")).toBe(false);
    };

    // 1. blur -> focus
    win.emit("blur");
    expectObscured();
    win.emit("focus");
    expectRestored();

    // 2. visibilitychange (hidden) -> focus while still hidden stays obscured -> visible restores
    doc.hidden = true;
    doc.visibilityState = "hidden";
    doc.emit("visibilitychange");
    expectObscured();
    win.emit("focus");
    expectObscured();
    doc.hidden = false;
    doc.visibilityState = "visible";
    doc.emit("visibilitychange");
    expectRestored();

    // 3. pagehide (iOS Safari / BFCache / Tab Switcher) -> pageshow while unfocused stays obscured -> focus restores
    win.emit("pagehide");
    expectObscured();
    doc.setFocused(false);
    win.emit("pageshow");
    expectObscured();
    doc.setFocused(true);
    win.emit("pageshow");
    expectRestored();

    // 4. freeze (Android Chromium Page Lifecycle API) -> resume
    doc.emit("freeze");
    expectObscured();
    doc.emit("resume");
    expectRestored();

    // 5. touchcancel during momentum scroll is ignored; touchcancel from system home-bar gesture obscures
    scrollingRecently = true;
    win.emit("touchcancel");
    expectRestored();

    scrollingRecently = false;
    win.emit("touchcancel");
    expectObscured();
    expect(triggers.at(-1)).toEqual({ inactive: true, trigger: "touchcancel" });

    unbind();
  });

  it("holds inactive curtain when touchResumePending is true ('Tap to resume reading')", () => {
    expect(
      resolveCurtainReason({
        now: 1000,
        captureCooldownUntil: 0,
        windowInactive: false,
        touchResumePending: true,
        idleLocked: false,
      }),
    ).toBe("inactive");
  });

  it("prioritizes shortcut cooldown, then window inactive, then idle lock", () => {
    expect(
      resolveCurtainReason({ now: 1000, captureCooldownUntil: 4000, windowInactive: true, idleLocked: true }),
    ).toBe("shortcut");
    expect(
      resolveCurtainReason({ now: 5000, captureCooldownUntil: 4000, windowInactive: true, idleLocked: true }),
    ).toBe("inactive");
    expect(
      resolveCurtainReason({ now: 5000, captureCooldownUntil: 4000, windowInactive: false, idleLocked: true }),
    ).toBe("idle");
    expect(
      resolveCurtainReason({ now: 5000, captureCooldownUntil: 4000, windowInactive: false, idleLocked: false }),
    ).toBeNull();
  });

  it("syncCanvasFramebuffer remains compatible with plain canvas objects without style", () => {
    const src = createCanvas(50, 50);
    src.getContext("2d").fillRect(0, 0, 50, 50);
    const dst = createCanvas(50, 50);
    expect(syncCanvasFramebuffer(dst as unknown as Canvas2DTarget, src, false)).toBe("drawn");
    expect(syncCanvasFramebuffer(dst as unknown as Canvas2DTarget, src, true)).toBe("cleared");
  });

  it("detects PrintScreen, Ctrl/Cmd+P, Ctrl/Cmd+S, Ctrl/Cmd+Shift+S, Meta+Shift+S, and F12", () => {
    expect(isCaptureOrRestrictedKey({ key: "PrintScreen" })).toEqual({ matched: true, isPrintScreen: true });
    expect(isCaptureOrRestrictedKey({ keyCode: 44 })).toEqual({ matched: true, isPrintScreen: true });
    expect(isCaptureOrRestrictedKey({ key: "p", ctrlKey: true })).toEqual({ matched: true, isPrintScreen: false });
    expect(isCaptureOrRestrictedKey({ key: "P", metaKey: true })).toEqual({ matched: true, isPrintScreen: false });
    expect(isCaptureOrRestrictedKey({ key: "s", ctrlKey: true })).toEqual({ matched: true, isPrintScreen: false });
    expect(isCaptureOrRestrictedKey({ key: "S", ctrlKey: true, shiftKey: true })).toEqual({
      matched: true,
      isPrintScreen: false,
    });
    expect(isCaptureOrRestrictedKey({ key: "S", metaKey: true, shiftKey: true })).toEqual({
      matched: true,
      isPrintScreen: false,
    });
    expect(isCaptureOrRestrictedKey({ key: "4", metaKey: true, shiftKey: true })).toEqual({
      matched: true,
      isPrintScreen: false,
    });
    expect(isCaptureOrRestrictedKey({ key: "F12" })).toEqual({ matched: true, isPrintScreen: false });

    expect(isCaptureOrRestrictedKey({ key: "ArrowRight" }).matched).toBe(false);
    expect(isCaptureOrRestrictedKey({ key: "PageDown" }).matched).toBe(false);
    expect(isCaptureOrRestrictedKey({ key: "+" }).matched).toBe(false);
  });
});
