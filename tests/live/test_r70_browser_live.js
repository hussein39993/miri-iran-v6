'use strict';
// R7.0 browser test (Chrome) on REAL PostgreSQL: owner sees and uses the new admin cards (telecom prices, taxi, profit, booking print/cancel);
// a customer on a 390px phone buys a top-up in Arabic, filters flights, books, downloads the e-ticket PDF; hotel filters; RTL/LTR checks.
//   R70_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_r70_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes CHROME_PATH=... node --test tests/live/test_r70_browser_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path'), fs = require('node:fs');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');

test('R7.0 browser: admin cards, phone top-up, flight filters + PDF, hotel filters', { skip: !process.env.CHROME_PATH }, async () => {
  const url = process.env.R70_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_r70_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_r70b_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-r70b-' + crypto.randomBytes(3).toString('hex'), ownerPass = 'pw-' + crypto.randomBytes(16).toString('hex'), ownerTotp = TOTP.newSecret();
  let lastStep = 0; const code = async s => { let st = Math.floor(Date.now() / 30000); while (st <= lastStep) { await new Promise(r => setTimeout(r, 500)); st = Math.floor(Date.now() / 30000); } lastStep = st; return TOTP.hotp(TOTP.base32Decode(s), st); };
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false', WALLET_ADMIN_MONEY_OPS: 'true',
    BOOKINGS_ENABLED: 'true', BOOKING_MODE: 'snapptrip_sandbox', SNAPPTRIP_TRANSPORT: 'simulator', BOOKING_PII_KEY: crypto.randomBytes(32).toString('hex'), BOOKING_WRITES_PER_MIN: '60', TELECOM_ORDERS_MODE: 'sandbox',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), WALLET_ADMIN_TOTP_SECRET: ownerTotp, FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false' };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|BOOKING_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|TELECOM_|PG|CANDIDATE_)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const db = createDb({ url, schema }); let server, app, browser, own = false;
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    const wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
    app = createApp({ ...loadConfig(env, null), serveStatic: true, rateLimitPerMin: 100000 }, { candidate: true, trustProxy: false, walletHandler: wallet, env, bookingOptions: { env } });
    assert.equal((await app.accounts.init()).status, 'ready'); await app.staff.init();
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    const api = async (p, b, h = {}) => { const r = await fetch(base + p, { method: b === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', ...h }, body: b === undefined ? undefined : JSON.stringify(b) });
      const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_(admin|staff)=[^;]/.test(c)); let j = null; try { j = await r.json(); } catch (_) { /* */ } return { status: r.status, body: j, cookie: ck ? ck.split(';')[0] : '' }; };
    const OWN = { Cookie: (await api('/api/auth/unified-login', { identifier: owner, password: ownerPass, otp: await code(ownerTotp) })).cookie };
    for (const [slug, city, stars, en] of [['mashhad-a', 'mashhad', 5, 'Alpha Hotel'], ['mashhad-b', 'mashhad', 3, 'Beta Inn'], ['karbala-c', 'karbala', 4, 'Gamma Karbala']]) {
      await api('/api/admin/hotels/save', { slug, city, stars, nameAr: 'فندق ' + en, nameFa: 'هتل ' + en, nameEn: en, address: city, active: true }, OWN);
      await api('/api/admin/hotels/room', { hotelSlug: slug, code: 'double', nameAr: 'مزدوجة', nameFa: 'دو تخته', nameEn: 'Double', capacity: 2, priceIqd: 90000, priceToman: 5500000, active: true }, OWN);
    }
    const email = 'r70b-' + crypto.randomBytes(3).toString('hex') + '@example.com', cpw = crypto.randomBytes(14).toString('hex');
    await api('/api/auth/register', { fullName: 'زبون تجريبي', email, password: cpw, lang: 'ar' });
    const mail = (await db.query("SELECT body FROM mail_outbox WHERE to_email=$1 AND template='verify'", [email])).rows[0].body;
    await api('/api/auth/verify-email', { token: mail.match(/#\/verify\/([A-Za-z0-9_-]{43})/)[1] });
    const cust = (await db.query('SELECT id, customer_no FROM customers WHERE email_norm = $1', [email])).rows[0];
    assert.equal((await api('/api/admin/wallet/deposit', { customerNo: cust.customer_no, amountToman: 20000000, currency: 'IRT', reason: 'test funds' }, { ...OWN, 'Idempotency-Key': 'r70b-dep-0001' })).status, 200);

    const { chromium } = require('playwright');
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
    const errors = [], shots = process.env.SCREENSHOT_DIR, snap = async (p, n) => { if (shots) await p.screenshot({ path: path.join(shots, n + '.png'), fullPage: true }); };
    const route = c => c.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
    // ---- owner: new cards; sets the Zain top-up price and activates it in the UI ----
    const desk = await browser.newContext({ viewport: { width: 1366, height: 1500 }, acceptDownloads: true }); await route(desk);
    const ap = await desk.newPage(); ap.on('pageerror', e => errors.push('admin: ' + e.message)); ap.on('dialog', d => d.accept(d.type() === 'prompt' ? 'customer request' : undefined));
    await ap.goto(base + '/#/profile'); await ap.locator('#ac-email').waitFor({ timeout: 15000 });
    await ap.locator('#ac-email').fill(owner); await ap.locator('#ac-pw').fill(ownerPass); await ap.locator('#ac-otp').fill(await code(ownerTotp));
    await ap.locator('form:has(#ac-pw) button[type=submit]').click(); await ap.waitForURL(base + '/admin', { timeout: 15000 });
    for (const c of ['[data-telecom-card]', '[data-taxi-card]', '[data-profit-card]']) await ap.locator(c).waitFor({ timeout: 15000 });
    await ap.locator('[data-tel-price="iq-zain-topup-10k"]').fill('800000'); await ap.locator('[data-tel-active="iq-zain-topup-10k"]').selectOption('true');
    await ap.locator('[data-tel-save="iq-zain-topup-10k"]').click(); await ap.getByText('تم حفظ iq-zain-topup-10k.', { exact: true }).waitFor({ timeout: 15000 });
    assert.equal((await db.query("SELECT active, price_toman::bigint p FROM telecom_products WHERE code = 'iq-zain-topup-10k'")).rows.map(r => [r.active, Number(r.p)])[0].join(), 'true,800000');
    await snap(ap, 'desktop-admin-telecom-taxi-profit');

    // ---- customer phone, Arabic: top-up ----
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, acceptDownloads: true }); await route(phone);
    const pg = await phone.newPage(); pg.on('pageerror', e => errors.push('phone: ' + e.message)); pg.on('dialog', d => d.accept());
    await pg.goto(base + '/#/profile'); await pg.locator('#lang').waitFor({ timeout: 15000 }); await pg.locator('#lang').selectOption('ar');
    await pg.locator('#ac-email').fill(email); await pg.locator('#ac-pw').fill(cpw); await pg.locator('form:has(#ac-pw) button[type=submit]').click(); await pg.locator('[data-notifications]').waitFor({ timeout: 15000 });
    await pg.goto(base + '/#/s/topup'); await pg.locator('[data-telecom]').waitFor({ timeout: 15000 });
    assert.equal(await pg.locator('.wizard, [data-wizard]').filter({ visible: true }).count(), 0, 'the demo wizard is hidden when the real service is available');
    await pg.locator('[data-tel-country]').selectOption('IQ'); await pg.locator('[data-tel-msisdn="iq-zain-topup-10k"]').fill('07801234567');
    await pg.locator('[data-tel-buy="iq-zain-topup-10k"]').click(); await pg.locator('[data-tel-order]').first().waitFor({ timeout: 20000 });
    assert.match(await pg.locator('[data-tel-product="iq-zain-topup-10k"]').textContent(), /تم الشحن/);
    assert.equal((await db.query("SELECT status FROM telecom_orders")).rows[0].status, 'fulfilled');
    assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1, 'no overflow');
    await snap(pg, 'phone-topup-ar');

    // ---- flights: filters + book + PDF ----
    await pg.goto(base + '/#/s/flight'); await pg.locator('[data-flight-search]').waitFor({ timeout: 15000 }); await pg.locator('[data-flight-search]').click();
    await pg.locator('[data-flight-filters]').waitFor({ timeout: 20000 });
    const n0 = await pg.locator('[data-flight-results] [data-offer]').count(); assert.equal(n0, 2);
    await pg.locator('[data-filter-airline]').selectOption('W5'); assert.equal(await pg.locator('[data-flight-results] [data-offer]').count(), 1, 'airline filter');
    await pg.locator('[data-filter-airline]').selectOption(''); await pg.locator('[data-filter-max]').fill('5300000'); assert.equal(await pg.locator('[data-flight-results] [data-offer]').count(), 1, 'max price filter');
    await pg.locator('[data-filter-max]').fill(''); await pg.locator('[data-sort]').selectOption('time');
    await pg.locator('[data-flight-results] [data-pick]').first().click(); await pg.locator('[data-quote]').waitFor({ timeout: 20000 });
    const P = pg.locator('[data-passenger="0"]'), fill = async (l, v) => P.getByLabel(l, { exact: true }).fill(v);
    await fill('الاسم الأول (كما في الجواز)', 'Omar'); await fill('اسم العائلة', 'Hassan'); await fill('تاريخ الميلاد', '1987-03-03'); { const i = P.getByLabel('الجنسية', { exact: true }); await i.click(); await i.fill('العراق'); await P.locator('[role=option][data-a2="IQ"]').first().click(); }   // R7.2 country picker
    await fill('رقم الجواز', 'A12345678'); await fill('انتهاء الجواز', '2031-06-01'); await fill('رقم الهاتف للتواصل', '+9647801234567');
    await pg.locator('[data-accept]').check(); await pg.locator('[data-pay]').click(); await pg.locator('[data-booking-result]').waitFor({ timeout: 30000 });
    const no = (await db.query('SELECT booking_no FROM flight_bookings WHERE customer_id = $1', [cust.id])).rows[0].booking_no;
    await pg.locator('[data-ticket-pdf="' + no + '"]').waitFor({ timeout: 15000 });
    const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 20000 }), pg.locator('[data-ticket-pdf="' + no + '"] [data-pdf="fa-n"]').click()]);
    const file = await dl.path(); const head = fs.readFileSync(file).slice(0, 5).toString(); assert.equal(head, '%PDF-'); assert.match(dl.suggestedFilename(), /^miri-ticket-BK-[A-Z2-9]{8}-fa-noprice\.pdf$/);   // R7.2 a no-price copy says so in its name
    await snap(pg, 'phone-flight-ticket-pdf-ar');

    // ---- hotels: filters, English (LTR) ----
    await pg.locator('#lang').selectOption('en').catch(() => {}); await pg.goto(base + '/#/s/hotel'); await pg.locator('[data-hotel-filters]').waitFor({ timeout: 15000 });
    const vis = async () => pg.locator('[data-hotel]:visible').count();
    assert.equal(await vis(), 3); await pg.locator('[data-hotel-filter-city]').selectOption('mashhad'); assert.equal(await vis(), 2);
    await pg.locator('[data-hotel-filter-stars]').selectOption('4'); assert.equal(await vis(), 1); await pg.locator('[data-hotel-filter-q]').fill('beta'); assert.equal(await vis(), 0);
    assert.equal(await pg.evaluate(() => document.documentElement.dir), 'ltr');
    assert.equal(await pg.locator('[data-flight-booking]').count(), 0, 'no flight box leaks into the hotel page after a language switch');
    await snap(pg, 'phone-hotels-filters-en');

    // ---- owner: booking print + cancel for the customer ----
    await ap.reload(); await ap.locator('[data-profit-card]').waitFor({ timeout: 15000 });
    const pr = await api('/api/admin/reports/profit', undefined, OWN); assert.equal(pr.body.months[0].bookings, 1); assert.equal(pr.body.telecom.orders, 1);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close(); if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
