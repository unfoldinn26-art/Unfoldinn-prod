export const IST_TIMEZONE = 'Asia/Kolkata';

export const STANDARD_TIME_SLOTS = [
  '10:00 AM – 10:45 AM (Morning)',
  '11:00 AM – 11:45 AM (Late Morning)',
  '02:00 PM – 02:45 PM (Afternoon)',
  '03:30 PM – 04:15 PM (Late Afternoon)',
  '05:00 PM – 05:45 PM (Evening)',
  '06:15 PM – 07:00 PM (Evening)',
  '07:30 PM – 08:15 PM (Night)'
];

/**
 * Convert any Date or date string into a YYYY-MM-DD string in IST (Asia/Kolkata).
 * Preserves bare YYYY-MM-DD strings as-is to avoid UTC off-by-one shifts.
 */
export function toIstDateIso(dateInput = new Date()) {
  if (!dateInput) return '';
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(d);

  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return y && m && day ? `${y}-${m}-${day}` : '';
}

/**
 * Current calendar date in India Standard Time (YYYY-MM-DD).
 */
export function getIstTodayIso() {
  return toIstDateIso(new Date());
}

/**
 * Add calendar days to a YYYY-MM-DD string using noon UTC to avoid DST/timezone drift.
 */
export function addDaysToIsoDate(isoDate, days) {
  const match = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
  dt.setUTCDate(dt.getUTCDate() + days);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Format a YYYY-MM-DD date string for clean display (e.g. "Sun, 27 Dec 2026").
 */
export function formatIstDateDisplay(isoDate, options = {}) {
  const iso = toIstDateIso(isoDate);
  if (!iso) return '';
  const dt = new Date(`${iso}T12:00:00+05:30`);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    weekday: options.weekday || 'short',
    day: 'numeric',
    month: options.month || 'short',
    ...(options.includeYear ? { year: 'numeric' } : {})
  }).format(dt);
}

/**
 * Build an array of upcoming IST calendar days for the Apple-style date strip.
 */
export function getUpcomingIstDays(count = 14) {
  const todayIso = getIstTodayIso();
  const tomorrowIso = addDaysToIsoDate(todayIso, 1);
  const days = [];

  for (let i = 0; i < count; i += 1) {
    const iso = addDaysToIsoDate(todayIso, i);
    const dt = new Date(`${iso}T12:00:00+05:30`);
    const weekdayShort = new Intl.DateTimeFormat('en-US', {
      timeZone: IST_TIMEZONE,
      weekday: 'short'
    }).format(dt);
    const monthShort = new Intl.DateTimeFormat('en-US', {
      timeZone: IST_TIMEZONE,
      month: 'short'
    }).format(dt);
    const dayNum = iso.slice(8, 10).replace(/^0/, '');

    days.push({
      iso,
      weekdayShort,
      dayNum,
      monthShort,
      isToday: iso === todayIso,
      isTomorrow: iso === tomorrowIso,
      fullLabel: formatIstDateDisplay(iso, { weekday: 'long', month: 'long', includeYear: true })
    });
  }

  return days;
}

/**
 * Format any date or timestamp as a short IST calendar date (e.g. "27 Dec 2026").
 */
export function formatIstDate(value, fallback = '—') {
  if (!value) return fallback;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return fallback;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  }).format(d);
}

/**
 * Format any date or timestamp as a short IST date + time (e.g. "27 Dec, 08:21 pm").
 */
export function formatIstDateTime(value, fallback = '') {
  if (!value) return fallback;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return fallback;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  }).format(d);
}
