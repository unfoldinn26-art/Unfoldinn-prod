'use strict';

// Set deterministic test environment before loading backend modules
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-unit-tests-only-32chars!';
process.env.CRON_SECRET = process.env.CRON_SECRET || 'test-cron-secret-value-123456';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@localhost:5432/unfoldinn_test';
process.env.DIRECT_URL = process.env.DIRECT_URL || 'postgresql://test:test@localhost:5432/unfoldinn_test';
process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = 'test-google-token-encryption-key-32bytes!';
process.env.SESSION_SUMMARY_ENCRYPTION_KEY = 'test-session-summary-encryption-key-32b!';
process.env.BACKUP_AES256_KEY_V1 = 'test-backup-passphrase-that-is-not-32-bytes';
process.env.BACKUP_MANIFEST_HMAC_KEY = 'test-backup-manifest-hmac-secret-key';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const BACKEND_DIR = path.resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// 1. Module-load smoke tests across all routes, services, middleware, utils
// ---------------------------------------------------------------------------
test('all backend modules load cleanly without syntax or missing-import errors', () => {
  const dirs = ['config', 'middleware', 'utils', 'services', 'routes'];
  const loaded = [];
  for (const dir of dirs) {
    const fullDir = path.join(BACKEND_DIR, dir);
    for (const file of fs.readdirSync(fullDir)) {
      if (!file.endsWith('.js')) continue;
      const modPath = path.join(fullDir, file);
      const mod = require(modPath);
      assert.ok(mod !== undefined, `Expected module to export something: ${dir}/${file}`);
      loaded.push(`${dir}/${file}`);
    }
  }
  assert.ok(loaded.length >= 25, `Expected at least 25 backend modules, loaded ${loaded.length}`);
});

// ---------------------------------------------------------------------------
// 2. Prisma & HTTP Error Handler Mapping
// ---------------------------------------------------------------------------
test('errorHandler maps Prisma errors, CORS 403, payload 413, and redacts 500s in production', () => {
  const errorHandler = require('../middleware/errorHandler');

  function runHandler(err, env = 'production') {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = env;
    let statusCode = 200;
    let body = null;
    const req = { requestId: 'req_test_123', method: 'POST', originalUrl: '/api/test' };
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(payload) {
        body = payload;
        return this;
      }
    };
    try {
      errorHandler(err, req, res, () => {});
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
    return { statusCode, body };
  }

  const p2002 = runHandler({ code: 'P2002', meta: { target: ['email'] }, message: 'Unique constraint' });
  assert.equal(p2002.statusCode, 409);
  assert.equal(p2002.body.requestId, 'req_test_123');

  const p2025 = runHandler({ code: 'P2025', message: 'Record not found' });
  assert.equal(p2025.statusCode, 404);

  const p2003 = runHandler({ code: 'P2003', message: 'FK violation' });
  assert.equal(p2003.statusCode, 409);

  const p2023 = runHandler({ code: 'P2023', message: 'Malformed UUID' });
  assert.equal(p2023.statusCode, 400);

  const valErr = runHandler({ name: 'PrismaClientValidationError', message: 'Invalid field' });
  assert.equal(valErr.statusCode, 400);

  const corsErr = runHandler({ code: 'CORS_ORIGIN_DENIED', statusCode: 403, message: 'Not allowed by CORS' });
  assert.equal(corsErr.statusCode, 403);

  const tooLarge = runHandler({ type: 'entity.too.large', status: 413, message: 'request entity too large' });
  assert.equal(tooLarge.statusCode, 413);

  const internalProd = runHandler(new Error('Sensitive DB stack detail'), 'production');
  assert.equal(internalProd.statusCode, 500);
  assert.equal(internalProd.body.error, 'Internal server error.');
  assert.ok(!JSON.stringify(internalProd.body).includes('Sensitive DB stack detail'));
});

// ---------------------------------------------------------------------------
// 3. Google Meet Service: computeSessionWindow, AES-GCM, OAuth redirect allowlist
// ---------------------------------------------------------------------------
test('googleMeetService computeSessionWindow returns canonical fields, encrypts secrets, and validates OAuth redirects', () => {
  const {
    computeSessionWindow,
    resolveRedirectUri,
    encryptSecret,
    decryptSecret
  } = require('../services/googleMeetService');

  const win = computeSessionWindow({
    preferredDate: '2026-11-15',
    preferredTime: '11:00 AM',
    duration: 45,
    timezone: 'Asia/Kolkata'
  });
  assert.ok(win.start instanceof Date);
  assert.ok(win.end instanceof Date);
  assert.ok(win.startDate instanceof Date);
  assert.ok(win.endDate instanceof Date);
  assert.equal(typeof win.startIso, 'string');
  assert.equal(typeof win.endIso, 'string');
  assert.equal(win.durationMinutes, 45);
  assert.equal(win.end.getTime() - win.start.getTime(), 45 * 60 * 1000);

  // AES-256-GCM secret round-trip
  const ciphertext = encryptSecret('oauth-refresh-token-xyz');
  assert.notEqual(ciphertext, 'oauth-refresh-token-xyz');
  assert.equal(decryptSecret(ciphertext), 'oauth-refresh-token-xyz');

  // OAuth redirect allowlist
  const allowed = resolveRedirectUri('https://www.unfoldinn.com/api/admin/google/callback');
  assert.equal(allowed, 'https://www.unfoldinn.com/api/admin/google/callback');

  const evil = resolveRedirectUri('https://evil.example.com/steal-code');
  assert.ok(!evil.includes('evil.example.com'), 'Must reject untrusted redirect URI host');
});

// ---------------------------------------------------------------------------
// 4. Session Summary AES-256-GCM Encryption
// ---------------------------------------------------------------------------
test('sessionSummaryService encrypts and decrypts rawSourceText with enc:v1 prefix', () => {
  const { encryptRawSourceText, decryptRawSourceText } = require('../services/sessionSummaryService');

  const plaintext = 'Confidential mentoring transcript notes for student career guidance.';
  const encrypted = encryptRawSourceText(plaintext);
  assert.ok(encrypted.startsWith('enc:v1:'));
  assert.ok(!encrypted.includes('Confidential'));
  assert.equal(decryptRawSourceText(encrypted), plaintext);

  // Legacy plaintext passthrough
  assert.equal(decryptRawSourceText('legacy plain text'), 'legacy plain text');
  assert.equal(decryptRawSourceText(''), '');
});

// ---------------------------------------------------------------------------
// 5. R2 Storage Validation (Magic bytes, path traversal, private bucket isolation)
// ---------------------------------------------------------------------------
test('r2Storage verifies magic bytes, sanitizes traversal folders, and isolates private buckets', () => {
  const {
    verifyMagicBytes,
    sanitizeFolderPath,
    resolveBucketForVisibility
  } = require('../services/r2Storage');

  // Spoofed PNG (HTML bytes)
  assert.equal(verifyMagicBytes(Buffer.from('<html><script>alert(1)</script></html>'), 'image/png'), false);
  // Real PNG header
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  assert.equal(verifyMagicBytes(pngHeader, 'image/png'), true);
  // Real JPEG header
  assert.equal(verifyMagicBytes(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg'), true);
  // Real PDF header
  assert.equal(verifyMagicBytes(Buffer.from('%PDF-1.7\n'), 'application/pdf'), true);

  // Path traversal sanitization
  assert.equal(sanitizeFolderPath('../../etc/passwd'), 'etc/passwd');
  assert.equal(sanitizeFolderPath('avatars/../private'), 'avatars/private');

  // Private bucket isolation
  const prevPublic = process.env.R2_BUCKET_NAME;
  const prevPrivate = process.env.R2_PRIVATE_BUCKET_NAME;
  try {
    process.env.R2_BUCKET_NAME = 'public-bucket';
    process.env.R2_PRIVATE_BUCKET_NAME = 'private-bucket';
    assert.equal(resolveBucketForVisibility('PUBLIC'), 'public-bucket');
    assert.equal(resolveBucketForVisibility('PRIVATE'), 'private-bucket');
  } finally {
    if (prevPublic === undefined) delete process.env.R2_BUCKET_NAME;
    else process.env.R2_BUCKET_NAME = prevPublic;
    if (prevPrivate === undefined) delete process.env.R2_PRIVATE_BUCKET_NAME;
    else process.env.R2_PRIVATE_BUCKET_NAME = prevPrivate;
  }
});

// ---------------------------------------------------------------------------
// 6. Redis Rate-Limiter Keys
// ---------------------------------------------------------------------------
test('RedisKeys.rateLimit incorporates both prefix and IP without collisions', () => {
  const { RedisKeys } = require('../config/redis');

  const k1 = RedisKeys.rateLimit('auth', '203.0.113.10');
  const k2 = RedisKeys.rateLimit('payment', '203.0.113.10');
  const k3 = RedisKeys.rateLimit('auth', '203.0.113.11');
  assert.notEqual(k1, k2);
  assert.notEqual(k1, k3);
  assert.ok(k1.includes('auth'));
  assert.ok(k1.includes('203.0.113.10'));
});

// ---------------------------------------------------------------------------
// 7. Cron Auth Guard
// ---------------------------------------------------------------------------
test('requireCronAuth blocks missing or invalid tokens and allows exact CRON_SECRET', () => {
  const { requireCronAuth } = require('../routes/cron');

  let calledNext = false;
  let statusCode = 200;
  const makeRes = () => ({
    status(c) {
      statusCode = c;
      return this;
    },
    json() {
      return this;
    }
  });

  // Missing header
  requireCronAuth({ headers: {} }, makeRes(), () => {
    calledNext = true;
  });
  assert.equal(calledNext, false);
  assert.equal(statusCode, 401);

  // Wrong secret
  statusCode = 200;
  requireCronAuth({ headers: { authorization: 'Bearer wrong-secret' } }, makeRes(), () => {
    calledNext = true;
  });
  assert.equal(calledNext, false);
  assert.equal(statusCode, 401);

  // Valid secret
  statusCode = 200;
  requireCronAuth({ headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }, makeRes(), () => {
    calledNext = true;
  });
  assert.equal(calledNext, true);
});

// ---------------------------------------------------------------------------
// 8. Payment Security: Webhook Timestamp Replay & Expiring Slot Update JWT
// ---------------------------------------------------------------------------
test('payment webhook timestamp validation handles sec, ms, stale, and non-numeric values', () => {
  const crypto = require('crypto');
  const { isWebhookTimestampValid, issueSlotUpdateToken, verifySlotUpdateToken } = require('../routes/payment');

  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  assert.equal(isWebhookTimestampValid(String(nowMs)), true);
  assert.equal(isWebhookTimestampValid(String(nowSec)), true);
  assert.equal(isWebhookTimestampValid(String(nowMs - 20 * 60 * 1000)), false);
  assert.equal(isWebhookTimestampValid(String(nowSec - 20 * 60)), false);
  assert.equal(isWebhookTimestampValid('not-a-timestamp'), false);
  assert.equal(isWebhookTimestampValid(''), false);
  assert.equal(isWebhookTimestampValid(null), false);

  // Expiring slot update JWT bound to stored hash
  const token = issueSlotUpdateToken('booking-uuid-123');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  assert.equal(verifySlotUpdateToken(token, { id: 'booking-uuid-123', slotUpdateTokenHash: hash }), true);
  assert.equal(verifySlotUpdateToken(token, { id: 'booking-uuid-999', slotUpdateTokenHash: hash }), false);
  assert.equal(verifySlotUpdateToken('invalid.jwt.token', { id: 'booking-uuid-123', slotUpdateTokenHash: hash }), false);
});

// ---------------------------------------------------------------------------
// 9. Slot Lock: IST Window & Midnight Wraparound + Mentor Availability
// ---------------------------------------------------------------------------
test('slotLockService handles IST slot window, midnight wraparound, and mentor slot checks', () => {
  const { parseSlotWindow, normalizeSlotLabel, isSlotAllowedByMentor } = require('../services/slotLockService');

  const lateSlot = parseSlotWindow({ preferredDate: '2026-11-15', preferredTime: '11:30 PM', duration: 45 });
  assert.ok(lateSlot.endDate.getTime() > lateSlot.startDate.getTime());
  assert.equal(lateSlot.endDate.getTime() - lateSlot.startDate.getTime(), 45 * 60 * 1000);

  assert.equal(normalizeSlotLabel(' 10:00 AM '), '10:00 am');
  assert.equal(normalizeSlotLabel(' 05:30  PM '), '05:30 pm');

  const morningSlot = parseSlotWindow({ preferredDate: '2026-11-15', preferredTime: '10:00 AM', duration: 45 });
  const mentor = {
    isAcceptingBookings: true,
    timeOffs: [],
    availabilities: [
      { dayOfWeek: 0, isActive: true, startTime: '09:00', endTime: '18:00', slotLabels: ['10:00 AM', '11:00 AM'] }
    ]
  };
  assert.equal(isSlotAllowedByMentor(mentor, morningSlot, '10:00 AM'), true);
  assert.equal(isSlotAllowedByMentor(mentor, lateSlot, '11:30 PM'), false);
});

// ---------------------------------------------------------------------------
// 10. DR Backup AES-256 Key Derivation
// ---------------------------------------------------------------------------
test('drBackupWorker deriveAes256Key always returns a 32-byte key buffer', () => {
  const { deriveAes256Key } = require('../scripts/drBackupWorker');

  const k1 = deriveAes256Key('short-passphrase');
  assert.ok(Buffer.isBuffer(k1));
  assert.equal(k1.length, 32);

  const hex64 = 'a'.repeat(64);
  const k2 = deriveAes256Key(hex64);
  assert.equal(k2.length, 32);
  assert.equal(k2.toString('hex'), hex64);
});

// ---------------------------------------------------------------------------
// 11. Shared Validators & Sanitizers
// ---------------------------------------------------------------------------
test('validators block XSS URLs, sanitize HTML, parse strict numbers/dates, and strip internal booking fields', () => {
  const {
    isSafeHttpUrl,
    isSafeUrlOrRelativePath,
    sanitizeHtmlContent,
    parsePagination,
    parseStrictInt,
    parseStrictNumber,
    parseValidDate,
    sanitizeBookingForStudent
  } = require('../utils/validators');

  assert.equal(isSafeHttpUrl('https://unfoldinn.com/path'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('//evil.com'), false);

  assert.equal(isSafeUrlOrRelativePath('/dashboard?tab=1'), true);
  assert.equal(isSafeUrlOrRelativePath('https://unfoldinn.com'), true);
  assert.equal(isSafeUrlOrRelativePath('//evil.com/phish'), false);
  assert.equal(isSafeUrlOrRelativePath('javascript:alert(1)'), false);

  const cleaned = sanitizeHtmlContent('<p>Hello</p><script>alert(1)</script><img src=x onerror="evil()"><img/onerror=alert(1) src=x><a href="&#106;avascript:alert(1)">click</a>');
  assert.ok(cleaned.includes('<p>Hello</p>'));
  assert.ok(!cleaned.toLowerCase().includes('<script'));
  assert.ok(!cleaned.toLowerCase().includes('onerror'));
  assert.ok(!cleaned.toLowerCase().includes('javascript:'));

  const { sanitizeUser } = require('../utils/prismaCompat');
  const rewritten = sanitizeUser({ id: 'u1', passwordHash: 'secret', avatar: 'r2-private://avatars/private/u1.webp', avatarAssetId: 'asset-9' });
  assert.equal(rewritten.passwordHash, undefined);
  assert.equal(rewritten.avatar, '/api/proxy/auth/avatar/me?v=asset-9');

  assert.deepEqual(parsePagination({ page: '2', limit: '25' }), { page: 2, limit: 25, skip: 25 });
  assert.equal(parsePagination({ page: '-5', limit: '9999' }, { maxLimit: 100 }).limit, 100);

  assert.equal(parseStrictInt('42', { min: 1, max: 100 }), 42);
  assert.equal(parseStrictInt('42.5'), null);
  assert.equal(parseStrictInt('abc'), null);

  assert.equal(parseStrictNumber('99.5', { min: 0 }), 99.5);
  assert.equal(parseStrictNumber('NaN'), null);
  assert.equal(parseStrictNumber('-1', { min: 0 }), null);

  assert.ok(parseValidDate('2026-11-15T10:00:00Z') instanceof Date);
  assert.equal(parseValidDate('not-a-date'), null);

  const safeBooking = sanitizeBookingForStudent({
    id: 'b1',
    topic: 'Career',
    notes: 'PRIVATE MENTOR NOTE',
    slotUpdateTokenHash: 'secret-hash',
    calendarLastError: 'internal google error'
  });
  assert.equal(safeBooking.topic, 'Career');
  assert.equal(safeBooking.notes, undefined);
  assert.equal(safeBooking.slotUpdateTokenHash, undefined);
  assert.equal(safeBooking.calendarLastError, undefined);
});

// ---------------------------------------------------------------------------
// 12. Bloom Filter Pass-Through
// ---------------------------------------------------------------------------
test('bloomFilter exports preserve API without cold-start DB scans', async () => {
  const { ensureBloomWarmed, mightExistEmail, addEmailToBloom } = require('../utils/bloomFilter');

  await ensureBloomWarmed();
  addEmailToBloom('student@example.com');
  assert.equal(await mightExistEmail('student@example.com'), true);
  assert.equal(await mightExistEmail('unknown@example.com'), true);
});
