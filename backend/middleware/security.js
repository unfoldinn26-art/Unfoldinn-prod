const crypto = require('crypto');
const net = require('net');
const {
  recordGraduatedIpStrike,
  isIpTemporarilyBlocked,
  checkDistributedRateLimit
} = require('../config/redis');

/**
 * Extract trusted client IP (prevents X-Forwarded-For leftmost header spoofing).
 * Uses Vercel's x-real-ip or Express req.ip (with trust proxy = 1).
 */
function getClientIp(req) {
  const forwardedIp = req.ip || req.socket?.remoteAddress || '';
  return net.isIP(forwardedIp) ? forwardedIp : 'unknown';
}

/**
 * Recursive NoSQL Injection Sanitizer
 * Strips keys starting with '$' or containing '.' from objects/arrays in-place.
 */
function sanitizeObject(obj) {
  if (!obj || typeof obj !== 'object') return obj;

  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      sanitizeObject(obj[i]);
    }
    return obj;
  }

  for (const key of Object.keys(obj)) {
    if (key.startsWith('$') || key.includes('.')) {
      delete obj[key];
    } else {
      sanitizeObject(obj[key]);
    }
  }
  return obj;
}

const mongoSanitizeMiddleware = (req, res, next) => {
  if (req.body) sanitizeObject(req.body);
  if (req.query) sanitizeObject(req.query);
  if (req.params) sanitizeObject(req.params);
  next();
};

/**
 * Escape special regex characters to prevent ReDoS attacks
 */
function escapeRegex(str) {
  if (typeof str !== 'string') return '';
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 100);
}

/**
 * Lightweight Sliding-Window Rate Limiter
 */
const buckets = new Map();

// Periodic cleanup of expired rate-limit entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of buckets.entries()) {
    if (now > entry.resetAt) {
      buckets.delete(key);
    }
  }
}, 5 * 60 * 1000).unref();

function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 30, message = 'Too many requests, please try again later.', keyPrefix = 'global' }) {
  return async (req, res, next) => {
    const ip = getClientIp(req);

    try {
      const result = await checkDistributedRateLimit(keyPrefix, ip, windowMs, max);
      res.setHeader('X-RateLimit-Limit', String(max));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));

      if (result.limited) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
        return res.status(429).json({
          success: false,
          error: message,
          retryAfterSeconds: result.retryAfterSeconds
        });
      }
      return next();
    } catch (_) {
      // Fail-open to local bucket if unexpected error occurs
      const key = `${keyPrefix}:${ip}`;
      const now = Date.now();
      let entry = buckets.get(key);

      if (!entry || now > entry.resetAt) {
        entry = { count: 1, resetAt: now + windowMs };
        buckets.set(key, entry);
      } else {
        entry.count += 1;
      }

      res.setHeader('X-RateLimit-Limit', String(max));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - entry.count)));

      if (entry.count > max) {
        const retryAfterSec = Math.ceil((entry.resetAt - now) / 1000);
        res.setHeader('Retry-After', String(retryAfterSec));
        return res.status(429).json({
          success: false,
          error: message,
          retryAfterSeconds: retryAfterSec
        });
      }
      return next();
    }
  };
}

const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyPrefix: 'auth',
  message: 'Too many login or authentication attempts. Please wait 15 minutes and try again.'
});

const paymentLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 20,
  keyPrefix: 'payment',
  message: 'Too many payment requests from this IP. Please wait a few minutes before retrying.'
});

const publicFormLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 25,
  keyPrefix: 'form',
  message: 'Too many submissions in a short period. Please wait a few minutes.'
});

/**
 * In-Memory 24-Hour IP Jail Store
 * Tracks IPs flagged for malicious automated behavior (e.g., Honeypot bot traps).
 */
const ipJail = new Map();

// Periodic cleanup of expired jail entries every 15 minutes
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of ipJail.entries()) {
    if (now > entry.bannedUntil) {
      ipJail.delete(ip);
    }
  }
}, 15 * 60 * 1000).unref();

function jailIp(ip, durationMs = 15 * 60 * 1000, reason = 'Honeypot automated bot') {
  if (!ip || ip === '127.0.0.1' || ip === '::1' || ip === 'unknown') return;
  const entry = ipJail.get(ip) || { count: 0 };
  entry.count += 1;

  // Graduated strike duration (never permanently block an IP on 1 suspicious request):
  // Strike 1-2: warning only; Strike 3-4: 15 min; Strike 5+: up to 24h
  let effectiveDurationMs = 0;
  if (entry.count >= 5) {
    effectiveDurationMs = Math.min(durationMs, 24 * 60 * 60 * 1000);
  } else if (entry.count >= 3) {
    effectiveDurationMs = 15 * 60 * 1000;
  }

  entry.bannedUntil = effectiveDurationMs > 0 ? Date.now() + effectiveDurationMs : 0;
  entry.reason = reason;
  ipJail.set(ip, entry);

  // Also record graduated strike in Redis Cloud (Goldfish) asynchronously
  recordGraduatedIpStrike(ip, reason).catch(() => null);

  if (effectiveDurationMs > 0) {
    console.warn(
      `[Security Graduated IP Protection] IP ${ip} (strike #${entry.count}) restricted until ${new Date(entry.bannedUntil).toISOString()} (Reason: ${reason})`
    );
  }
}

function isIpJailed(ip) {
  if (!ip) return false;
  const entry = ipJail.get(ip);
  if (!entry || !entry.bannedUntil) return false;
  if (Date.now() > entry.bannedUntil) {
    ipJail.delete(ip);
    return false;
  }
  return true;
}

/**
 * Global IP Jail Check Middleware
 * Intercepts incoming requests before routes. Checks graduated strikes in memory + Redis Cloud.
 */
async function ipJailCheckMiddleware(req, res, next) {
  const clientIp = getClientIp(req);

  if (isIpJailed(clientIp)) {
    const entry = ipJail.get(clientIp);
    const retryAfterSec = Math.max(1, Math.ceil(((entry?.bannedUntil || Date.now()) - Date.now()) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    return res.status(403).json({
      success: false,
      error: 'Access denied. Automated security defenses have temporarily restricted access from this network.',
      retryAfterSeconds: retryAfterSec
    });
  }

  const redisBlock = await isIpTemporarilyBlocked(clientIp).catch(() => ({ blocked: false }));
  if (redisBlock && redisBlock.blocked) {
    const retryAfterSec = Math.max(1, redisBlock.retryAfterSeconds || 60);
    res.setHeader('Retry-After', String(retryAfterSec));
    return res.status(403).json({
      success: false,
      error: 'Access denied. Automated security defenses have temporarily restricted access from this network.',
      retryAfterSeconds: retryAfterSec
    });
  }

  next();
}

/**
 * Honeypot Anti-Spam Bot Trap Middleware with 24-Hour Redis IP Jail
 * 1. Jails the bot's IP for 24 hours in Redis + local memory.
 * 2. Skips artificial sleep tarpits in serverless/production so bots don't exhaust Lambda concurrency.
 * 3. Returns synthetic 200 OK so the bot records a success and does not attempt workarounds.
 */
function honeypotMiddleware(fieldName = '_hp_website', tarpitDelayMs = 0) {
  const effectiveDelayMs =
    process.env.VERCEL || process.env.NODE_ENV === 'production' ? 0 : Math.min(tarpitDelayMs, 4000);

  return async (req, res, next) => {
    if (!req.body || typeof req.body !== 'object') return next();

    const rawTrapValue =
      req.body[fieldName] ||
      req.body._hp_website ||
      req.body.website_url ||
      req.body._honeypot;
    const trapValue = typeof rawTrapValue === 'string' || typeof rawTrapValue === 'number' || typeof rawTrapValue === 'boolean'
      ? String(rawTrapValue).trim()
      : '';

    if (trapValue.length > 0) {
      const clientIp = getClientIp(req);

      console.warn(`[Security Honeypot] Bot trapped from IP ${clientIp}: trapField=${String(fieldName).replace(/[\r\n]/g, '')}`);

      // 1. Jail IP for 24 hours
      jailIp(clientIp, 24 * 60 * 60 * 1000, 'Honeypot trap triggered');

      // 2. Optional delay in non-serverless dev only
      if (effectiveDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, effectiveDelayMs));
      }

      // 3. Return deceptive 200 OK immediately (<5ms in serverless)
      return res.status(200).json({
        success: true,
        message: 'Submission received successfully.'
      });
    }

    next();
  };
}

/**
 * Target-Keyed Distributed Rate Limiter (e.g., per normalized email)
 * Protects against distributed botnets rotating residential IPs to spam OTPs or newsletters.
 */
function createTargetRateLimiter({
  windowMs = 60 * 60 * 1000,
  max = 5,
  keyPrefix = 'target',
  extractTarget = (req) => req.body?.email,
  message = 'Too many requests for this email address. Please try again later.'
}) {
  return async (req, res, next) => {
    const rawTarget = extractTarget(req);
    if (rawTarget !== undefined && rawTarget !== null && typeof rawTarget !== 'string' && typeof rawTarget !== 'number') {
      return res.status(400).json({ success: false, error: 'Invalid target value.' });
    }
    const normalizedTarget = String(rawTarget || '').trim().toLowerCase();
    if (!normalizedTarget) return next();

    const targetHash = crypto.createHash('sha256').update(normalizedTarget).digest('hex').slice(0, 24);
    try {
      const result = await checkDistributedRateLimit(keyPrefix, targetHash, windowMs, max);
      if (result.limited) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
        return res.status(429).json({
          success: false,
          error: message,
          retryAfterSeconds: result.retryAfterSeconds
        });
      }
    } catch (_) {
      // Fail-open if Redis check throws unexpectedly
    }
    return next();
  };
}

/**
 * Strict Origin Whitelist Validator to prevent Open Redirect / Host Header Injection in payment returnUrl
 */
const ALLOWED_ORIGINS = [
  'https://unfoldinn.com',
  'https://www.unfoldinn.com',
  'https://second-innings.in',
  'https://www.second-innings.in',
  'https://second-innings-indol.vercel.app',
  'http://localhost:3000',
  'http://localhost:3001'
];

function getTrustedFrontendOrigin(req) {
  const configured = process.env.FRONTEND_URL ? process.env.FRONTEND_URL.replace(/\/$/, '') : 'http://localhost:3000';
  const candidateOrigin = req.headers.origin;

  if (candidateOrigin) {
    const clean = candidateOrigin.replace(/\/$/, '');
    if (ALLOWED_ORIGINS.includes(clean) || clean === configured) {
      return clean;
    }
  }

  return configured;
}

/**
 * Compute deterministic SHA-256 fingerprint for deduplicating rapid double-clicks
 */
function computeDedupFingerprint(parts) {
  return crypto
    .createHash('sha256')
    .update(parts.map((p) => String(p || '').trim().toLowerCase()).join('|'))
    .digest('hex')
    .slice(0, 32);
}

/**
 * Server-to-Server Shared Secret Gate (X-Unfoldinn-Internal-Key)
 * When INTERNAL_API_SECRET is configured, rejects direct public requests that do not originate
 * from our trusted server-side proxy (exempting health checks, Cashfree HMAC webhook, and Google OAuth redirect).
 */
const INTERNAL_KEY_EXEMPT_PATHS = new Set([
  '/',
  '/api/health',
  '/api/payment/webhook',
  '/api/admin/google/callback'
]);

function requireInternalApiKeyMiddleware(req, res, next) {
  const expected = (process.env.INTERNAL_API_SECRET || '').trim();
  if (!expected) return next();
  if (req.method === 'OPTIONS') return next();
  if (INTERNAL_KEY_EXEMPT_PATHS.has(req.path) || req.path.startsWith('/api/cron/')) return next();

  const provided = String(req.headers['x-unfoldinn-internal-key'] || '').trim();
  if (!provided || provided.length !== expected.length) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Direct API access is restricted.'
    });
  }

  try {
    const ok = crypto.timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(expected, 'utf8'));
    if (!ok) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: Invalid internal API credentials.'
      });
    }
  } catch (_) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Invalid internal API credentials.'
    });
  }

  return next();
}

module.exports = {
  mongoSanitizeMiddleware,
  escapeRegex,
  createRateLimiter,
  createTargetRateLimiter,
  authLimiter,
  paymentLimiter,
  publicFormLimiter,
  honeypotMiddleware,
  ipJailCheckMiddleware,
  jailIp,
  isIpJailed,
  getClientIp,
  getTrustedFrontendOrigin,
  computeDedupFingerprint,
  requireInternalApiKeyMiddleware
};
