'use strict';
// R6.6 browser test (Chrome) on REAL PostgreSQL: a customer on a PHONE-sized screen in PERSIAN sends an assisted hotel request;
// an agent (MFA) confirms it in the admin panel on a desktop screen; the customer sees the notification in the profile.
// Also checks there is no horizontal overflow on the phone and the page is RTL in Persian.
//   HOTELS_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_hotels_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes CHROME_PATH=... node --test tests/live/test_hotels_browser_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');

test('Chrome: phone + Persian hotel request, agent confirms on desktop, customer notified', { skip: !process.env.CHROME_PATH }, async () => {
  const url = process.env.HOTELS_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_hotels_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_hb_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-hb-' + crypto.randomBytes(3).toString('hex'), ownerPass = crypto.randomBytes(18).toString('hex');
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false', BOOKINGS_ENABLED: 'false',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false' };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|PG)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const db = createDb({ url, schema }); let server, app, browser, own = false;
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    const wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
    app = createApp({ ...loadConfig(env, null), serveStatic: true, rateLimitPerMin: 100000 }, { candidate: true, trustProxy: false, walletHandler: wallet, env });
    assert.equal((await app.accounts.init()).status, 'ready'); await app.staff.init();
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    const api = async (p, b, h = {}) => { const r = await fetch(base + p, { method: b === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', ...h }, body: b === undefined ? undefined : JSON.stringify(b) });
      const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_(admin|staff)=[^;]/.test(c)); return { status: r.status, body: await r.json(), cookie: ck ? ck.split(';')[0] : '' }; };
    const OWNER = { Cookie: (await api('/api/auth/unified-login', { identifier: owner, password: ownerPass })).cookie };
    assert.equal((await api('/api/admin/hotels/save', { slug: 'mashhad-test-ui', city: 'mashhad', stars: 4, nameAr: 'فندق تجريبي', nameFa: 'هتل آزمایشی', nameEn: 'Test Hotel', address: 'Mashhad', active: true }, OWNER)).status, 200);
    assert.equal((await api('/api/admin/hotels/room', { hotelSlug: 'mashhad-test-ui', code: 'double', nameAr: 'غرفة مزدوجة', nameFa: 'اتاق دو تخته', nameEn: 'Double', capacity: 2, priceIqd: 90000, priceToman: 5500000, active: true }, OWNER)).status, 200);
    const agentPw = 'agent-ui-' + crypto.randomBytes(8).toString('hex'), ag = await api('/api/admin/staff/create', { username: 'hotel.desk', displayName: 'Hotel Desk', role: 'agent', permissions: ['hotels.manage'], password: agentPw }, OWNER);
    assert.equal(ag.status, 200);
    const email = 'hb-' + crypto.randomBytes(3).toString('hex') + '@example.com', pw = crypto.randomBytes(16).toString('hex');
    await api('/api/auth/register', { fullName: 'مسافر آزمایشی', email, password: pw, lang: 'fa' });
    const mail = (await db.query("SELECT body FROM mail_outbox WHERE to_email=$1 AND template='verify'", [email])).rows[0].body;
    await api('/api/auth/verify-email', { token: mail.match(/#\/verify\/([A-Za-z0-9_-]{43})/)[1] });

    const { chromium } = require('playwright');
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
    const errors = [];
    // customer: phone, Persian
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await phone.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
    const pg = await phone.newPage(); pg.on('pageerror', e => errors.push('phone: ' + e.message));
    await pg.goto(base + '/#/profile'); await pg.locator('#lang').waitFor({ timeout: 12000 }); await pg.locator('#lang').selectOption('fa');
    assert.equal(await pg.evaluate(() => document.documentElement.dir), 'rtl');
    await pg.locator('#ac-email').fill(email); await pg.locator('#ac-pw').fill(pw); await pg.locator('form:has(#ac-pw) button[type=submit]').click();
    await pg.locator('[data-notifications]').waitFor({ timeout: 12000 });
    await pg.goto(base + '/#/s/hotel'); await pg.locator('[data-hotel="mashhad-test-ui"]').waitFor({ timeout: 12000 });
    await pg.getByText('هتل آزمایشی', { exact: true }).waitFor();
    await pg.locator('[data-hotel-send="mashhad-test-ui:double"]').click();
    await pg.getByText('درخواست شما دریافت شد', { exact: false }).waitFor({ timeout: 12000 });
    await pg.locator('[data-hotel-request]').first().waitFor({ timeout: 12000 });
    const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, 'no horizontal overflow on the phone (' + overflow + 'px)');
    const no = (await db.query('SELECT request_no FROM hotel_requests')).rows[0].request_no;
    const shots = process.env.SCREENSHOT_DIR, snap = async (p, name) => { if (shots) await p.screenshot({ path: path.join(shots, name + '.png'), fullPage: true }); };
    for (const l of ['fa', 'ar', 'en']) {   // the same screen in each language: direction + no overflow
      await pg.locator('#lang').selectOption(l); await pg.locator('[data-hotel="mashhad-test-ui"]').waitFor({ timeout: 12000 });
      assert.equal(await pg.evaluate(() => document.documentElement.dir), l === 'en' ? 'ltr' : 'rtl');
      assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1, 'no overflow in ' + l);
      await snap(pg, 'phone-hotel-' + l);
    }
    await pg.locator('#lang').selectOption('fa'); await pg.locator('[data-hotel="mashhad-test-ui"]').waitFor({ timeout: 12000 });

    // agent: desktop admin panel with MFA
    const desk = await browser.newContext({ viewport: { width: 1280, height: 1300 } }); await desk.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
    const ap = await desk.newPage(); ap.on('pageerror', e => errors.push('admin: ' + e.message)); ap.on('dialog', d => d.accept(''));
    await ap.goto(base + '/#/profile'); await ap.locator('#ac-email').waitFor({ timeout: 12000 });
    await ap.locator('#ac-email').fill('hotel.desk'); await ap.locator('#ac-pw').fill(agentPw);
    await ap.locator('#ac-otp').fill(TOTP.hotp(TOTP.base32Decode(ag.body.mfa.secret), Math.floor(Date.now() / 30000)));
    await ap.locator('form:has(#ac-pw) button[type=submit]').click(); await ap.waitForURL(base + '/admin', { timeout: 12000 });
    await ap.locator('[data-hr="' + no + ':confirmed_offline"]').click();
    await ap.getByText('تم تحديث ' + no + '.', { exact: true }).waitFor({ timeout: 12000 });
    assert.equal((await db.query('SELECT status FROM hotel_requests WHERE request_no = $1', [no])).rows[0].status, 'confirmed_offline');
    await snap(ap, 'desktop-admin-agent-hotels');
    for (const hidden of ['الموظفون والوكلاء والصلاحيات', 'سجل العمليات', 'طلبات اشتراكات VPN']) assert.equal(await ap.locator('h2').filter({ hasText: new RegExp('^' + hidden + '$') }).count(), 0, 'agent must not see ' + hidden);

    // customer sees both notifications (Persian), marks them read
    await pg.goto(base + '/#/profile'); await pg.locator('[data-notifications]').waitFor({ timeout: 12000 });
    await pg.getByText('درخواست هتل ' + no + ' دریافت شد', { exact: true }).waitFor({ timeout: 12000 });
    await pg.getByText('به‌روزرسانی درخواست هتل ' + no + ': تأیید شد', { exact: true }).waitFor();
    await pg.getByRole('button', { name: 'همه خوانده شد', exact: true }).click();
    await pg.waitForFunction(() => !document.querySelector('[data-notifications] p.note'), null, { timeout: 12000 });
    assert.equal((await db.query('SELECT count(*)::int n FROM customer_notifications WHERE read_at IS NULL')).rows[0].n, 0);
    await snap(pg, 'phone-profile-notifications-fa');
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close(); if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
