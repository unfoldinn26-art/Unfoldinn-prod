import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function resolvePublicOrigin(request) {
  const url = new URL(request.url);
  const proto = (request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '')).split(',')[0].trim();
  const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host).split(',')[0].trim();
  const allowedHosts = ['www.unfoldinn.com', 'unfoldinn.com', 'localhost:3000', '127.0.0.1:3000'];
  if (allowedHosts.includes(host.toLowerCase())) {
    return `${proto === 'http' ? 'http' : 'https'}://${host}`;
  }
  return url.origin;
}

export async function GET(request) {
  const origin = resolvePublicOrigin(request);
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const oauthError = searchParams.get('error');

  if (oauthError) {
    return NextResponse.redirect(
      `${origin}/admin?google_error=${encodeURIComponent('Google authorization was cancelled or denied.')}`
    );
  }

  if (!code || !state) {
    return NextResponse.redirect(
      `${origin}/admin?google_error=${encodeURIComponent('Missing Google OAuth code or state')}`
    );
  }

  const backendApiBase = (
    process.env.BACKEND_API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://localhost:5000/api'
  ).replace(/\/+$/, '');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const callbackUrl = `${backendApiBase}/admin/google/callback?code=${encodeURIComponent(
      code
    )}&state=${encodeURIComponent(state)}&format=json`;

    const resp = await fetch(callbackUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal
    });

    const data = await resp.json().catch(() => ({}));

    if (!resp.ok || !data.success) {
      const errMsg = data.error || 'Failed to complete Google Calendar OAuth handshake';
      return NextResponse.redirect(
        `${origin}/admin?google_error=${encodeURIComponent(errMsg)}`
      );
    }

    const emailParam = data.data?.connectedEmail || '';
    return NextResponse.redirect(
      `${origin}/admin?google_connected=true&google_email=${encodeURIComponent(emailParam)}`
    );
  } catch (err) {
    const message =
      err?.name === 'AbortError'
        ? 'Timed out while completing Google Calendar connection.'
        : 'Unable to contact backend OAuth callback service.';
    return NextResponse.redirect(
      `${origin}/admin?google_error=${encodeURIComponent(message)}`
    );
  } finally {
    clearTimeout(timer);
  }
}
