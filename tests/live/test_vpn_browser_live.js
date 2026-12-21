'use strict';
// R6.4 browser test (Chrome) on REAL PostgreSQL: a signed-in customer opens #/s/vpn, places a SANDBOX test order paid from the wallet,
// sees it delivered in "my subscriptions" and opens the (fake) configuration. A double click charges once.
//   VPN_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_vpn_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes CHROME_PATH=... node --test tests/live/test_vpn_browser_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store');
const { createLedgerService } = require('../../server/ledger/service'), { repo: ledgerRepo } = require('../../server/ledger/repo'), { loadLedgerConfig } = require('../../server/ledger/config');

test('Chrome: customer buys a sandbox VPN test subscription from the wallet and opens its configuration', { skip: !process.env.CHROME_PATH }, async () => {
  const url = process.env.VPN_QA_DATABASE_URL;
  assert.ok(url && process.env.CONFIRM_DISPOSABLE_LOCAL_DB === 'yes' && /^\/miri_vpn_qa(_[a-z0-9]+)?$/.test(new URL(url).pathname) && ['127.0.0.1', 'localhost'].includes(new URL(url).hostname));
  const schema = 'sandbox_vb_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-vb-' + crypto.randomBytes(3).toString('hex'), ownerPass = crypto.randomBytes(18).toString('hex');
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false', BOOKINGS_ENABLED: 'false',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false', VPN_ORDERS_MODE: 'sandbox' };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|PG)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const db = createDb({ url, schema }); let server, app, browser, own = false;
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    await db.query('UPDATE vpn_packages SET iqd_price = 12000, toman_price = 800000 WHERE months = 3');
    const wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
    app = createApp({ ...loadConfig(env, null), serveStatic: true, rateLimitPerMin: 100000 }, { candidate: true, trustProxy: false, walletHandler: wallet, env });
    assert.equal((await app.accounts.init()).status, 'ready'); await app.staff.init();
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    // a verified, funded customer (through the real API and ledger)
    const email = 'vb-' + crypto.randomBytes(3).toString('hex') + '@example.com', pw = crypto.randomBytes(16).toString('hex');
    const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    assert.equal((await post('/api/auth/register', { fullName: 'VPN Browser', email, password: pw, lang: 'ar' })).status, 200);
    const mail = (await db.query("SELECT body FROM mail_outbox WHERE to_email=$1 AND template='verify'", [email])).rows[0].body;
    assert.equal((await post('/api/auth/verify-email', { token: mail.match(/#\/verify\/([A-Za-z0-9_-]{43})/)[1] })).status, 200);
    const c = (await db.query('SELECT id, customer_no FROM customers WHERE email_norm = $1', [email])).rows[0];
    await createLedgerService({ db, repo: ledgerRepo, cfg: loadLedgerConfig({}) }).deposit({ actor: { type: 'admin', id: 'qa' }, ctx: {}, idemKey: 'fund-vb-' + crypto.randomBytes(4).toString('hex'), target: { customerNo: c.customer_no }, amount: 2000000, reference: null, description: 'qa' });

    const { chromium } = require('playwright');
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 1100 } }); await ctx.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
    const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
    await page.goto(base + '/#/profile'); await page.locator('#ac-email').waitFor({ timeout: 12000 });
    await page.locator('#ac-email').fill(email); await page.locator('#ac-pw').fill(pw); await page.locator('form:has(#ac-pw) button[type=submit]').click();
    await page.getByText('VPN Browser', { exact: true }).waitFor({ timeout: 12000 });
    await page.goto(base + '/#/s/vpn'); await page.locator('[data-vpn-months="3"]').waitFor({ timeout: 12000 });
    await page.locator('[data-vpn-orders]').waitFor({ timeout: 12000 });
    await page.locator('[data-vpn-months="3"]').click();
    const btn = page.locator('[data-vpn-order-button="3"]'); await btn.waitFor();
    await btn.dblclick();   // a double click must not charge twice
    await page.locator('[data-vpn-order]').first().waitFor({ timeout: 15000 });
    await page.getByText('مُسلَّم', { exact: false }).first().waitFor({ timeout: 15000 });
    await page.locator('[data-vpn-order] button').first().click();
    await page.getByText('SANDBOX ONLY - not a working VPN', { exact: false }).waitFor({ timeout: 12000 });
    const w = (await db.query('SELECT available_balance::bigint a, reserved_balance::bigint r FROM wallets WHERE customer_id = $1', [c.id])).rows[0];
    assert.deepEqual([Number(w.a), Number(w.r)], [1200000, 0], 'charged exactly once');
    assert.equal((await db.query('SELECT count(*)::int n FROM vpn_orders')).rows[0].n, 1, 'one order');
    // owner panel: the order is listed; the owner refunds it from the UI -> money back once
    const no = (await db.query('SELECT order_no FROM vpn_orders')).rows[0].order_no;
    const admin = await browser.newContext({ viewport: { width: 1200, height: 1200 } }); await admin.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
    const ap = await admin.newPage(); ap.on('pageerror', e => errors.push('admin: ' + e.message)); ap.on('dialog', d => d.type() === 'prompt' ? d.accept('customer asked') : d.accept());
    await ap.goto(base + '/#/profile'); await ap.locator('#ac-email').waitFor({ timeout: 12000 });
    await ap.locator('#ac-email').fill(owner); await ap.locator('#ac-pw').fill(ownerPass); await ap.locator('form:has(#ac-pw) button[type=submit]').click(); await ap.waitForURL(base + '/admin', { timeout: 12000 });
    const card = ap.locator('section:has(h2:text-is("طلبات اشتراكات VPN"))'); await card.waitFor({ timeout: 12000 });
    await card.getByText(no, { exact: true }).waitFor({ timeout: 12000 });
    await card.getByRole('button', { name: 'استرداد', exact: true }).click();
    await card.getByText('تم استرداد ' + no + ' إلى محفظة العميل.', { exact: true }).waitFor({ timeout: 12000 });
    const w2 = (await db.query('SELECT available_balance::bigint a FROM wallets WHERE customer_id = $1', [c.id])).rows[0];
    assert.equal(Number(w2.a), 2000000, 'refunded once to the wallet');
    assert.equal((await db.query("SELECT status FROM vpn_orders WHERE order_no = $1", [no])).rows[0].status, 'refunded');
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close(); if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
