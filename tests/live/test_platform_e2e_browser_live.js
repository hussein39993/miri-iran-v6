'use strict';
// R6.8 end-to-end in Chrome on REAL PostgreSQL with the staging switches (CANDIDATE_STAGING_TESTS-style settings, Snapp Trip SIMULATOR):
//  * Super Admin signs in with password + 6-digit MFA code through the unified sign-in, sees every central admin card, sets the commission;
//  * roles: Admin, Employee, Agent (MFA) and Customer sign in; permission limits hold;
//  * the owner adds SANDBOX test money; a customer on a 390px phone in Persian searches, picks, enters passengers, pays from the wallet,
//    gets a ticket number, cancels and is refunded; the admin sees the booking and the commission in the reports.
//   E2E_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_e2e_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes CHROME_PATH=... node --test tests/live/test_platform_e2e_browser_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');
const { candidateProblems } = require('../../server/candidate-guard');

test('platform E2E: owner MFA + all admin cards + commission + roles + phone flight booking (simulator) + cancel/refund', { skip: !process.env.CHROME_PATH }, async () => {
  const url = process.env.E2E_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_e2e_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_e2e_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-e2e-' + crypto.randomBytes(3).toString('hex'), ownerPass = 'pw-' + crypto.randomBytes(16).toString('hex');
  const ownerTotp = TOTP.newSecret(), code = s => TOTP.hotp(TOTP.base32Decode(s), Math.floor(Date.now() / 30000));
  // a used code is refused again (replay protection): wait for the next 30-second step before signing in a second time
  const nextCode = async s => { const st = Math.floor(Date.now() / 30000); while (Math.floor(Date.now() / 30000) === st) await new Promise(r => setTimeout(r, 500)); return code(s); };
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false',
    CANDIDATE_CONFIRM_ISOLATED_DATABASE: 'yes', CANDIDATE_STAGING_TESTS: 'yes', ALLOW_LIVE_TRANSACTIONS: 'false', WALLET_SANDBOX_SELF_DEPOSIT: 'false', WALLET_ADMIN_MONEY_OPS: 'true',
    BOOKINGS_ENABLED: 'true', BOOKING_MODE: 'snapptrip_sandbox', SNAPPTRIP_TRANSPORT: 'simulator', BOOKING_PII_KEY: crypto.randomBytes(32).toString('hex'), BOOKING_WRITES_PER_MIN: '60',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), WALLET_ADMIN_TOTP_SECRET: ownerTotp,
    FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false' };
  assert.deepEqual(candidateProblems(env), [], 'these are exactly the staging settings the startup guard accepts');
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|BOOKING_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|PG|CANDIDATE_)/.test(k)) delete process.env[k];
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
      const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_(admin|staff)=[^;]/.test(c)); let j = null; try { j = await r.json(); } catch (_) { /* empty */ } return { status: r.status, body: j, cookie: ck ? ck.split(';')[0] : '' }; };

    // ---- roles over the real API: owner needs the MFA code; staff roles with MFA; customer ----
    assert.equal((await api('/api/auth/unified-login', { identifier: owner, password: ownerPass })).status === 200, false, 'owner without code refused');
    const OWN = { Cookie: (await api('/api/auth/unified-login', { identifier: owner, password: ownerPass, otp: code(ownerTotp) })).cookie }; assert.ok(OWN.Cookie, 'owner signed in with MFA');
    const mkStaff = async (username, role, permissions) => { const pw = 'staff-' + crypto.randomBytes(10).toString('hex'), r = await api('/api/admin/staff/create', { username, displayName: role, role, permissions, password: pw }, OWN);
      assert.equal(r.status, 200, JSON.stringify(r.body)); return { username, pw, secret: r.body.mfa.secret }; };
    const ADM = await mkStaff('qa.admin', 'admin', ['customers.read', 'bookings.read', 'reports.read', 'providers.read', 'audit.read', 'system.read', 'hotels.manage', 'vpn.manage', 'wallets.read']);
    const EMP = await mkStaff('qa.employee', 'employee', ['customers.read', 'bookings.read', 'reports.read']), AGT = await mkStaff('qa.agent', 'agent', ['bookings.read', 'hotels.manage']);
    const login = async s => { const r = await api('/api/auth/unified-login', { identifier: s.username, password: s.pw, otp: code(s.secret) }); assert.equal(r.status, 200, s.username + ' ' + JSON.stringify(r.body)); return { Cookie: r.cookie }; };
    const [A, E, G] = [await login(ADM), await login(EMP), await login(AGT)];
    assert.equal((await api('/api/admin/settings/commission', { type: 'percent', bps: 300, refundable: true }, A)).status, 403, 'admin cannot change commissions (owner only)');
    assert.equal((await api('/api/admin/settings/commission', undefined, E)).status, 200, 'employee with reports.read can read the commission');
    assert.equal((await api('/api/admin/reports/summary', undefined, G)).status, 403, 'agent without reports.read');
    assert.equal((await api('/api/admin/staff', undefined, A)).status, 403, 'staff management is owner only');
    const email = 'e2e-' + crypto.randomBytes(3).toString('hex') + '@example.com', cpw = crypto.randomBytes(14).toString('hex');
    assert.equal((await api('/api/auth/register', { fullName: 'مسافر تست', email, password: cpw, lang: 'fa' })).status, 200);
    const mail = (await db.query("SELECT body FROM mail_outbox WHERE to_email=$1 AND template='verify'", [email])).rows[0].body;
    assert.equal((await api('/api/auth/verify-email', { token: mail.match(/#\/verify\/([A-Za-z0-9_-]{43})/)[1] })).status, 200);
    assert.equal((await api('/api/auth/login', { email, password: cpw })).status, 200, 'customer signs in');
    const cust = (await db.query('SELECT id, customer_no FROM customers WHERE email_norm = $1', [email])).rows[0];
    // owner adds SANDBOX test money (owner-only money operation enabled by the staging switch)
    assert.equal((await api('/api/admin/wallet/deposit', { customerNo: cust.customer_no, amountToman: 20000000, currency: 'IRT', reason: 'staging test funds' }, { ...A, 'Idempotency-Key': 'e2e-dep-staff-1' })).status === 200, false, 'staff cannot add money');
    const dep = await api('/api/admin/wallet/deposit', { customerNo: cust.customer_no, amountToman: 20000000, currency: 'IRT', reason: 'staging test funds' }, { ...OWN, 'Idempotency-Key': 'e2e-dep-owner-1' });
    assert.equal(dep.status, 200, JSON.stringify(dep.body));

    const { chromium } = require('playwright');
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
    const errors = [], shots = process.env.SCREENSHOT_DIR, snap = async (p, n) => { if (shots) await p.screenshot({ path: path.join(shots, n + '.png'), fullPage: true }); };
    const ctxOpt = o => ({ ...o }), route = c => c.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());

    // ---- Super Admin in the browser: password + MFA, every central card, commission 3 % ----
    const desk = await browser.newContext(ctxOpt({ viewport: { width: 1366, height: 1600 } })); await route(desk);
    const ap = await desk.newPage(); ap.on('pageerror', e => errors.push('admin: ' + e.message)); ap.on('dialog', d => d.accept());
    await ap.goto(base + '/#/profile'); await ap.locator('#ac-email').waitFor({ timeout: 15000 });
    await ap.locator('#ac-email').fill(owner); await ap.locator('#ac-pw').fill(ownerPass); await ap.locator('#ac-otp').fill(await nextCode(ownerTotp));
    await ap.locator('form:has(#ac-pw) button[type=submit]').click(); await ap.waitForURL(base + '/admin', { timeout: 15000 });
    await ap.locator('[data-commission-card]').waitFor({ timeout: 15000 });
    const cards = ['الأسعار (لكل 100 دولار)', 'الموظفون والوكلاء والصلاحيات', 'الفنادق وطلبات الحجز (بمساعدة الفريق)', 'المزوّدون', 'العمولات (رسوم المنصة على الحجوزات)', 'التقارير', 'سجل العمليات', 'حالة النظام', 'طلبات اشتراكات VPN', 'البريد الإلكتروني'];   // R7.0: providers card covers every supplier; e-mail check card (owner)
    const h2 = await ap.locator('h2').allTextContents();
    for (const c of cards) assert.ok(h2.some(x => x.trim().startsWith(c)), 'owner sees card: ' + c + ' (have: ' + h2.join(' | ') + ')');
    assert.ok(h2.some(x => /الحجوزات/.test(x)) && h2.some(x => /العملاء/.test(x)) && h2.some(x => /المحافظ/.test(x)), 'bookings, customers, wallets cards');
    await ap.locator('#cm_type').selectOption('percent'); await ap.locator('#cm_value').fill('3'); await ap.locator('[data-commission-save]').click();
    await ap.getByText('تم حفظ العمولة. تُطبّق على الحجوزات الجديدة.', { exact: true }).waitFor({ timeout: 15000 });
    const pol = (await db.query("SELECT value FROM platform_settings WHERE key = 'booking_fee_policy'")).rows[0].value; assert.deepEqual(pol, { type: 'percent', bps: 300, refundable: true });
    assert.equal((await db.query("SELECT count(*)::int n FROM audit_logs WHERE action = 'commission_policy_changed'")).rows[0].n, 1, 'audited');
    await snap(ap, 'desktop-owner-admin-panel');

    // ---- customer: phone, Persian, flight booking with the Snapp Trip simulator ----
    const phone = await browser.newContext(ctxOpt({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })); await route(phone);
    const pg = await phone.newPage(); pg.on('pageerror', e => errors.push('phone: ' + e.message)); pg.on('dialog', d => d.accept());
    await pg.goto(base + '/#/profile'); await pg.locator('#lang').waitFor({ timeout: 15000 }); await pg.locator('#lang').selectOption('fa');
    await pg.locator('#ac-email').fill(email); await pg.locator('#ac-pw').fill(cpw); await pg.locator('form:has(#ac-pw) button[type=submit]').click();
    await pg.locator('[data-notifications]').waitFor({ timeout: 15000 });
    await pg.goto(base + '/#/s/flight'); await pg.locator('[data-flight-booking]').waitFor({ timeout: 15000 });
    await pg.locator('[data-simulation-notice]').waitFor(); assert.match(await pg.locator('[data-simulation-notice]').textContent(), /^شبیه‌سازی .*ساختگی/);   // provider names are neutralised for customers by the site policy
    await pg.locator('[data-flight-search]').click(); await pg.locator('[data-flight-results] [data-pick]').first().waitFor({ timeout: 20000 });
    await snap(pg, 'phone-flight-results-fa');
    await pg.locator('[data-flight-results] [data-pick]').first().click(); await pg.locator('[data-quote]').waitFor({ timeout: 20000 });
    const quoteText = await pg.locator('[data-quote]').textContent(); assert.match(quoteText.replace(/[^\d۰-۹]/g, ''), /./);
    const P = pg.locator('[data-passenger="0"]'), fill = async (lbl, v) => P.getByLabel(lbl, { exact: true }).fill(v);
    await fill('نام (مطابق گذرنامه)', 'Reza'); await fill('نام خانوادگی', 'Ahmadi'); await fill('تاریخ تولد', '1988-04-12');
    { const i = P.getByLabel('ملیت', { exact: true }); await i.click(); await i.fill('ایران'); await P.locator('[role=option][data-a2="IR"]').first().click(); }   // R7.2 searchable country picker
    await fill('کد ملی (۱۰ رقم)', '0012345008');
    await fill('شماره گذرنامه', 'X12345678'); await fill('انقضای گذرنامه', '2031-06-01'); await fill('شماره تماس', '+989121234567');
    await pg.locator('[data-accept]').check(); await snap(pg, 'phone-flight-passenger-fa');
    await pg.locator('[data-pay]').click(); await pg.locator('[data-booking-result]').waitFor({ timeout: 30000 });
    const resultText = await pg.locator('[data-booking-result]').textContent(); assert.match(resultText, /بلیت صادر شد/, resultText);
    assert.match(await pg.locator('[data-ticket]').textContent(), /TKT/);
    const bk = (await db.query("SELECT booking_no, status, fare_toman::bigint f, platform_fee_toman::bigint fee, total_toman::bigint t, provider FROM flight_bookings WHERE customer_id = $1", [cust.id])).rows[0];
    assert.equal(bk.status, 'ticketed'); assert.equal(bk.provider, 'snapptrip_sandbox'); assert.equal(Number(bk.fee), Math.ceil(Number(bk.f) * 300 / 10000), '3 % commission from the admin setting');
    const bal = async () => Number((await db.query('SELECT available_balance::bigint a FROM wallets WHERE customer_id = $1', [cust.id])).rows[0].a);
    assert.equal(await bal(), 20000000 - Number(bk.t), 'charged once');
    const ov = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); assert.ok(ov <= 1, 'no horizontal overflow on the phone (' + ov + ')');
    await pg.locator('[data-my-booking="' + bk.booking_no + '"]').waitFor({ timeout: 15000 }); await snap(pg, 'phone-flight-ticket-fa');
    await pg.locator('[data-cancel="' + bk.booking_no + '"]').click();
    await pg.locator('[data-my-booking="' + bk.booking_no + '"]').getByText(/به کیف پول برگشت/).waitFor({ timeout: 30000 });
    const after = (await db.query('SELECT status FROM flight_bookings WHERE booking_no = $1', [bk.booking_no])).rows[0].status; assert.equal(after, 'cancelled');
    const refund = (await db.query('SELECT refund_toman::bigint r, airline_fee_toman::bigint a FROM booking_refunds WHERE booking_id = (SELECT id FROM flight_bookings WHERE booking_no = $1)', [bk.booking_no])).rows[0];
    assert.equal(Number(refund.a), 400000, 'Snapp Trip penalty'); assert.equal(await bal(), 20000000 - Number(bk.t) + Number(refund.r), 'refunded once');
    await snap(pg, 'phone-flight-cancelled-fa');

    // ---- the admin sees the booking and the commission ----
    await ap.reload(); await ap.locator('[data-commission-card]').waitFor({ timeout: 15000 });
    const rep = await api('/api/admin/reports/summary', undefined, OWN); assert.equal(rep.status, 200);
    assert.ok(Array.isArray(rep.body.bookings) && rep.body.bookings.some(r => r.status === 'cancelled'));
    const pv = await api('/api/admin/providers', undefined, A); assert.equal(pv.body.flight[0].environment, 'simulator (fictional offers, staging demo)'); assert.ok(pv.body.excluded.charter724);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close(); if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
