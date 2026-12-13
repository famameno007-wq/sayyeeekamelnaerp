/**
 * Input, URL, and Spreadsheet export sanitization helpers.
 * Pure TypeScript functions shared across UI rendering and Excel export pipelines.
 */

const FORMULA_TRIGGER_PREFIX_RE = /^[\s\u00A0]*[=+\-@\t\r]/;

/**
 * Validates that a URL is either an internal relative asset path (starting with single '/')
 * or an http:/https: URL, blocking javascript:, data:, vbscript:, or protocol-relative URLs.
 */
export function sanitizeSafeUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Allow safe internal relative paths such as /assets/... (block protocol-relative //)
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Neutralizes spreadsheet formula injection (CSV/XLSX cells starting with =, +, -, @, tab, CR)
 * while preserving real finite numeric values and booleans for Excel arithmetic.
 */
export function sanitizeSpreadsheetCell(val: unknown): string | number | boolean {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : 0;
  }
  if (typeof val === 'boolean') {
    return val;
  }
  const str = String(val);
  if (!str) return '';
  if (FORMULA_TRIGGER_PREFIX_RE.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Sanitizes all cell values in an array of flat Excel export row objects.
 */
export function sanitizeExcelRows<T extends Record<string, any>>(rows: T[]): T[] {
  return rows.map((row) => {
    const clean: Record<string, any> = {};
    for (const [key, value] of Object.entries(row)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      clean[key] = sanitizeSpreadsheetCell(value);
    }
    return clean as T;
  });
}

/**
 * Inspects leading magic bytes of an uploaded image buffer to verify it is genuinely
 * PNG, JPEG, or WEBP (preventing disguised HTML/SVG/script uploads).
 */
export function detectRasterImageMimeFromBytes(
  bytes: Uint8Array
): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (bytes.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Normalizes audit_logs.details values (which may be a plain string or a JSONB object/array)
 * into a readable plain-text string so JSX never throws React Error #31.
 */
export function formatAuditDetailsText(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) {
    return val.map((item) => formatAuditDetailsText(item)).filter(Boolean).join(', ');
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.message === 'string') return obj.message;
    if (typeof obj.details === 'string') return obj.details;
    if (typeof obj.summary === 'string') return obj.summary;
    if (typeof obj.text === 'string') return obj.text;
    try {
      return JSON.stringify(obj);
    } catch {
      return '';
    }
  }
  return String(val);
}

