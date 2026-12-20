'use strict';
// R6.3 browser test (Chrome) on REAL PostgreSQL: one sign-in page; owner with MFA reaches the full panel and creates an employee in the UI;
// the employee signs in with its own code and sees only the cards its permissions allow.
//   STAFF_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_staff_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes CHROME_PATH=... node --test tests/live/test_staff_browser_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');

test('Chrome: owner (MFA) creates an employee in the panel; the employee sees only permitted cards', { skip: !process.env.CHROME_PATH }, async () => {
  const url = process.env.STAFF_QA_DATABASE_URL;
  assert.ok(url && process.env.CONFIRM_DISPOSABLE_LOCAL_DB === 'yes' && /^\/miri_staff_qa(_[a-z0-9]+)?$/.test(new URL(url).pathname) && ['127.0.0.1', 'localhost'].includes(new URL(url).hostname));
  const schema = 'sandbox_sb_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-ui-' + crypto.randomBytes(3).toString('hex'), ownerPass = crypto.randomBytes(18).toString('hex'), ownerTotp = TOTP.newSecret();
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false', BOOKINGS_ENABLED: 'false',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), WALLET_ADMIN_TOTP_SECRET: ownerTotp, FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false' };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|PG)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const db = createDb({ url, schema }); let server, app, browser, own = false;
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    await runMigrations(db, { schema }); await runMigrations(db, { schema, dir: path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c') });
    await runMigrations(db, { schema, dir: path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops') });
    const wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
    app = createApp({ ...loadConfig(env, null), serveStatic: true, rateLimitPerMin: 100000 }, { candidate: true, trustProxy: false, walletHandler: wallet, env });
    assert.equal((await app.accounts.init()).status, 'ready'); assert.equal((await app.staff.init()).ready, true);
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    const { chromium } = require('playwright');
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } }); await ctx.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
    const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
    const signIn = async (who, pw, secret) => {
      await page.goto(base + '/#/profile'); await page.locator('#ac-email').waitFor({ timeout: 12000 });
      await page.locator('#ac-email').fill(who); await page.locator('#ac-pw').fill(pw);
      assert.equal(await page.locator('#ac-otp').isVisible(), true, 'code field appears for a username');
      await page.locator('#ac-otp').fill(TOTP.hotp(TOTP.base32Decode(secret), Math.floor(Date.now() / 30000)));
      await page.locator('form:has(#ac-pw) button[type=submit]').click(); await page.waitForURL(base + '/admin', { timeout: 12000 });
    };
    // customers never see the code field
    await page.goto(base + '/#/profile'); await page.locator('#ac-email').waitFor({ timeout: 12000 }); await page.locator('#ac-email').fill('someone@example.com');
    assert.equal(await page.locator('#ac-otp').isVisible(), false, 'no code field for an e-mail address');

    const h2 = t => page.locator('h2').filter({ hasText: new RegExp('^' + t.replace(/[()]/g, '\\$&') + '$') });
    await signIn(owner, ownerPass, ownerTotp);
    await h2('الموظفون والوكلاء والصلاحيات').waitFor({ timeout: 12000 });
    await h2('سجل العمليات').waitFor(); await h2('حالة النظام').waitFor();
    const card = page.locator('section:has(h2:text-is("الموظفون والوكلاء والصلاحيات"))');
    const empPass = 'employee-ui-' + crypto.randomBytes(8).toString('hex');
    await card.locator('input[placeholder^="اسم المستخدم"]').fill('emp.ui'); await card.locator('input[placeholder="الاسم الظاهر"]').fill('موظف الواجهة');
    await card.locator('input[type=password]').fill(empPass); await card.locator('select').first().selectOption('employee');
    await card.locator('input[type=checkbox][value="customers.read"]').check(); await card.locator('input[type=checkbox][value="bookings.read"]').check();
    await card.getByRole('button', { name: 'إضافة', exact: true }).click();
    await card.getByText('تمت إضافة emp.ui.', { exact: true }).waitFor({ timeout: 12000 });
    const secret = (await card.locator('.banner.warn p.ltr').first().innerText()).trim(); assert.match(secret, /^[A-Z2-7]{32}$/);
    await page.getByRole('button', { name: 'تسجيل الخروج', exact: true }).first().click(); await page.waitForURL(base + '/#/profile', { timeout: 12000 });

    await signIn('emp.ui', empPass, secret);
    await page.getByText('موظف الواجهة · موظف', { exact: false }).waitFor({ timeout: 12000 });
    await h2('العملاء (تجريبي)').waitFor(); await h2('حجوزات الطيران (تجريبي)').waitFor();
    for (const hidden of ['الموظفون والوكلاء والصلاحيات', 'سجل العمليات', 'حالة النظام', 'التقارير', 'إدارة العمليات المركزية', 'الأسعار (لكل 100 دولار)'])
      assert.equal(await h2(hidden).count(), 0, 'employee must not see: ' + hidden);
    assert.equal(await page.evaluate(async () => (await fetch('/api/admin/staff', { headers: { 'X-Miri-Admin': '1' } })).status), 403, 'server refuses even if the UI were bypassed');
    assert.deepEqual(errors, [], 'no page errors');
  } finally {
    if (browser) await browser.close(); if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
