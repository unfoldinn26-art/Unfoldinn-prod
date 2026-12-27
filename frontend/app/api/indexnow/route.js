import { NextResponse } from 'next/server';

const INDEXNOW_KEY = 'unfoldinn99281a94bc72418e9d';
const HOST = 'www.unfoldinn.com';
const BACKEND_BASE = (
  process.env.BACKEND_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://localhost:5000/api'
).replace(/\/+$/, '');

const DEFAULT_URLS = [
  'https://www.unfoldinn.com/',
  'https://www.unfoldinn.com/for-students',
  'https://www.unfoldinn.com/for-parents',
  'https://www.unfoldinn.com/for-institutions',
  'https://www.unfoldinn.com/how-it-works',
  'https://www.unfoldinn.com/about',
  'https://www.unfoldinn.com/book',
  'https://www.unfoldinn.com/opportunities',
  'https://www.unfoldinn.com/resources',
  'https://www.unfoldinn.com/contact',
];

async function verifyAdminSession(request) {
  const token = request.cookies.get('admin_token')?.value;
  if (!token) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const headers = { Authorization: `Bearer ${token}` };
    if (process.env.INTERNAL_API_SECRET) {
      headers['x-unfoldinn-internal-key'] = process.env.INTERNAL_API_SECRET.trim();
    }
    const res = await fetch(`${BACKEND_BASE}/admin/me`, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: controller.signal
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(request) {
  const authorized = await verifyAdminSession(request);
  if (!authorized) {
    return NextResponse.json(
      { success: false, error: 'Admin authentication required.' },
      { status: 401 }
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const body = await request.json().catch(() => ({}));
    let urlsToSubmit = DEFAULT_URLS;

    if (Array.isArray(body.urls) && body.urls.length > 0) {
      const validated = [];
      for (const raw of body.urls.slice(0, 100)) {
        try {
          const parsed = new URL(String(raw));
          if (parsed.protocol === 'https:' && parsed.hostname === HOST) {
            validated.push(parsed.toString());
          }
        } catch {
          // Skip malformed URLs
        }
      }
      if (validated.length === 0) {
        return NextResponse.json(
          { success: false, error: `No valid https://${HOST} URLs provided.` },
          { status: 400 }
        );
      }
      urlsToSubmit = validated;
    }

    const payload = {
      host: HOST,
      key: INDEXNOW_KEY,
      keyLocation: `https://${HOST}/${INDEXNOW_KEY}.txt`,
      urlList: urlsToSubmit,
    };

    const bingResponse = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    if (!bingResponse.ok && bingResponse.status !== 202) {
      return NextResponse.json(
        {
          success: false,
          bingStatus: bingResponse.status,
          error: 'IndexNow rejected the submission.'
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      submittedUrls: urlsToSubmit.length,
      bingStatus: bingResponse.status,
      message: 'URLs submitted to IndexNow search engines successfully.',
    });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Failed to submit URLs to IndexNow.' },
      { status: 500 }
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function GET() {
  return NextResponse.json({
    status: 'IndexNow is active for Microsoft Bing and Yandex.',
    keyLocation: `https://${HOST}/${INDEXNOW_KEY}.txt`,
    defaultUrlsCount: DEFAULT_URLS.length,
  });
}
