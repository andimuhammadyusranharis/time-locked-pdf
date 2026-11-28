import { EventEmitter } from "node:events";
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import {
  bindFocusVisibilityGuard,
  isCaptureOrRestrictedKey,
  resolveCurtainReason,
  syncCanvasFramebuffer,
} from "@/lib/antiCapture";

function makeMockEnv() {
  const winBus = new EventEmitter();
  const docBus = new EventEmitter();
  const doc = {
    hidden: false,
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

function alphaSum(canvas: Canvas): number {
  const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  let sum = 0;
  for (let i = 3; i < data.length; i += 4) sum += data[i];
  return sum;
}

describe("anti-capture focus/visibility curtain & canvas framebuffer wipe", () => {
  it("immediately wipes <canvas> pixels on window blur and restores on focus", () => {
    const source = createCanvas(200, 200);
    const sctx = source.getContext("2d");
    sctx.fillStyle = "#1e293b";
    sctx.fillRect(0, 0, 200, 200);

    const visible = createCanvas(200, 200);
    let windowInactive = false;

    const apply = (inactive: boolean) => {
      windowInactive = inactive;
      const reason = resolveCurtainReason({
        now: 1000,
        captureCooldownUntil: 0,
        windowInactive,
        idleLocked: false,
      });
      syncCanvasFramebuffer(visible as unknown as Parameters<typeof syncCanvasFramebuffer>[0], source, reason !== null);
      return reason;
    };

    // Initial render: pixels drawn
    expect(apply(false)).toBeNull();
    expect(alphaSum(visible)).toBe(200 * 200 * 255);

    const { win, doc } = makeMockEnv();
    const unbind = bindFocusVisibilityGuard(win, doc, apply);

    // 1. Window loses focus (e.g. Snipping Tool / Alt-Tab) -> curtain "inactive" + framebuffer wiped to 0
    win.emit("blur");
    expect(windowInactive).toBe(true);
    expect(alphaSum(visible)).toBe(0);

    // 2. Window regains focus -> curtain clears + framebuffer restored
    win.emit("focus");
    expect(windowInactive).toBe(false);
    expect(alphaSum(visible)).toBe(200 * 200 * 255);

    // 3. Tab hidden via visibilitychange -> wiped; focus while still hidden stays obscured
    doc.hidden = true;
    doc.emit("visibilitychange");
    expect(windowInactive).toBe(true);
    expect(alphaSum(visible)).toBe(0);
    win.emit("focus");
    expect(windowInactive).toBe(true);
    expect(alphaSum(visible)).toBe(0);

    // 4. Tab visible again -> restored
    doc.hidden = false;
    doc.emit("visibilitychange");
    expect(windowInactive).toBe(false);
    expect(alphaSum(visible)).toBe(200 * 200 * 255);

    unbind();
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

    // Normal reader keys are allowed
    expect(isCaptureOrRestrictedKey({ key: "ArrowRight" }).matched).toBe(false);
    expect(isCaptureOrRestrictedKey({ key: "PageDown" }).matched).toBe(false);
    expect(isCaptureOrRestrictedKey({ key: "+" }).matched).toBe(false);
  });
});
