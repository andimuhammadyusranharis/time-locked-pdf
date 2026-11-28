import { describe, expect, it } from "vitest";
import { slugify, validateDocumentSettings, validatePdfUpload } from "@/lib/validation";

const PDF_HEAD = Buffer.from("%PDF-1.7\n");
const MB = 1024 * 1024;

describe("PDF upload validation", () => {
  const ok = { name: "report.pdf", type: "application/pdf", size: 1000 };

  it("accepts a valid PDF", () => {
    expect(validatePdfUpload(ok, PDF_HEAD, 50 * MB)).toBeNull();
    expect(validatePdfUpload({ ...ok, name: "REPORT.PDF" }, PDF_HEAD, 50 * MB)).toBeNull();
  });

  it("rejects wrong extension, MIME, size and magic bytes", () => {
    expect(validatePdfUpload({ ...ok, name: "x.exe" }, PDF_HEAD, 50 * MB)).toMatch(/\.pdf/);
    expect(validatePdfUpload({ ...ok, type: "text/html" }, PDF_HEAD, 50 * MB)).toMatch(/MIME/);
    expect(validatePdfUpload({ ...ok, size: 51 * MB }, PDF_HEAD, 50 * MB)).toMatch(/maximum/);
    expect(validatePdfUpload({ ...ok, size: 0 }, PDF_HEAD, 50 * MB)).toMatch(/empty/);
    expect(validatePdfUpload(ok, Buffer.from("<html>"), 50 * MB)).toMatch(/%PDF-/);
  });
});

describe("document settings validation", () => {
  it("accepts defaults and coerces numeric strings", () => {
    const r = validateDocumentSettings({ title: " Q3  Report ", passwordDurationSec: "60", gracePeriodSec: 10 });
    expect(r).toEqual({ ok: true, value: { title: "Q3 Report", passwordDurationSec: 60, gracePeriodSec: 10 } });
  });

  it("enforces bounds", () => {
    expect(validateDocumentSettings({ passwordDurationSec: 5 }).ok).toBe(false);
    expect(validateDocumentSettings({ sessionDurationSec: 10 }).ok).toBe(false);
    expect(validateDocumentSettings({ passwordDurationSec: 1.5 }).ok).toBe(false);
    expect(validateDocumentSettings({ title: "   " }).ok).toBe(false);
  });

  it("grace must be shorter than the password duration (including partial updates)", () => {
    expect(validateDocumentSettings({ passwordDurationSec: 10, gracePeriodSec: 10 }).ok).toBe(false);
    expect(validateDocumentSettings({ passwordDurationSec: 10 }, { passwordDurationSec: 60, gracePeriodSec: 10 }).ok).toBe(false);
    expect(validateDocumentSettings({ passwordDurationSec: 30 }, { passwordDurationSec: 60, gracePeriodSec: 10 }).ok).toBe(true);
  });

  it("validates the allowWebViewer and allowMobileWeb flags", () => {
    expect(validateDocumentSettings({ allowWebViewer: false })).toEqual({ ok: true, value: { allowWebViewer: false } });
    expect(validateDocumentSettings({ allowWebViewer: "true" })).toEqual({ ok: true, value: { allowWebViewer: true } });
    expect(validateDocumentSettings({ allowWebViewer: "nope" }).ok).toBe(false);
    expect(validateDocumentSettings({ allowMobileWeb: false })).toEqual({ ok: true, value: { allowMobileWeb: false } });
    expect(validateDocumentSettings({ allowMobileWeb: "false" })).toEqual({ ok: true, value: { allowMobileWeb: false } });
    expect(validateDocumentSettings({ allowMobileWeb: 123 }).ok).toBe(false);
  });

  it("slugifies titles", () => {
    expect(slugify("Q3 Financial Report (Draft)!")).toBe("q3-financial-report-draft");
    expect(slugify("💥")).toBe("doc");
  });
});
