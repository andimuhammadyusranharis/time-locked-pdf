export const LIMITS = {
  passwordDurationSec: { min: 10, max: 86_400 },
  sessionDurationSec: { min: 60, max: 7 * 86_400 },
  gracePeriodSec: { min: 0, max: 300 },
  title: { max: 200 },
  description: { max: 2_000 },
} as const;

export interface DocumentSettingsInput {
  title?: unknown;
  description?: unknown;
  passwordDurationSec?: unknown;
  sessionDurationSec?: unknown;
  gracePeriodSec?: unknown;
  isActive?: unknown;
  allowWebViewer?: unknown;
  allowMobileWeb?: unknown;
}

export interface DocumentSettings {
  title?: string;
  description?: string | null;
  passwordDurationSec?: number;
  sessionDurationSec?: number;
  gracePeriodSec?: number;
  isActive?: boolean;
  allowWebViewer?: boolean;
  allowMobileWeb?: boolean;
}

/** Strip control characters and trim. */
export function sanitizeText(value: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function toInt(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  return Number.isInteger(n) ? n : NaN;
}

/**
 * Validate a (partial) settings payload. `current` supplies existing values so cross-field
 * rules (grace < password duration) can be checked on partial updates.
 */
export function validateDocumentSettings(
  input: DocumentSettingsInput,
  current?: { passwordDurationSec: number; gracePeriodSec: number },
): { ok: true; value: DocumentSettings } | { ok: false; error: string } {
  const out: DocumentSettings = {};

  if (input.title !== undefined) {
    const t = sanitizeText(String(input.title), LIMITS.title.max);
    if (!t) return { ok: false, error: "Title is required." };
    out.title = t;
  }
  if (input.description !== undefined) {
    const d = sanitizeText(String(input.description ?? ""), LIMITS.description.max);
    out.description = d || null;
  }

  for (const key of ["passwordDurationSec", "sessionDurationSec", "gracePeriodSec"] as const) {
    const n = toInt(input[key]);
    if (n === null) continue;
    const { min, max } = LIMITS[key];
    if (Number.isNaN(n) || n < min || n > max) {
      return { ok: false, error: `${key} must be an integer between ${min} and ${max}.` };
    }
    out[key] = n;
  }

  if (input.isActive !== undefined) {
    if (typeof input.isActive === "boolean") out.isActive = input.isActive;
    else if (input.isActive === "true" || input.isActive === "false") out.isActive = input.isActive === "true";
    else return { ok: false, error: "isActive must be a boolean." };
  }

  if (input.allowWebViewer !== undefined) {
    if (typeof input.allowWebViewer === "boolean") out.allowWebViewer = input.allowWebViewer;
    else if (input.allowWebViewer === "true" || input.allowWebViewer === "false") {
      out.allowWebViewer = input.allowWebViewer === "true";
    } else return { ok: false, error: "allowWebViewer must be a boolean." };
  }

  if (input.allowMobileWeb !== undefined) {
    if (typeof input.allowMobileWeb === "boolean") out.allowMobileWeb = input.allowMobileWeb;
    else if (input.allowMobileWeb === "true" || input.allowMobileWeb === "false") {
      out.allowMobileWeb = input.allowMobileWeb === "true";
    } else return { ok: false, error: "allowMobileWeb must be a boolean." };
  }

  const duration = out.passwordDurationSec ?? current?.passwordDurationSec;
  const grace = out.gracePeriodSec ?? current?.gracePeriodSec;
  if (duration !== undefined && grace !== undefined && grace >= duration) {
    return { ok: false, error: "Grace period must be shorter than the password duration." };
  }

  return { ok: true, value: out };
}

export const PDF_MIME_TYPES = new Set(["application/pdf", "application/x-pdf"]);

/** Validate an uploaded file: extension, MIME type, size and `%PDF-` magic bytes. */
export function validatePdfUpload(
  file: { name: string; type: string; size: number },
  head: Uint8Array,
  maxBytes: number,
): string | null {
  if (!file.name.toLowerCase().endsWith(".pdf")) return "Only .pdf files are allowed.";
  if (!PDF_MIME_TYPES.has(file.type)) return "Invalid MIME type; expected application/pdf.";
  if (file.size <= 0) return "File is empty.";
  if (file.size > maxBytes) return `File exceeds the maximum size of ${Math.round(maxBytes / 1024 / 1024)} MB.`;
  const magic = Buffer.from(head.subarray(0, 5)).toString("latin1");
  if (magic !== "%PDF-") return "File is not a valid PDF (missing %PDF- header).";
  return null;
}

export function slugify(title: string): string {
  return (
    title
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "") || "doc"
  );
}
