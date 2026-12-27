/**
 * Validate redirect target so it is strictly a same-origin relative path
 * (blocks external URLs, protocol-relative //, backslashes, javascript:, and optional loops).
 */
export function safeNextPath(rawValue, fallback = '/book', disallowed = []) {
  if (!rawValue || typeof rawValue !== 'string') return fallback;
  const trimmed = rawValue.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return fallback;
  }
  if (/[\r\n\t]/.test(trimmed)) return fallback;
  try {
    const parsed = new URL(trimmed, 'https://unfoldinn.invalid');
    if (parsed.origin !== 'https://unfoldinn.invalid') return fallback;
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return fallback;
    if (disallowed.includes(parsed.pathname)) return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

/**
 * Neutralize spreadsheet formula injection and escape RFC 4180 CSV cells.
 */
export function escapeCsvCell(value) {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

/**
 * Check whether an action URL is a safe relative path or http(s) URL.
 */
export function isSafeActionUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//') && !trimmed.includes('\\') && !/[\r\n\t]/.test(trimmed);
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
