const express = require('express');
const crypto = require('crypto');
const dotenv = require('dotenv');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const { initRedis } = require('./config/redis');
const errorHandler = require('./middleware/errorHandler');
const { mongoSanitizeMiddleware, ipJailCheckMiddleware, requireInternalApiKeyMiddleware } = require('./middleware/security');
const { router: subscriptionsRouter } = require('./routes/subscriptions');

// Load environment variables
dotenv.config();

// Warm up Redis Cloud (Goldfish) asynchronously (non-blocking)
initRedis();

const app = express();

// Trust proxy for accurate IP rate limiting behind Render / Cloudflare / Vercel
app.set('trust proxy', 1);

// Security Middleware
app.use(
  helmet({
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' } // Allows Google OAuth popup window
  })
);

// CORS configuration - strict allowlist only (no wildcard Vercel preview hijack)
const envCorsOrigins = String(process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const allowedOrigins = Array.from(
  new Set(
    [
      'https://unfoldinn.com',
      'https://www.unfoldinn.com',
      'https://second-innings.in',
      'https://www.second-innings.in',
      'https://second-innings-indol.vercel.app',
      'http://localhost:3000',
      'http://localhost:3001',
      process.env.FRONTEND_URL ? process.env.FRONTEND_URL.replace(/\/+$/, '') : null,
      ...envCorsOrigins
    ].filter(Boolean)
  )
);

app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin) return callback(null, true);
      const normalized = String(origin).replace(/\/+$/, '');
      if (allowedOrigins.includes(normalized)) {
        return callback(null, true);
      }
      const corsErr = new Error('Not allowed by CORS');
      corsErr.statusCode = 403;
      corsErr.code = 'CORS_FORBIDDEN';
      return callback(corsErr);
    },
    credentials: true
  })
);

// Request-ID Correlation & Structured JSON Logging in Production
app.use((req, res, next) => {
  const rawReqId = String(req.headers['x-request-id'] || '').trim();
  const sanitizedReqId = rawReqId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const reqId = sanitizedReqId.length >= 8 ? sanitizedReqId : crypto.randomUUID();
  req.requestId = reqId;
  res.setHeader('X-Request-Id', reqId);

  if (process.env.NODE_ENV !== 'development') {
    const startHr = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startHr) / 1e6;
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
          requestId: reqId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Math.round(durationMs * 10) / 10
        })
      );
    });
  }
  next();
});

if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
}

// Allow larger base64 payloads strictly on media/avatar upload endpoints
app.use('/api/admin/media', express.json({ limit: '5mb' }));
app.use('/api/auth/avatar', express.json({ limit: '2mb' }));
app.use('/api/auth/onboarding', express.json({ limit: '2mb' }));

// Body Parser with Raw Body Capture (Required for cryptographic Cashfree Webhook HMAC-SHA256 verification)
app.use(
  express.json({
    limit: '350kb',
    verify: (req, res, buf) => {
      if (buf && buf.length) {
        req.rawBody = buf.toString('utf8');
      }
    }
  })
);

// Strip NoSQL injection operators ($gt, $ne, etc.) from body, query, and params
app.use(mongoSanitizeMiddleware);

// Intercept requests from IPs sentenced to the 24-Hour Security Jail
app.use(ipJailCheckMiddleware);

// Enforce server-to-server shared secret key (INTERNAL_API_SECRET)
app.use(requireInternalApiKeyMiddleware);

// Ensure newly introduced columns (e.g. users.appleId) exist in Neon on cold start
app.use(async (req, res, next) => {
  try {
    const { ensureRuntimeSchemaColumns } = require('./config/prisma');
    await ensureRuntimeSchemaColumns();
  } catch (_) {
    // Non-fatal: handled downstream if DB is unreachable
  }
  next();
});

// Health Check Route
app.get('/api/health', async (req, res) => {
  const { prisma } = require('./config/prisma');
  const { isRedisConnected } = require('./config/redis');
  let pgConnected = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    pgConnected = true;
  } catch (_) {
    pgConnected = false;
  }
  res.status(pgConnected ? 200 : 503).json({
    status: pgConnected ? 'ok' : 'degraded',
    architecture: 'elephant_neon_pg18_plus_goldfish_redis',
    postgres: pgConnected ? 'connected' : 'disconnected',
    redis: isRedisConnected() ? 'connected' : 'fallback_mode',
    database: pgConnected ? 'connected' : 'disconnected',
    connected: pgConnected
  });
});

// Mount Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/subscriptions', subscriptionsRouter);
app.use('/api/bookings', require('./routes/bookings'));
app.use('/api/contact', require('./routes/contact'));
app.use('/api/institutions', require('./routes/institutions'));
app.use('/api/opportunities', require('./routes/opportunities'));
app.use('/api/resources', require('./routes/resources'));
app.use('/api/testimonials', require('./routes/testimonials'));
app.use('/api/newsletter', require('./routes/newsletter'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/support', require('./routes/support'));
app.use('/api/payment', require('./routes/payment'));
app.use('/api/platform', require('./routes/platform'));
app.use('/api/cron', require('./routes/cron'));

// Health Check Route
app.get('/', (req, res) => {
  res.status(200).json({ status: 'ok', service: 'Unfoldinn API', version: '2.0.0' });
});

// Global Error Handler
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

let server;
if (!process.env.VERCEL) {
  server = app.listen(PORT, () => {
    console.log(`Server running in ${process.env.NODE_ENV || 'development'} mode on port ${PORT}`);
  });

  // Handle unhandled promise rejections
  process.on('unhandledRejection', (err) => {
    console.error(`Error: ${err.message}`);
    server?.close(() => process.exit(1));
  });
}

module.exports = app;
