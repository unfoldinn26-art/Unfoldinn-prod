import { NextResponse } from 'next/server';

const isDev = process.env.NODE_ENV !== 'production';
const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';
let apiOrigin = 'http://localhost:5000';
try {
  apiOrigin = new URL(apiUrl).origin;
} catch {
  // Ignore malformed URL
}

function buildCsp(nonce) {
  const connectSrc = Array.from(
    new Set([
      "'self'",
      ...(isDev ? [apiOrigin, 'http://localhost:5000', 'https://sandbox.cashfree.com', 'https://payments-test.cashfree.com'] : []),
      'https://accounts.google.com',
      'https://www.google.com',
      'https://sdk.cashfree.com',
      'https://api.cashfree.com',
      'https://payments.cashfree.com',
      'https://media.unfoldinn.com',
    ])
  ).join(' ');

  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''} https://accounts.google.com https://www.google.com https://www.gstatic.com https://sdk.cashfree.com`,
    "style-src 'self' 'unsafe-inline' https://accounts.google.com",
    "img-src 'self' data: blob: https://*.googleusercontent.com https://www.gstatic.com https://media.unfoldinn.com",
    "media-src 'self' https://media.unfoldinn.com",
    "font-src 'self' data:",
    `connect-src ${connectSrc}`,
    `frame-src 'self' https://accounts.google.com https://www.google.com https://recaptcha.google.com https://sdk.cashfree.com https://api.cashfree.com https://payments.cashfree.com${isDev ? ' https://payments-test.cashfree.com' : ''}`,
    `form-action 'self' https://api.cashfree.com https://payments.cashfree.com${isDev ? ' https://payments-test.cashfree.com' : ''}`,
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    ...(!isDev ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}

export function middleware(request) {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const nonce = btoa(String.fromCharCode(...bytes));
  const csp = buildCsp(nonce);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: '/((?!api/|_next/static|_next/image|favicon.ico|images/|icons/|logo/).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
