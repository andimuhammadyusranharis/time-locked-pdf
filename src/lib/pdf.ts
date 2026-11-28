import path from "node:path";
import { pathToFileURL } from "node:url";
import { createCanvas, GlobalFonts, type Canvas } from "@napi-rs/canvas";

type PdfjsModule = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

let pdfjsPromise: Promise<PdfjsModule> | null = null;
let fontsRegistered = false;

const WATERMARK_FONT_FAMILY = "TLPSans";

function pdfjsRoot(): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "node_modules", "pdfjs-dist");
}

/**
 * Register bundled Liberation Sans TTFs with @napi-rs/canvas so watermark text
 * renders reliably on minimal serverless Linux containers (e.g. Vercel) that
 * ship with zero OS system fonts.
 */
export function ensureWatermarkFonts(): string {
  if (!fontsRegistered) {
    const fontsDir = path.join(/*turbopackIgnore: true*/ pdfjsRoot(), "standard_fonts");
    try {
      GlobalFonts.registerFromPath(path.join(fontsDir, "LiberationSans-Regular.ttf"), WATERMARK_FONT_FAMILY);
      GlobalFonts.registerFromPath(path.join(fontsDir, "LiberationSans-Bold.ttf"), WATERMARK_FONT_FAMILY);
    } catch {
      /* Fallback to system sans-serif if bundled font path is unavailable */
    }
    fontsRegistered = true;
  }
  return GlobalFonts.has(WATERMARK_FONT_FAMILY) ? WATERMARK_FONT_FAMILY : "sans-serif";
}

function loadPdfjs(): Promise<PdfjsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist/legacy/build/pdf.mjs").then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = pathToFileURL(
        path.join(/*turbopackIgnore: true*/ pdfjsRoot(), "legacy", "build", "pdf.worker.mjs"),
      ).href;
      return mod;
    });
  }
  return pdfjsPromise;
}

async function openDocument(data: Buffer) {
  const pdfjs = await loadPdfjs();
  // pdf.js requires forward-slash, trailing-slash "factory URLs"; in Node they are read via fs.
  const dir = (name: string) => path.join(/*turbopackIgnore: true*/ pdfjsRoot(), name).replace(/\\/g, "/") + "/";
  return pdfjs.getDocument({
    data: new Uint8Array(data), // copy: pdf.js takes ownership of the buffer
    standardFontDataUrl: dir("standard_fonts"),
    cMapUrl: dir("cmaps"),
    cMapPacked: true,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  }).promise;
}

/** Parse the PDF and return its page count. Throws if the PDF is invalid or encrypted. */
export async function getPdfPageCount(data: Buffer): Promise<number> {
  const doc = await openDocument(data);
  try {
    return doc.numPages;
  } finally {
    await doc.destroy();
  }
}

const MAX_PIXELS = 12_000_000;

/** Rasterize one page (1-based) onto a canvas at roughly `targetWidth` pixels wide. */
export async function renderPdfPage(data: Buffer, pageNumber: number, targetWidth = 1400): Promise<Canvas> {
  const doc = await openDocument(data);
  try {
    const page = await doc.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    let scale = Math.min(Math.max(targetWidth / base.width, 0.25), 6);
    if (base.width * base.height * scale * scale > MAX_PIXELS) {
      scale = Math.sqrt(MAX_PIXELS / (base.width * base.height));
    }
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const params = { canvasContext: ctx, viewport } as unknown as Parameters<typeof page.render>[0];
    await page.render(params).promise;
    page.cleanup();
    return canvas;
  } finally {
    await doc.destroy();
  }
}

export interface WatermarkInfo {
  sessionId: string;
  ip: string;
  slug?: string;
  timestamp: string;
  pageNumber?: number;
  pageCount?: number;
}

/**
 * Stamp a dense, multi-point repeating diagonal forensic grid across the entire page
 * (`Session ID`, `Viewer IP`, `Document Slug`, and `UTC Timestamp` to the second),
 * plus a top-right temporal frame badge and a bottom trace band so cropping any single
 * region cannot strip attribution.
 */
export function applyWatermark(canvas: Canvas, info: WatermarkInfo): void {
  const fontFamily = ensureWatermarkFonts();
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  const slugPart = info.slug ? `DOC ${info.slug}  •  ` : "";
  const primaryLine = `SID ${info.sessionId}  •  IP ${info.ip}  •  ${slugPart}${info.timestamp}`;
  const secondaryLine = `${info.timestamp}  •  ${info.slug ?? "PROTECTED"}  •  SID ${info.sessionId}  •  ${info.ip}`;

  // 1. Dense staggered diagonal grid covering 100% of the page surface
  const fontSize = Math.max(13, Math.round(w / 52));
  ctx.save();
  ctx.font = `bold ${fontSize}px "${fontFamily}", sans-serif`;
  ctx.textBaseline = "middle";
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-Math.PI / 6);
  const diag = Math.hypot(w, h);
  const primaryWidth = ctx.measureText(primaryLine).width;
  const step = primaryWidth + fontSize * 2.6;
  const lineGap = fontSize * 4.0;
  let row = 0;
  for (let y = -diag / 2; y < diag / 2; y += lineGap, row++) {
    const offset = (row % 2) * (step / 2);
    const line = row % 2 === 0 ? primaryLine : secondaryLine;
    ctx.fillStyle = row % 2 === 0 ? "rgba(190, 18, 60, 0.18)" : "rgba(30, 41, 59, 0.13)";
    for (let x = -diag / 2 - offset; x < diag / 2; x += step) {
      ctx.fillText(line, x, y);
    }
  }
  ctx.restore();

  // 2. Top-right per-request temporal frame badge
  const badgeFs = Math.max(10, Math.round(w / 100));
  const pageTag = info.pageNumber ? `P${info.pageNumber}${info.pageCount ? `/${info.pageCount}` : ""} • ` : "";
  const badgeText = `RENDERED ${info.timestamp} • ${pageTag}SID ${info.sessionId}`;
  ctx.save();
  ctx.font = `bold ${badgeFs}px "${fontFamily}", monospace`;
  const padX = badgeFs * 0.8;
  const padY = badgeFs * 0.5;
  const bw = ctx.measureText(badgeText).width + padX * 2;
  const bh = badgeFs + padY * 2;
  const bx = Math.max(8, w - bw - badgeFs);
  const by = badgeFs;
  ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
  ctx.fillRect(bx, by, bw, bh);
  ctx.fillStyle = "rgba(248, 250, 252, 0.92)";
  ctx.textBaseline = "middle";
  ctx.fillText(badgeText, bx + padX, by + bh / 2);
  ctx.restore();

  // 3. Footer trace band
  const fs = Math.max(11, Math.round(w / 95));
  const band = fs * 2.2;
  ctx.save();
  ctx.fillStyle = "rgba(255, 255, 255, 0.78)";
  ctx.fillRect(0, h - band, w, band);
  ctx.fillStyle = "rgba(15, 23, 42, 0.80)";
  ctx.font = `${fs}px "${fontFamily}", monospace`;
  ctx.textBaseline = "middle";
  ctx.fillText(`CONFIDENTIAL — VIEW-ONLY — ${primaryLine}`, fs, h - band / 2);
  ctx.restore();
}

export async function encodeWebp(canvas: Canvas, quality = 82): Promise<Buffer> {
  return canvas.encode("webp", quality);
}
