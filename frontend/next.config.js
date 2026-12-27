/** @type {import('next').NextConfig} */

const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';
const mediaBaseUrl = process.env.NEXT_PUBLIC_MEDIA_BASE_URL || '';
const isDev = process.env.NODE_ENV !== 'production';

let mediaOrigin = null;
if (mediaBaseUrl) {
  try {
    mediaOrigin = new URL(mediaBaseUrl).origin;
  } catch {
    mediaOrigin = null;
  }
}

const connectSrcOrigins = Array.from(
  new Set([
    "'self'",
    ...(isDev ? ['http://localhost:5000'] : []),
    'https://accounts.google.com',
    'https://appleid.apple.com',
    'https://www.google.com',
    'https://sdk.cashfree.com',
    'https://api.cashfree.com',
    'https://payments.cashfree.com',
    'https://sandbox.cashfree.com',
    'https://payments-test.cashfree.com',
    'https://media.unfoldinn.com',
    ...(mediaOrigin ? [mediaOrigin] : []),
  ])
).join(' ');

const imgSrcOrigins = Array.from(
  new Set([
    "'self'",
    'data:',
    'blob:',
    'https://*.googleusercontent.com',
    'https://www.gstatic.com',
    'https://media.unfoldinn.com',
    'https://assets.unfoldinn.com',
    ...(mediaOrigin ? [mediaOrigin] : []),
  ])
).join(' ');

const mediaSrcOrigins = Array.from(
  new Set([
    "'self'",
    'https://media.unfoldinn.com',
    ...(mediaOrigin ? [mediaOrigin] : []),
  ])
).join(' ');

const cspDirectives = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''} https://accounts.google.com https://appleid.cdn-apple.com https://www.google.com https://www.gstatic.com https://sdk.cashfree.com`,
  "style-src 'self' 'unsafe-inline' https://accounts.google.com",
  `img-src ${imgSrcOrigins}`,
  `media-src ${mediaSrcOrigins}`,
  "font-src 'self' data:",
  `connect-src ${connectSrcOrigins}`,
  "frame-src 'self' https://accounts.google.com https://appleid.apple.com https://www.google.com https://recaptcha.google.com https://sdk.cashfree.com https://api.cashfree.com https://payments.cashfree.com https://sandbox.cashfree.com https://payments-test.cashfree.com",
  "form-action 'self' https://appleid.apple.com https://api.cashfree.com https://payments.cashfree.com https://sandbox.cashfree.com https://payments-test.cashfree.com",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  ...(!isDev ? ['upgrade-insecure-requests'] : []),
].join('; ');

const nextConfig = {
  compress: true,
  poweredByHeader: false,
  env: {
    NEXT_PUBLIC_API_URL: apiUrl,
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 86400,
    deviceSizes: [640, 750, 828, 1080, 1200, 1920],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    remotePatterns: [
      { protocol: 'https', hostname: 'media.unfoldinn.com' },
      { protocol: 'https', hostname: 'assets.unfoldinn.com' },
      { protocol: 'https', hostname: '*.googleusercontent.com' },
    ],
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: cspDirectives,
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), browsing-topics=()',
          },
        ],
      },
      ...(!isDev
        ? [
            {
              source: '/images/:path*',
              headers: [
                {
                  key: 'Cache-Control',
                  value: 'public, max-age=31536000, immutable',
                },
              ],
            },
          ]
        : []),
    ];
  },
};

module.exports = nextConfig;
