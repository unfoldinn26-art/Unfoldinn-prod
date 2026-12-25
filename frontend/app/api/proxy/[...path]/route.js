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
const COOKIE_MAX_AGE = 7 * 24 * 60 * 60;

const PROXY_RATE_WINDOW_MS = 60 * 1000;
const PROXY_RATE_MAX = 120;
const proxyHits = new Map();

function checkProxyRateLimit(request) {
  const ip =
    request.headers.get('x-real-ip') ||
    (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() ||
    'unknown';
  const now = Date.now();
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

function isSameOriginWriteAllowed(request, incomingUrl) {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  const secFetchSite = request.headers.get('sec-fetch-site');
  if (secFetchSite === 'cross-site') return false;
  const origin = request.headers.get('origin');
  if (origin) {
    try {
      return new URL(origin).origin === incomingUrl.origin;
    } catch {
      return false;
    }
  }
  return true;
}

function pickCookieToken(request, targetPath) {
  const adminToken = request.cookies.get(ADMIN_COOKIE)?.value || '';
  const userToken = request.cookies.get(USER_COOKIE)?.value || '';
  if (targetPath.startsWith('admin/')) return adminToken;
  if (targetPath.startsWith('auth/')) return userToken;
  const portal = request.headers.get('x-unfoldinn-portal');
  if (portal === 'admin') return adminToken;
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

async function proxyRequest(request, { params }) {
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

  const pathSegments = Array.isArray(params?.path) ? params.path : [];
  const targetPath = pathSegments.join('/');
  const queryString = incomingUrl.search || '';
  const targetUrl = `${BACKEND_BASE}/${targetPath}${queryString}`;

  const headers = new Headers();
  const forwardHeaderNames = [
    'authorization',
    'content-type',
    'x-idempotency-key',
    'x-captcha-token',
    'x-forwarded-for',
    'x-real-ip',
    'user-agent',
    'origin'
  ];

  for (const name of forwardHeaderNames) {
    const val = request.headers.get(name);
    if (val) headers.set(name, val);
  }

  if (!headers.has('authorization')) {
    const cookieToken = pickCookieToken(request, targetPath);
    if (cookieToken) {
      headers.set('authorization', `Bearer ${cookieToken}`);
    }
  }

  const requestId = request.headers.get('x-request-id') || crypto.randomUUID();
  headers.set('x-request-id', requestId);

  // Server-only secret key — NEVER exposed to client browser JS or DevTools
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

  const init = {
    method,
    headers,
    cache: 'no-store',
    redirect: 'manual'
  };

  if (method !== 'GET' && method !== 'HEAD') {
    const bodyText = await request.text();
    if (bodyText) {
      init.body = bodyText;
    }
  }

  try {
    const backendRes = await fetch(targetUrl, init);
    let responseText = await backendRes.text();
    const resHeaders = new Headers();

    const contentType = backendRes.headers.get('content-type') || '';
    if (contentType) resHeaders.set('content-type', contentType);
    const cacheControl = backendRes.headers.get('cache-control');
    if (cacheControl) resHeaders.set('cache-control', cacheControl);
    const location = backendRes.headers.get('location');
    if (location) resHeaders.set('location', location);
    resHeaders.set('x-request-id', backendRes.headers.get('x-request-id') || requestId);

    const isNativeMobileClient =
      !request.headers.get('sec-fetch-mode') &&
      !request.headers.get('origin') &&
      request.headers.get('x-unfoldinn-client') === 'flutter-mobile';

    let setCookieName = null;
    let setCookieValue = null;
    let clearCookieName = null;

    if (!isNativeMobileClient && backendRes.ok && contentType.includes('application/json')) {
      try {
        const parsed = JSON.parse(responseText);
        if (parsed && typeof parsed.token === 'string' && parsed.token) {
          setCookieName = targetPath.startsWith('admin/') ? ADMIN_COOKIE : USER_COOKIE;
          setCookieValue = parsed.token;
          delete parsed.token;
          parsed.authenticated = true;
          responseText = JSON.stringify(parsed);
        }
      } catch {
        // Leave non-JSON or malformed JSON untouched
      }
    }

    if (backendRes.ok) {
      if (targetPath === 'admin/logout') clearCookieName = ADMIN_COOKIE;
      else if (targetPath === 'auth/logout' || targetPath === 'auth/dpdp/erase-account') clearCookieName = USER_COOKIE;
    }

    const res = new NextResponse(responseText, {
      status: backendRes.status,
      headers: resHeaders
    });

    if (setCookieName && setCookieValue) {
      res.cookies.set(setCookieName, setCookieValue, cookieOptions(COOKIE_MAX_AGE));
    }
    if (clearCookieName) {
      res.cookies.set(clearCookieName, '', cookieOptions(0));
    }

    return res;
  } catch (err) {
    return NextResponse.json(
      { success: false, error: 'Backend API is temporarily unreachable.' },
      { status: 502 }
    );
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
