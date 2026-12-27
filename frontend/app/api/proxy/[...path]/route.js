import { NextResponse } from 'next/server';

const BACKEND_BASE = (
  process.env.BACKEND_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://localhost:5000/api'
).replace(/\/+$/, '');

const INTERNAL_SECRET = (process.env.INTERNAL_API_SECRET || '').trim();
const IS_PROD = process.env.NODE_ENV === 'production';
const USER_COOKIE = 'si_user_token';
const ADMIN_COOKIE = 'admin_token';
const USER_COOKIE_MAX_AGE = 7 * 24 * 60 * 60;
const ADMIN_COOKIE_MAX_AGE = 12 * 60 * 60; // Matches backend 12h Admin JWT TTL
const MAX_BODY_BYTES = 4.2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 25000;

const ALLOWED_PREFIXES = new Set([
  'auth',
  'admin',
  'bookings',
  'payment',
  'subscriptions',
  'platform',
  'opportunities',
  'resources',
  'testimonials',
  'newsletter',
  'contact',
  'institutions',
  'support',
  'health'
]);

const PROXY_RATE_WINDOW_MS = 60 * 1000;
const PROXY_RATE_MAX = 120;
const PROXY_MAX_MAP_SIZE = 2000;
const proxyHits = new Map();

function pruneExpiredHits(now) {
  for (const [k, v] of proxyHits.entries()) {
    if (!v || v.resetAt <= now) {
      proxyHits.delete(k);
    }
  }
  // Bound worst-case memory if bombarded by unique keys
  while (proxyHits.size > PROXY_MAX_MAP_SIZE) {
    const firstKey = proxyHits.keys().next().value;
    if (firstKey === undefined) break;
    proxyHits.delete(firstKey);
  }
}

function checkProxyRateLimit(request) {
  // Prefer rightmost/platform-set IP header over leftmost spoofable X-Forwarded-For
  const xff = (request.headers.get('x-forwarded-for') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const ip =
    request.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim() ||
    (xff.length > 0 ? xff[xff.length - 1] : '') ||
    request.headers.get('x-real-ip') ||
    'unknown';
  const now = Date.now();
  if (proxyHits.size > PROXY_MAX_MAP_SIZE) {
    pruneExpiredHits(now);
  }
  const entry = proxyHits.get(ip);
  if (!entry || entry.resetAt <= now) {
    proxyHits.set(ip, { count: 1, resetAt: now + PROXY_RATE_WINDOW_MS });
    return { allowed: true };
  }
  entry.count += 1;
  if (entry.count > PROXY_RATE_MAX) {
    const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return { allowed: false, retryAfter };
  }
  return { allowed: true };
}

function validateAndNormalizePath(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return null;
  const cleaned = [];
  for (const raw of segments) {
    const seg = String(raw ?? '');
    if (!seg || seg === '.' || seg === '..' || seg.includes('..') || seg.includes('\\') || /[\0\r\n]/.test(seg)) {
      return null;
    }
    cleaned.push(seg);
  }
  const first = cleaned[0].toLowerCase();
  if (!ALLOWED_PREFIXES.has(first)) return null;
  const joined = cleaned.join('/');
  // Block non-browser webhook/cron routes from proxy exposure
  if (joined === 'payment/webhook' || joined.startsWith('payment/webhook/') || joined === 'cron' || joined.startsWith('cron/')) {
    return null;
  }
  return joined;
}

function isSameOriginWriteAllowed(request, incomingUrl) {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  const secFetchSite = request.headers.get('sec-fetch-site');
  if (secFetchSite === 'cross-site' || secFetchSite === 'same-site') return false;
  const origin = request.headers.get('origin');
  if (origin) {
    try {
      return new URL(origin).origin === incomingUrl.origin;
    } catch {
      return false;
    }
  }
  const referer = request.headers.get('referer');
  if (referer) {
    try {
      return new URL(referer).origin === incomingUrl.origin;
    } catch {
      return false;
    }
  }
  return false;
}

function pickCookieToken(request, targetPath) {
  const adminToken = request.cookies.get(ADMIN_COOKIE)?.value || '';
  const userToken = request.cookies.get(USER_COOKIE)?.value || '';
  const portal = request.headers.get('x-unfoldinn-portal');

  // Admin routes and /auth/admin/* MUST check admin cookie BEFORE generic auth/ prefix
  if (targetPath.startsWith('admin/') || targetPath.startsWith('auth/admin/') || portal === 'admin') {
    return adminToken;
  }
  if (targetPath.startsWith('auth/')) {
    return userToken;
  }
  return userToken || adminToken;
}

function cookieOptions(maxAge) {
  return {
    httpOnly: true,
    secure: IS_PROD,
    sameSite: 'lax',
    path: '/',
    maxAge
  };
}

async function proxyRequest(request, context) {
  const rate = checkProxyRateLimit(request);
  if (!rate.allowed) {
    return NextResponse.json(
      { success: false, error: 'Too many requests. Please slow down.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfter) } }
    );
  }

  const incomingUrl = new URL(request.url);
  if (!isSameOriginWriteAllowed(request, incomingUrl)) {
    return NextResponse.json(
      { success: false, error: 'Cross-site state-changing request rejected.' },
      { status: 403 }
    );
  }

  const resolvedParams = await context.params;
  const targetPath = validateAndNormalizePath(resolvedParams?.path);
  if (!targetPath) {
    return NextResponse.json(
      { success: false, error: 'Invalid API endpoint path.' },
      { status: 400 }
    );
  }

  const queryString = incomingUrl.search || '';
  const targetUrl = `${BACKEND_BASE}/${targetPath}${queryString}`;

  const headers = new Headers();
  const forwardHeaderNames = [
    'authorization',
    'content-type',
    'x-idempotency-key',
    'x-captcha-token',
    'user-agent',
    'origin'
  ];

  for (const name of forwardHeaderNames) {
    const val = request.headers.get(name);
    if (val) headers.set(name, val);
  }

  // Forward platform-verified IP header if present (never forward unverified spoofable chains)
  const trustedIp = request.headers.get('x-vercel-forwarded-for');
  if (trustedIp) {
    headers.set('x-forwarded-for', trustedIp.split(',')[0].trim());
  }

  if (!headers.has('authorization')) {
    const cookieToken = pickCookieToken(request, targetPath);
    if (cookieToken) {
      headers.set('authorization', `Bearer ${cookieToken}`);
    }
  }

  const requestId = request.headers.get('x-request-id') || crypto.randomUUID();
  headers.set('x-request-id', requestId);

  if (INTERNAL_SECRET) {
    headers.set('x-unfoldinn-internal-key', INTERNAL_SECRET);
  }

  const method = request.method.toUpperCase();
  if (method === 'GET' && targetPath === 'auth/me' && !headers.has('authorization')) {
    return NextResponse.json(
      { success: true, authenticated: false, user: null },
      { status: 200, headers: { 'cache-control': 'no-store' } }
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  const init = {
    method,
    headers,
    cache: 'no-store',
    redirect: 'manual',
    signal: controller.signal
  };

  if (method !== 'GET' && method !== 'HEAD') {
    const declaredLength = Number(request.headers.get('content-length') || 0);
    if (declaredLength > MAX_BODY_BYTES) {
      clearTimeout(timer);
      return NextResponse.json(
        { success: false, error: 'Request payload is too large.' },
        { status: 413 }
      );
    }
    const bodyBuf = await request.arrayBuffer();
    if (bodyBuf.byteLength > MAX_BODY_BYTES) {
      clearTimeout(timer);
      return NextResponse.json(
        { success: false, error: 'Request payload is too large.' },
        { status: 413 }
      );
    }
    if (bodyBuf.byteLength > 0) {
      init.body = bodyBuf;
    }
  }

  try {
    const backendRes = await fetch(targetUrl, init);
    const contentType = (backendRes.headers.get('content-type') || '').toLowerCase();
    const resHeaders = new Headers();

    resHeaders.set('x-request-id', backendRes.headers.get('x-request-id') || requestId);
    resHeaders.set('x-content-type-options', 'nosniff');
    resHeaders.set('content-security-policy', "default-src 'none'");

    const cacheControl = backendRes.headers.get('cache-control');
    if (cacheControl) resHeaders.set('cache-control', cacheControl);

    // Binary image passthrough (e.g., private user avatars from /api/auth/avatar/me)
    if (contentType.startsWith('image/') && !contentType.includes('svg')) {
      const imgBuf = await backendRes.arrayBuffer();
      resHeaders.set('content-type', contentType);
      return new NextResponse(imgBuf, {
        status: backendRes.status,
        headers: resHeaders
      });
    }

    let responseText = await backendRes.text();
    if (contentType.includes('application/json')) {
      resHeaders.set('content-type', 'application/json; charset=utf-8');
    } else if (contentType.includes('text/plain')) {
      resHeaders.set('content-type', 'text/plain; charset=utf-8');
    } else {
      resHeaders.set('content-type', 'application/json; charset=utf-8');
    }

    const isNativeMobileClient =
      !request.headers.get('sec-fetch-mode') &&
      !request.headers.get('origin') &&
      request.headers.get('x-unfoldinn-client') === 'flutter-mobile';

    let setCookieName = null;
    let setCookieValue = null;
    let setCookieMaxAge = USER_COOKIE_MAX_AGE;
    let clearCookieName = null;

    if (!isNativeMobileClient && backendRes.ok && contentType.includes('application/json')) {
      try {
        const parsed = JSON.parse(responseText);
        if (parsed && typeof parsed.token === 'string' && parsed.token) {
          const isAdminAuth = targetPath.startsWith('admin/');
          setCookieName = isAdminAuth ? ADMIN_COOKIE : USER_COOKIE;
          setCookieValue = parsed.token;
          setCookieMaxAge = isAdminAuth ? ADMIN_COOKIE_MAX_AGE : USER_COOKIE_MAX_AGE;
          delete parsed.token;
          parsed.authenticated = true;
          responseText = JSON.stringify(parsed);
        }
      } catch {
        // Leave malformed JSON untouched
      }
    }

    // Clear auth cookies on logout/erasure even if the token already expired (401/403)
    const shouldClear = backendRes.ok || backendRes.status === 401 || backendRes.status === 403;
    if (shouldClear) {
      if (targetPath === 'admin/logout') clearCookieName = ADMIN_COOKIE;
      else if (targetPath === 'auth/logout') clearCookieName = USER_COOKIE;
      else if (targetPath === 'auth/dpdp/erase-account' && backendRes.ok) clearCookieName = USER_COOKIE;
    }

    const res = new NextResponse(responseText, {
      status: backendRes.status,
      headers: resHeaders
    });

    if (setCookieName && setCookieValue) {
      res.cookies.set(setCookieName, setCookieValue, cookieOptions(setCookieMaxAge));
    }
    if (clearCookieName) {
      res.cookies.set(clearCookieName, '', cookieOptions(0));
    }

    return res;
  } catch (err) {
    if (err?.name === 'AbortError') {
      return NextResponse.json(
        { success: false, error: 'Backend API request timed out. Please try again.' },
        { status: 504 }
      );
    }
    return NextResponse.json(
      { success: false, error: 'Backend API is temporarily unreachable.' },
      { status: 502 }
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

export const GET = proxyRequest;
export const POST = proxyRequest;
export const PUT = proxyRequest;
export const PATCH = proxyRequest;
export const DELETE = proxyRequest;
