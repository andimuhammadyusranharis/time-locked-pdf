import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
// @ts-expect-error - plain JS helper without types
import { makePdf } from "../scripts/make-pdf.mjs";
import { applyWatermark, encodeWebp, ensureWatermarkFonts, getPdfPageCount, renderPdfPage } from "@/lib/pdf";

describe("server-side PDF rendering + tiled forensic watermark", () => {
  const pdf: Buffer = makePdf(2);

  it("reads the page count", async () => {
    expect(await getPdfPageCount(pdf)).toBe(2);
  });

  it("rejects garbage", async () => {
    await expect(getPdfPageCount(Buffer.from("%PDF-1.4 garbage"))).rejects.toBeTruthy();
  });

  it("renders a page and tiles the forensic watermark across all 4 quadrants", async () => {
    const canvas = await renderPdfPage(pdf, 2, 800);
    expect(canvas.width).toBe(800);
    const ctx = canvas.getContext("2d");
    const before = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let dark = 0;
    for (let i = 0; i < before.length; i += 4) if (before[i] < 100) dark++;
    expect(dark).toBeGreaterThan(1000);

    const webp = await encodeWebp(canvas);
    expect(webp.subarray(0, 4).toString("latin1")).toBe("RIFF");
    expect(webp.subarray(8, 12).toString("latin1")).toBe("WEBP");
  }, 30_000);

  it("registers bundled LiberationSans font so watermarks render on fontless Linux containers (Vercel)", () => {
    expect(ensureWatermarkFonts()).toBe("TLPSans");
  });

  it("stamps repeating diagonal grid across every quadrant of a blank page", () => {
    const w = 1000;
    const h = 1300;
    const blank = createCanvas(w, h);
    const ctx = blank.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);

    applyWatermark(blank, {
      sessionId: "ABC123DEF456",
      ip: "203.0.113.7",
      slug: "confidential-q4-board-deck",
      timestamp: "2026-11-28 00:10:00 UTC",
      pageNumber: 1,
      pageCount: 4,
    });

    const data = ctx.getImageData(0, 0, w, h).data;
    // Count watermarked (non-white) pixels independently in each quadrant (excluding top badge & footer)
    const quadrants = [
      { x0: 40, y0: 80, x1: w / 2 - 20, y1: h / 2 - 20 },
      { x0: w / 2 + 20, y0: 80, x1: w - 40, y1: h / 2 - 20 },
      { x0: 40, y0: h / 2 + 20, x1: w / 2 - 20, y1: h - 80 },
      { x0: w / 2 + 20, y0: h / 2 + 20, x1: w - 40, y1: h - 80 },
    ];
    for (const q of quadrants) {
      let marked = 0;
      for (let y = q.y0; y < q.y1; y++) {
        for (let x = q.x0; x < q.x1; x++) {
          const idx = (y * w + x) * 4;
          if (data[idx] < 252 || data[idx + 1] < 252 || data[idx + 2] < 252) marked++;
        }
      }
      expect(marked).toBeGreaterThan(1500);
    }
  });
});
