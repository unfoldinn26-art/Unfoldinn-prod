import { NextResponse } from 'next/server';

const BACKEND_BASE = (
  process.env.BACKEND_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://localhost:5000/api'
).replace(/\/+$/, '');

const INTERNAL_SECRET = (process.env.INTERNAL_API_SECRET || '').trim();

async function proxyRequest(request, { params }) {
  const pathSegments = Array.isArray(params?.path) ? params.path : [];
  const targetPath = pathSegments.join('/');
  const incomingUrl = new URL(request.url);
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

  const requestId = request.headers.get('x-request-id') || crypto.randomUUID();
  headers.set('x-request-id', requestId);

  // Server-only secret key — NEVER exposed to client browser JS or DevTools
  if (INTERNAL_SECRET) {
    headers.set('x-unfoldinn-internal-key', INTERNAL_SECRET);
  }

  const method = request.method.toUpperCase();
  const init = {
    method,
    headers,
    cache: 'no-store'
  };

  if (method !== 'GET' && method !== 'HEAD') {
    const bodyText = await request.text();
    if (bodyText) {
      init.body = bodyText;
    }
  }

  try {
    const backendRes = await fetch(targetUrl, init);
    const responseText = await backendRes.text();
    const resHeaders = new Headers();

    const contentType = backendRes.headers.get('content-type');
    if (contentType) resHeaders.set('content-type', contentType);
    const cacheControl = backendRes.headers.get('cache-control');
    if (cacheControl) resHeaders.set('cache-control', cacheControl);
    resHeaders.set('x-request-id', backendRes.headers.get('x-request-id') || requestId);

    return new NextResponse(responseText, {
      status: backendRes.status,
      headers: resHeaders
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: 'Backend API is temporarily unreachable.' },
      { status: 502 }
    );
  }
}

export const GET = proxyRequest;
export const POST = proxyRequest;
export const PUT = proxyRequest;
export const PATCH = proxyRequest;
export const DELETE = proxyRequest;
export const OPTIONS = proxyRequest;
