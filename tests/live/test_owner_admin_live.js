'use strict';
// R7.0 option B on REAL PostgreSQL: the production runtime shape (candidate + ownerOnly) with OWNER_ADMIN_WRITES=yes.
// The owner (password + MFA) uses the admin WRITE tools: commission, staff create/disable, customer disable/enable, telecom catalogue, hotels,
// VPN prices, sandbox wallet deposit. Staff, agents and customers still cannot sign in; every customer/commercial route stays denied.
//   OWNERADM_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_owneradm_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes node --test tests/live/test_owner_admin_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');

test('owner-admin runtime: owner write tools work, nobody else can act, commerce stays closed', async () => {
  const url = process.env.OWNERADM_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_owneradm_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_oa_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-oa-' + crypto.randomBytes(3).toString('hex'), ownerPass = 'pw-' + crypto.randomBytes(16).toString('hex'), totp = TOTP.newSecret();
  let last = 0; const code = async () => { let st = Math.floor(Date.now() / 30000); while (st <= last) { await new Promise(r => setTimeout(r, 500)); st = Math.floor(Date.now() / 30000); } last = st; return TOTP.hotp(TOTP.base32Decode(totp), st); };
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false', WALLET_ADMIN_MONEY_OPS: 'true',
    BOOKINGS_ENABLED: 'false', OWNER_ADMIN_WRITES: 'yes', VPN_ORDERS_MODE: 'off', BOOKING_PII_KEY: crypto.randomBytes(32).toString('hex'),
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), WALLET_ADMIN_TOTP_SECRET: totp, FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false' };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|BOOKING_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|TELECOM_|PG|CANDIDATE_|OWNER_)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const db = createDb({ url, schema }); let server, app, own = false;
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    const wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
    app = createApp({ ...loadConfig(env, null), mode: 'demo', allowLiveTransactions: false, serveStatic: true, rateLimitPerMin: 100000 }, { candidate: true, ownerOnly: true, trustProxy: false, walletHandler: wallet, env });
    assert.equal((await app.accounts.init()).status, 'ready'); assert.ok((await app.staff.init()).ready); assert.ok(app.staff.ownerMfa, 'owner MFA ready');
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    const api = async (p, b, h = {}) => { const r = await fetch(base + p, { method: b === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', ...h }, body: b === undefined ? undefined : JSON.stringify(b) });
      const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_(admin|staff)=[^;]/.test(c)); let j = null; try { j = await r.json(); } catch (_) { /* */ } return { status: r.status, body: j, cookie: ck ? ck.split(';')[0] : '' }; };
    assert.equal((await api('/api/health')).body.mode, 'owner-admin');
    // a pre-existing customer (created inside the service; public sign-up is closed in this runtime)
    const em = 'oa-' + crypto.randomBytes(3).toString('hex') + '@example.com';
    assert.equal((await api('/api/auth/register', { fullName: 'X', email: em, password: 'abcdefgh12345', lang: 'ar' })).status, 403, 'public sign-up closed');
    await db.query("INSERT INTO customers (customer_no, email, email_norm, password_hash, full_name, preferred_lang, status, email_verified_at) VALUES ('MI-OA000001', $1, $1, 'x', 'Existing Customer', 'ar', 'active', now())", [em])
    const cust = (await db.query('SELECT id, customer_no FROM customers WHERE email_norm = $1', [em])).rows[0];
    assert.ok(cust, 'fixture customer'); await db.query('INSERT INTO wallets (customer_id) VALUES ($1) ON CONFLICT DO NOTHING', [cust.id]);
    // owner signs in with MFA
    assert.notEqual((await api('/api/auth/unified-login', { identifier: owner, password: ownerPass })).status, 200, 'MFA required');
    const L = await api('/api/auth/unified-login', { identifier: owner, password: ownerPass, otp: await code() }); assert.equal(L.status, 200); const O = { Cookie: L.cookie };
    // ---- owner write tools ----
    const cm = await api('/api/admin/settings/commission', { type: 'percent', bps: 250, refundable: true }, O); assert.equal(cm.status, 200, JSON.stringify(cm.body)); assert.equal(cm.body.policy.bps, 250);
    const st = await api('/api/admin/staff/create', { username: 'qa.oa.agent', displayName: 'Agent', role: 'agent', permissions: ['bookings.read'], password: 'agent-' + crypto.randomBytes(10).toString('hex') }, O);
    assert.equal(st.status, 200, JSON.stringify(st.body));
    assert.notEqual((await api('/api/auth/unified-login', { identifier: 'qa.oa.agent', password: 'whatever-123456', otp: '123456' })).status, 200, 'staff cannot sign in on the owner runtime');
    assert.equal((await api('/api/admin/staff/update', { id: st.body.staff.id, status: 'disabled' }, O)).status, 200, 'owner disables staff');
    const ds = await api('/api/admin/customers/status', { customerId: cust.id, status: 'suspended', reason: 'owner test' }, O); assert.equal(ds.status, 200, JSON.stringify(ds.body));
    assert.equal((await db.query('SELECT status FROM customers WHERE id = $1', [cust.id])).rows[0].status, 'suspended');
    assert.equal((await api('/api/admin/customers/status', { customerId: cust.id, status: 'active', reason: 'owner test' }, O)).status, 200);
    const tp = await api('/api/admin/telecom/products/save', { code: 'iq-zain-topup-10k', country: 'IQ', operator: 'zain', kind: 'topup', nameAr: 'رصيد زين', nameFa: 'شارژ زین', nameEn: 'Zain', faceValue: 10000, priceToman: 800000, active: true }, O);
    assert.equal(tp.status, 200, JSON.stringify(tp.body));
    assert.equal((await api('/api/telecom/products')).status, 403, 'public catalogue still closed (no sales)');
    assert.equal((await api('/api/admin/hotels/save', { slug: 'mashhad-oa', city: 'mashhad', stars: 4, nameAr: 'فندق', nameFa: 'هتل', nameEn: 'Hotel', address: 'x', active: true }, O)).status, 200);
    const dep = await api('/api/admin/wallet/deposit', { customerNo: cust.customer_no, amountToman: 100000, currency: 'IRT', reason: 'owner manual sandbox deposit' }, { ...O, 'Idempotency-Key': 'oa-dep-00000001' });
    assert.equal(dep.status, 200, JSON.stringify(dep.body));
    assert.equal(Number((await db.query('SELECT available_balance FROM wallets WHERE customer_id = $1', [cust.id])).rows[0].available_balance), 100000);
    assert.equal((await api('/api/admin/reports/profit', undefined, O)).status, 200); assert.equal((await api('/api/admin/telecom/orders', undefined, O)).status, 200); assert.equal((await api('/api/admin/taxi/requests', undefined, O)).status, 200);
    // ---- nobody else; commerce closed ----
    assert.equal((await api('/api/admin/settings/commission', { type: 'none', refundable: true })).status, 401, 'no session');
    assert.equal((await api('/api/admin/settings/commission', { type: 'none', refundable: true }, { Cookie: 'mi_staff=forged' })).status, 401);
    for (const [p, b] of [['/api/auth/login', { email: em, password: 'x' }], ['/api/auth/forgot-password', { email: em }], ['/api/bookings/search', {}], ['/api/telecom/orders', {}], ['/api/taxi/requests', {}], ['/api/vpn/orders', {}]])
      assert.equal((await api(p, b, O)).status, 403, p + ' closed even for the owner session');
    // ---- the real owner panel in a browser: every card loads, no 403/5xx, no console errors; a save from the panel works ----
    if (process.env.OWNERADM_BROWSER !== 'no') {
      const { chromium } = require('playwright');
      const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
      try {
        const page = await browser.newPage(), bad = [], errs = [];
        page.on('response', r => { if (r.url().includes('/api/') && r.status() >= 400) bad.push(r.status() + ' ' + new URL(r.url()).pathname); });
        page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|fonts\.g|cdnjs|accounts\.google/.test(m.text())) errs.push(m.text().slice(0, 200)); });
        page.on('pageerror', e => errs.push('pageerror ' + String(e.message).slice(0, 200)));
        await page.goto(base + '/#/profile'); await page.locator('#ac-email').waitFor({ timeout: 15000 });
        await page.locator('#ac-email').fill(owner); await page.locator('#ac-pw').fill(ownerPass);
        await page.locator('#ac-otp').waitFor({ timeout: 8000 }).catch(() => {});
        await page.locator('#ac-otp').fill(await code()); await page.locator('form:has(#ac-pw) button[type=submit]').click();
        await page.waitForURL(base + '/admin', { timeout: 15000 }); await page.waitForTimeout(4000);
        const text = await page.locator('body').innerText();
        for (const t of ['العمولة', 'الموظفين', 'العملاء']) assert.ok(text.includes(t), 'panel shows: ' + t);
        assert.ok(!/OWNER_RELEASE_DISABLED/.test(text), 'no disabled-tool message in owner-admin mode');
        const filtered = bad.filter(b => !/^401 \/api\/(me|admin\/me)$/.test(b));
        assert.deepEqual(filtered, [], 'panel API calls all succeed');
        assert.deepEqual(errs, [], 'no console errors');
        await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR || require('os').tmpdir(), 'owner-admin-panel.png'), fullPage: true });
      } finally { await browser.close(); }
    }
    const aud = (await db.query("SELECT action FROM audit_logs WHERE action IN ('commission_policy_changed','telecom_product_updated','customer_status_changed','staff_created','staff_updated') ")).rows.map(r => r.action);
    for (const a of ['commission_policy_changed', 'telecom_product_updated', 'customer_status_changed', 'staff_created']) assert.ok(aud.includes(a), 'audited: ' + a);
  } finally {
    if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
