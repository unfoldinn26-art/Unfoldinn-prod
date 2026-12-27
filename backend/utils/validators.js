const { toApiResponse } = require('../config/prisma');

/**
 * Validate that a URL is strictly http:// or https:// (rejects javascript:, data:, protocol-relative //).
 */
function isSafeHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('//')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch (_) {
    return false;
  }
}

/**
 * Validate that a URL is either a safe http(s) URL or a safe relative path (starting with `/` but NOT `//`).
 */
function isSafeUrlOrRelativePath(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//') && !/[\r\n\t]/.test(trimmed);
  }
  return isSafeHttpUrl(trimmed);
}

/**
 * Defense-in-depth HTML sanitizer for CMS content (strips scripts, iframes, objects, event handlers, javascript: URIs).
 */
function sanitizeHtmlContent(rawHtml) {
  if (typeof rawHtml !== 'string') return '';
  return rawHtml
    // Remove dangerous tags and their contents
    .replace(/<(script|iframe|object|embed|form|style|meta|link|base)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed|form|style|meta|link|base)\b[^>]*\/?>/gi, '')
    // Remove inline event handler attributes (onclick=, onerror=, onload=, etc.)
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // Neutralize javascript:, vbscript:, data:text/html in href/src/action/xlink:href
    .replace(
      /\b(href|src|action|formaction|xlink:href)\s*=\s*(?:"\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^']*'|(?:javascript|vbscript|data\s*:\s*text\/html)[^\s>]*)/gi,
      '$1="#"'
    );
}

/**
 * Parse safe integer pagination parameters from req.query.
 */
function parsePagination(query = {}, { defaultLimit = 50, maxLimit = 250 } = {}) {
  const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
  const rawLimit = Number.parseInt(String(query.limit ?? String(defaultLimit)), 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(maxLimit, rawLimit)) : defaultLimit;
  const skip = (page - 1) * limit;
  return { page, limit, skip };
}

/**
 * Parse a strict integer within [min, max]. Returns null if invalid (rejects floats like 17.5 or NaN).
 */
function parseStrictInt(value, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'boolean') return null;
  const num = Number(value);
  if (!Number.isInteger(num)) return null;
  if (num < min || num > max) return null;
  return num;
}

/**
 * Parse a valid finite positive number within [min, max].
 */
function parseStrictNumber(value, { min = -Infinity, max = Infinity } = {}) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'boolean') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  if (num < min || num > max) return null;
  return num;
}

/**
 * Parse a valid Date object (rejects Invalid Date).
 */
function parseValidDate(value) {
  if (value === undefined || value === null || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Strip sensitive internal mentor/system fields from a Booking before returning to students/public APIs.
 */
function sanitizeBookingForStudent(booking) {
  if (!booking) return null;
  const formatted = toApiResponse(booking);
  delete formatted.notes;
  delete formatted.slotUpdateTokenHash;
  delete formatted.calendarLastError;
  return formatted;
}

module.exports = {
  isSafeHttpUrl,
  isSafeUrlOrRelativePath,
  sanitizeHtmlContent,
  parsePagination,
  parseStrictInt,
  parseStrictNumber,
  parseValidDate,
  sanitizeBookingForStudent
};
