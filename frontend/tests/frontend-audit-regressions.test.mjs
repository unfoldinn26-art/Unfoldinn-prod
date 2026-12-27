import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getIstTodayIso, formatIstDateDisplay, toIstDateIso } from '../lib/istDate.js';
import { safeNextPath, escapeCsvCell, isSafeActionUrl } from '../lib/safeUrl.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(FRONTEND_ROOT, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

test('istDate helpers format dates consistently in Asia/Kolkata', () => {
  const today = getIstTodayIso();
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);

  // 2026-12-25T20:00:00Z is 2026-12-26 01:30 IST
  assert.equal(toIstDateIso('2026-12-25T20:00:00Z'), '2026-12-26');
  const display = formatIstDateDisplay('2026-12-26');
  assert.ok(display.includes('26'), `Expected day in formatted date: ${display}`);
  assert.ok(display.includes('Dec'), `Expected month in formatted date: ${display}`);
});

test('safeNextPath blocks open redirects and preserves safe relative paths', () => {
  assert.equal(safeNextPath('/dashboard?tab=sessions'), '/dashboard?tab=sessions');
  assert.equal(safeNextPath('//evil.com/phish'), '/book');
  assert.equal(safeNextPath('https://evil.com'), '/book');
  assert.equal(safeNextPath('/\\evil.com'), '/book');
  assert.equal(safeNextPath('javascript:alert(1)'), '/book');
  assert.equal(safeNextPath(''), '/book');
});

test('escapeCsvCell neutralizes spreadsheet formula injection', () => {
  assert.equal(escapeCsvCell('=CMD("calc")'), '"\'=CMD(""calc"")"');
  assert.equal(escapeCsvCell('+1+2'), '"\'+1+2"');
  assert.equal(escapeCsvCell('@SUM(A1)'), '"\'@SUM(A1)"');
  assert.equal(escapeCsvCell('normal, value'), '"normal, value"');
});

test('isSafeActionUrl allows only safe http(s) and relative paths', () => {
  assert.equal(isSafeActionUrl('https://www.unfoldinn.com/book'), true);
  assert.equal(isSafeActionUrl('http://localhost:3000/test'), true);
  assert.equal(isSafeActionUrl('/contact'), true);
  assert.equal(isSafeActionUrl('//evil.com'), false);
  assert.equal(isSafeActionUrl('javascript:alert(1)'), false);
  assert.equal(isSafeActionUrl('data:text/html,<script>alert(1)</script>'), false);
});

test('legacy middleware.js is removed and proxy blocks sensitive backend routes', () => {
  assert.equal(
    fs.existsSync(path.join(FRONTEND_ROOT, 'middleware.js')),
    false,
    'frontend/middleware.js should be removed in favor of next.config.js headers()'
  );

  const proxyCode = readRepoFile('frontend/app/api/proxy/[...path]/route.js');
  assert.ok(proxyCode.includes('payment/webhook'), 'Proxy must explicitly guard payment/webhook');
  assert.ok(proxyCode.includes('cron'), 'Proxy must explicitly guard cron endpoints');
  assert.ok(proxyCode.includes('admin_token'), 'Proxy must handle admin_token cookie');
});

test('no legacy email address remains in frontend app or components', () => {
  const dirs = ['frontend/app', 'frontend/components'];
  const hits = [];

  function walk(dir) {
    const abs = path.join(REPO_ROOT, dir);
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const full = path.join(abs, entry.name);
      if (entry.isDirectory()) {
        walk(path.relative(REPO_ROOT, full));
      } else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) {
        const content = fs.readFileSync(full, 'utf8');
        if (content.includes('secondinnings136@gmail.com')) {
          hits.push(path.relative(REPO_ROOT, full));
        }
      }
    }
  }

  for (const d of dirs) walk(d);
  assert.deepEqual(hits, [], `Found legacy email in: ${hits.join(', ')}`);
});

test('privacy policy reflects current Neon PostgreSQL + Redis Cloud + Cloudflare R2 stack', () => {
  const privacy = readRepoFile('frontend/app/privacy-policy/page.jsx');
  assert.equal(privacy.includes('MongoDB Atlas'), false, 'Privacy policy must not list MongoDB Atlas');
  assert.ok(privacy.includes('Neon PostgreSQL'));
  assert.ok(privacy.includes('Redis Cloud'));
  assert.ok(privacy.includes('Cloudflare R2'));
});

test('admin bookings imports Calendar icon and no file imports removed adminApi token stubs', () => {
  const bookings = readRepoFile('frontend/app/admin/bookings/page.jsx');
  assert.match(bookings, /import\s+\{[^}]*\bCalendar\b[^}]*\}\s+from\s+'lucide-react'/);

  const login = readRepoFile('frontend/app/admin/login/page.jsx');
  assert.equal(login.includes('setToken'), false, 'admin/login must not use removed setToken stub');

  const sidebar = readRepoFile('frontend/components/admin/AdminSidebar.jsx');
  assert.equal(sidebar.includes('removeToken'), false, 'AdminSidebar must not use removed removeToken stub');
});

test('backend cross-stack regressions remain fixed', () => {
  const platform = readRepoFile('backend/routes/platform.js');
  assert.ok(platform.includes('cashfreeRefundId'), 'platform.js must use cashfreeRefundId');
  assert.equal(platform.includes('gatewayRefundId'), false, 'platform.js must not reference gatewayRefundId');

  const auth = readRepoFile('backend/routes/auth.js');
  assert.equal(auth.includes('linkHistoricalBookings'), false, 'auth.js must not call dead linkHistoricalBookings');
});
